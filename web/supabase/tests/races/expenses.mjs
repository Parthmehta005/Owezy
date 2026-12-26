// Two phones editing the same expense at the same moment. See payments.mjs for
// how these work and why they only run on the throwaway local database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { phone, startBlocked } from "../../../scripts/lib/races.mjs";

const half = (g, total) => ({ [g.asha]: total / 2, [g.bilal]: total / 2 });
const update = (p, g, id, version, description, total) =>
  p.call("select * from public.update_expense($1, $2, $3, $4, $5, 'equal', $6)", [id, version, description, g.asha, total, half(g, total)]);
const remove = (p, id) => p.call("select * from public.delete_expense($1)", [id]);

/** The saved expense and the sum of its shares, read as the owner. */
const saved = async (db, id) =>
  (
    await db.query(
      `select description, total_paise::int as total, version, deleted_at is not null as deleted,
         (select sum(share_paise)::int from public.expense_shares where expense_id = e.id) as shares
       from public.expenses e where id = $1`,
      [id],
    )
  ).rows;

/** A committed expense of 1000 paise at version 1. */
async function existing(connect, g) {
  const id = randomUUID();
  const p = await phone(connect, g.ashaUser);
  await p.call("select * from public.create_expense($1, 'Dinner', $2, 1000, 'equal', $3, $4)", [g.id, g.asha, half(g, 1000), id]);
  await p.commit();
  await p.close();
  return id;
}

export const tests = {
  "two edits at once: the second gets the conflict, the first is kept": async ({ db, connect, g, a, b }) => {
    const id = await existing(connect, g);
    await update(a, g, id, 1, "First", 200);
    const second = await startBlocked(db, b, a, () => update(b, g, id, 1, "Second", 400));
    await a.commit();
    assert.equal((await second()).error?.code, "PT409");
    await b.rollback();
    assert.deepEqual(await saved(db, id), [{ description: "First", total: 200, version: 2, deleted: false, shares: 200 }]);
  },

  "an edit with no version during another edit can't overwrite it": async ({ db, connect, g, a, b }) => {
    const id = await existing(connect, g);
    await update(a, g, id, 1, "First", 200);
    const second = await startBlocked(db, b, a, () => update(b, g, id, null, "Second", 400));
    await a.commit();
    assert.equal((await second()).error?.code, "PT409");
    await b.rollback();
    assert.deepEqual(await saved(db, id), [{ description: "First", total: 200, version: 2, deleted: false, shares: 200 }]);
  },

  "two edits at once and the first fails: the second is saved": async ({ db, connect, g, a, b }) => {
    const id = await existing(connect, g);
    await update(a, g, id, 1, "First", 200);
    const second = await startBlocked(db, b, a, () => update(b, g, id, 1, "Second", 400));
    await a.rollback();
    assert.equal((await second()).error, undefined);
    await b.commit();
    assert.deepEqual(await saved(db, id), [{ description: "Second", total: 400, version: 2, deleted: false, shares: 400 }]);
  },

  "an edit during a delete: the edit is told the expense is gone": async ({ db, connect, g, a, b }) => {
    const id = await existing(connect, g);
    await remove(a, id);
    const second = await startBlocked(db, b, a, () => update(b, g, id, 1, "Second", 400));
    await a.commit();
    assert.equal((await second()).error?.code, "P0002");
    await b.rollback();
    assert.deepEqual(await saved(db, id), [{ description: "Dinner", total: 1000, version: 2, deleted: true, shares: 1000 }]);
  },
};
