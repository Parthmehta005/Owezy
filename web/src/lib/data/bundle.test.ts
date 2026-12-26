import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/supabase/types";
import { fetchGroupBundle } from "./bundle";

const GROUP = "10000000-0000-0000-0000-000000000001";

const rows = {
  groups: { id: GROUP, name: "Goa trip" },
  members: [
    { id: "asha", display_name: "Asha", user_id: "user-asha", avatar_url: null },
    { id: "rahul", display_name: "Rahul", user_id: null, avatar_url: null },
  ],
  expenses: [],
  payments: [
    { id: "p1", from_member_id: "rahul", to_member_id: "asha", amount_paise: 70000, payment_date: "2026-12-26", created_at: "2026-12-26T09:00:00Z", created_by: "user-asha", version: 2 },
    { id: "p2", from_member_id: "rahul", to_member_id: "asha", amount_paise: 5, payment_date: "2026-12-25", created_at: "2026-12-25T09:00:00Z", created_by: "user-who-left", version: 1 },
    { id: "p3", from_member_id: "rahul", to_member_id: "asha", amount_paise: 6, payment_date: "2026-12-25", created_at: "2026-12-25T08:00:00Z", created_by: null, version: 1 },
  ],
};

/** A client whose every query on a table gives that table's canned answer. */
function client(errors: Partial<Record<keyof typeof rows, { code: string }>> = {}) {
  const from = (table: keyof typeof rows) => {
    const error = errors[table] ?? null;
    const answer = Promise.resolve({ data: error ? null : rows[table], error });
    const query: object = new Proxy(answer, {
      get: (target, key) => (key === "then" ? target.then.bind(target) : () => query),
    });
    return query;
  };
  return { from } as unknown as SupabaseClient<Database>;
}

describe("fetchGroupBundle: payments", () => {
  it("reads them, with the member who recorded each (null if they left)", async () => {
    const bundle = await fetchGroupBundle(client(), GROUP, "user-asha");
    expect(bundle?.payments).toEqual([
      { id: "p1", from: "rahul", to: "asha", amountPaise: 70000, date: "2026-12-26", createdAt: "2026-12-26T09:00:00Z", version: 2, recordedBy: "asha" },
      expect.objectContaining({ id: "p2", recordedBy: null }),
      expect.objectContaining({ id: "p3", recordedBy: null }),
    ]);
  });

  it.each(["PGRST205", "42P01"])("still loads the group from a database without payments (%s)", async (code) => {
    const bundle = await fetchGroupBundle(client({ payments: { code } }), GROUP, "user-asha");
    expect(bundle?.group.name).toBe("Goa trip");
    expect(bundle?.payments).toBeNull();
  });

  it("fails on any other error, rather than showing balances without the payments", async () => {
    await expect(fetchGroupBundle(client({ payments: { code: "57014" } }), GROUP, "user-asha")).rejects.toEqual({ code: "57014" });
  });
});
