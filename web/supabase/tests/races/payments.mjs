// Two phones changing payments at the same moment. pgTAP runs on a single
// connection, so it can't test this. Each test holds one phone's transaction
// open, checks that the other phone really waits for it, then lets it finish.
//
// These commit their data, so only db-test-local.mjs runs them, on its
// throwaway database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { phone, startBlocked } from "../../../scripts/lib/races.mjs";

const create = (p, g, id, amount = 70000, from = g.rahul) =>
  p.call("select * from public.create_payment($1, $2, $3, $4, $5)", [g.id, from, g.asha, amount, id]);
const update = (p, g, id, version, amount) =>
  p.call("select * from public.update_payment($1, $2, $3, $4, $5)", [id, version, g.rahul, g.asha, amount]);
const remove = (p, id) => p.call("select * from public.delete_payment($1)", [id]);
const restore = (p, id) => p.call("select * from public.restore_payment($1)", [id]);

/** The saved payment, read as the owner. */
const saved = async (db, id) =>
  (await db.query("select amount_paise::int as amount, version, deleted_at is not null as deleted from public.payments where id = $1", [id])).rows;

/** A committed payment of 70000 paise at version 1. */
async function existing(connect, g) {
  const id = randomUUID();
  const p = await phone(connect, g.ashaUser);
  await create(p, g, id);
  await p.commit();
  await p.close();
  return id;
}

export const tests = {
  "Save tapped twice: the second copy waits, then returns the first": async ({ db, g, a, a2 }) => {
    const id = randomUUID();
    await create(a, g, id);
    const second = await startBlocked(db, a2, a, () => create(a2, g, id));
    await a.commit();
    const { value, error } = await second();
    assert.equal(error, undefined);
    assert.equal(value.id, id);
    await a2.commit();
    assert.deepEqual(await saved(db, id), [{ amount: 70000, version: 1, deleted: false }]);
  },

  "Save tapped twice and the first copy fails: the second is saved": async ({ db, g, a, a2 }) => {
    const id = randomUUID();
    await create(a, g, id);
    const second = await startBlocked(db, a2, a, () => create(a2, g, id));
    await a.rollback();
    assert.equal((await second()).error, undefined);
    await a2.commit();
    assert.deepEqual(await saved(db, id), [{ amount: 70000, version: 1, deleted: false }]);
  },

  "two people using the same id at once: the second is refused": async ({ db, g, a, b }) => {
    const id = randomUUID();
    await create(a, g, id);
    const second = await startBlocked(db, b, a, () => create(b, g, id, 5));
    await a.commit();
    assert.equal((await second()).error?.code, "23505");
    await b.rollback();
    assert.deepEqual(await saved(db, id), [{ amount: 70000, version: 1, deleted: false }]);
  },

  "two people recording payments at once: neither waits, both are saved": async ({ db, g, a, b }) => {
    const [first, second] = [randomUUID(), randomUUID()];
    await create(a, g, first);
    await create(b, g, second);
    await a.commit();
    await b.commit();
    assert.equal((await saved(db, first)).length + (await saved(db, second)).length, 2);
  },

  "two edits at once: the second gets the conflict, the first is kept": async ({ db, connect, g, a, b }) => {
    const id = await existing(connect, g);
    await update(a, g, id, 1, 100);
    const second = await startBlocked(db, b, a, () => update(b, g, id, 1, 200));
    await a.commit();
    assert.equal((await second()).error?.code, "PT409");
    await b.rollback();
    assert.deepEqual(await saved(db, id), [{ amount: 100, version: 2, deleted: false }]);
  },

  "an edit during a delete: the edit is told the payment is gone": async ({ db, connect, g, a, b }) => {
    const id = await existing(connect, g);
    await remove(a, id);
    const second = await startBlocked(db, b, a, () => update(b, g, id, 1, 200));
    await a.commit();
    assert.equal((await second()).error?.code, "P0002");
    await b.rollback();
    assert.deepEqual(await saved(db, id), [{ amount: 70000, version: 2, deleted: true }]);
  },

  "a delete during an edit: both apply, and Undo brings back the edit": async ({ db, connect, g, a, b }) => {
    const id = await existing(connect, g);
    await update(a, g, id, 1, 100);
    const second = await startBlocked(db, b, a, () => remove(b, id));
    await a.commit();
    assert.equal((await second()).value?.version, 3);
    await restore(b, id);
    await b.commit();
    assert.deepEqual(await saved(db, id), [{ amount: 100, version: 4, deleted: false }]);
  },

  "two deletes at once: deleted once": async ({ db, connect, g, a, b }) => {
    const id = await existing(connect, g);
    await remove(a, id);
    const second = await startBlocked(db, b, a, () => remove(b, id));
    await a.commit();
    assert.equal((await second()).value?.version, 2);
    await b.commit();
    assert.deepEqual(await saved(db, id), [{ amount: 70000, version: 2, deleted: true }]);
  },

  "a name removed while a payment from them is being recorded: the payment is refused": async ({ db, g, a, b }) => {
    const id = randomUUID();
    await a.call("delete from public.members where id = $1", [g.rahul]);
    const second = await startBlocked(db, b, a, () => create(b, g, id));
    await a.commit();
    const { error } = await second();
    assert.equal(error?.code, "22023");
    assert.equal(error.message, "The person paying is not in this group.");
    await b.rollback();
    assert.deepEqual(await saved(db, id), []);
  },

  "a name removed while they are being paid: the payment is refused": async ({ db, g, a, b }) => {
    const id = randomUUID();
    await a.call("delete from public.members where id = $1", [g.rahul]);
    const second = await startBlocked(db, b, a, () =>
      b.call("select * from public.create_payment($1, $2, $3, 100, $4)", [g.id, g.asha, g.rahul, id]),
    );
    await a.commit();
    const { error } = await second();
    assert.equal(error?.code, "22023");
    assert.equal(error.message, "The person being paid is not in this group.");
    await b.rollback();
    assert.deepEqual(await saved(db, id), []);
  },

  "a payment recorded while the name is being removed: the removal is refused": async ({ db, g, a, b }) => {
    const id = randomUUID();
    await create(a, g, id);
    const second = await startBlocked(db, b, a, () => b.call("delete from public.members where id = $1", [g.rahul]));
    await a.commit();
    assert.equal((await second()).error?.code, "23503");
    await b.rollback();
    assert.deepEqual(await saved(db, id), [{ amount: 70000, version: 1, deleted: false }]);
  },
};
