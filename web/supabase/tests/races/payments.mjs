// Two phones changing payments at the same moment. pgTAP runs on a single
// connection, so it can't test this. Each test holds one phone's transaction
// open, checks that the other phone really waits for it, then lets it finish.
//
// These commit their data, so only db-test-local.mjs runs them, on its
// throwaway database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

/** A new group: Asha and Bilal have joined, Rahul hasn't. */
async function newGroup(db) {
  const g = { id: randomUUID(), asha: randomUUID(), bilal: randomUUID(), rahul: randomUUID(), ashaUser: randomUUID(), bilalUser: randomUUID() };
  await db.query("insert into auth.users (id, email) values ($1, 'asha@example.com'), ($2, 'bilal@example.com')", [g.ashaUser, g.bilalUser]);
  await db.query("insert into public.groups (id, name) values ($1, 'Race')", [g.id]);
  await db.query(
    "insert into public.members (id, group_id, display_name, user_id) values ($2, $1, 'Asha', $3), ($4, $1, 'Bilal', $5), ($6, $1, 'Rahul', null)",
    [g.id, g.asha, g.ashaUser, g.bilal, g.bilalUser, g.rahul],
  );
  return g;
}

/** One phone: its own connection, signed in as `userId`, with a transaction open. */
async function phone(connect, userId) {
  const client = await connect();
  const { rows } = await client.query("select pg_backend_pid() as pid");
  // A mistake in a test should fail it, not hang the run.
  await client.query("set lock_timeout = '10s'");
  await client.query("begin");
  await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
  await client.query("set local role authenticated");
  return {
    pid: rows[0].pid,
    call: async (sql, params) => (await client.query(sql, params)).rows[0],
    commit: () => client.query("commit"),
    rollback: () => client.query("rollback"),
    close: () => client.end(),
  };
}

/**
 * Start `work` on `waiting` and wait until it is blocked by `holder`. Returns a
 * function that gives the outcome. (Returning the promise itself would make
 * this async function wait for it, before the holder can commit.)
 */
async function startBlocked(db, waiting, holder, work) {
  // Settled into a value, so a failure while we poll isn't an unhandled rejection.
  const result = work().then((value) => ({ value }), (error) => ({ error }));
  for (let i = 0; i < 200; i++) {
    const { rows } = await db.query("select $2::int = any(pg_blocking_pids($1)) as blocked", [waiting.pid, holder.pid]);
    if (rows[0].blocked) return () => result;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("the second phone was expected to wait for the first, but didn't");
}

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

/** Run every race, each in a new group, and return how many failed. */
export async function run(connect) {
  const db = await connect();
  let failed = 0;
  for (const [name, test] of Object.entries(tests)) {
    const phones = [];
    try {
      const g = await newGroup(db);
      // a and a2 are two requests from Asha's phone; b is Bilal's.
      for (const user of [g.ashaUser, g.ashaUser, g.bilalUser]) phones.push(await phone(connect, user));
      const [a, a2, b] = phones;
      await test({ db, connect, g, a, a2, b });
      console.log(`  ok      ${name}`);
    } catch (e) {
      failed++;
      console.log(`  not ok  ${name}\n          ${e.message.replaceAll("\n", "\n          ")}`);
    } finally {
      // Closing a connection also rolls back whatever it left open.
      for (const p of phones) await p.close().catch(() => {});
    }
  }
  await db.end();
  return { failed, total: Object.keys(tests).length };
}
