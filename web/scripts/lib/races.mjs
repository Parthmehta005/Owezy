// Helpers for the two-connection tests in supabase/tests/races/.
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
export async function phone(connect, userId) {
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
export async function startBlocked(db, waiting, holder, work) {
  // Settled into a value, so a failure while we poll isn't an unhandled rejection.
  const result = work().then((value) => ({ value }), (error) => ({ error }));
  for (let i = 0; i < 200; i++) {
    const { rows } = await db.query("select $2::int = any(pg_blocking_pids($1)) as blocked", [waiting.pid, holder.pid]);
    if (rows[0].blocked) return () => result;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("the second phone was expected to wait for the first, but didn't");
}

/** Run every race, each in a new group, and return how many failed. */
export async function runRaces(tests, connect) {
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
