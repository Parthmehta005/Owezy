// The same person joining a group on one phone while changing their UPI ID on
// another. The copy in the new group must end up the same as on the profile.
// See payments.mjs for how these work.
import assert from "node:assert/strict";
import { phone, startBlocked } from "../../../scripts/lib/races.mjs";

const setUpi = (p, upi) => p.call("select public.set_upi_id($1)", [upi]);

/** A group of Bilal's that Asha can join, committed. */
async function otherGroup(connect, db, g) {
  const p = await phone(connect, g.bilalUser);
  const { create_group: id } = await p.call("select public.create_group('Flat', 'Bilal', array[]::text[])");
  await p.commit();
  await p.close();
  return { id, code: (await db.query("select invite_code from public.groups where id = $1", [id])).rows[0].invite_code };
}
const join = (p, group) => p.call("select public.join_group($1, null, 'Asha')", [group.code]);

/** Asha's UPI ID on her profile, then on each of her member rows. */
const saved = async (db, g) =>
  (
    await db.query(
      `select upi_id from public.profiles where id = $1
       union all select upi_id from public.members where user_id = $1`,
      [g.ashaUser],
    )
  ).rows.map((r) => r.upi_id);

export const tests = {
  "joining a group, then changing the UPI ID: the new group gets the new one": async ({ db, connect, g, a, a2 }) => {
    const group = await otherGroup(connect, db, g);
    await join(a, group);
    const change = await startBlocked(db, a2, a, () => setUpi(a2, "asha@new"));
    await a.commit();
    assert.equal((await change()).error, undefined);
    await a2.commit();
    assert.deepEqual(await saved(db, g), ["asha@new", "asha@new", "asha@new"]);
  },

  "changing the UPI ID, then joining a group: the new group gets the new one": async ({ db, connect, g, a, a2 }) => {
    const group = await otherGroup(connect, db, g);
    await setUpi(a, "asha@new");
    const joining = await startBlocked(db, a2, a, () => join(a2, group));
    await a.commit();
    assert.equal((await joining()).error, undefined);
    await a2.commit();
    assert.deepEqual(await saved(db, g), ["asha@new", "asha@new", "asha@new"]);
  },

  "changing it on two phones at once: the last one wins everywhere": async ({ db, g, a, a2 }) => {
    await setUpi(a, "asha@one");
    const second = await startBlocked(db, a2, a, () => setUpi(a2, "asha@two"));
    await a.commit();
    assert.equal((await second()).error, undefined);
    await a2.commit();
    assert.deepEqual(await saved(db, g), ["asha@two", "asha@two"]);
  },

  "leaving a group while changing it: the group you left doesn't get it": async ({ db, g, a, a2 }) => {
    await a.call("update public.members set user_id = null where user_id = $1 returning id", [g.ashaUser]);
    const change = await startBlocked(db, a2, a, () => setUpi(a2, "asha@new"));
    await a.commit();
    assert.equal((await change()).error, undefined);
    await a2.commit();
    const left = (await db.query("select user_id, upi_id from public.members where id = $1", [g.asha])).rows;
    assert.deepEqual(left, [{ user_id: null, upi_id: null }]);
  },
};
