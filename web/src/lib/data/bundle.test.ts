import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/supabase/types";
import { fetchGroupBundle } from "./bundle";

const GROUP = "10000000-0000-0000-0000-000000000001";

const rows = {
  groups: { id: GROUP, name: "Goa trip" },
  members: [
    { id: "asha", display_name: "Asha", user_id: "user-asha", avatar_url: null, upi_id: "asha@okaxis" },
    { id: "rahul", display_name: "Rahul", user_id: null, avatar_url: null, upi_id: null },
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

describe("fetchGroupBundle: UPI IDs", () => {
  it("come with the members", async () => {
    const bundle = await fetchGroupBundle(client(), GROUP, "user-asha");
    expect(bundle?.members.map((m) => [m.displayName, m.upiId])).toEqual([["Asha", "asha@okaxis"], ["Rahul", null]]);
  });

  /** A database without the upi_id column: asking for it fails the whole query. */
  function withoutColumn(secondError: { code: string } | null = null, firstError = { code: "42703" }) {
    const asked: string[] = [];
    const usual = client();
    const from = (table: string) => {
      if (table !== "members") return usual.from(table as "groups");
      return {
        select: (columns: string) => {
          asked.push(columns);
          const error = columns.includes("upi_id") ? firstError : secondError;
          const data = error ? null : rows.members.map(({ id, display_name, user_id, avatar_url }) => ({ id, display_name, user_id, avatar_url }));
          const query = { eq: () => query, order: async () => ({ data, error }) };
          return query;
        },
      };
    };
    return { asked, supabase: { from } as unknown as SupabaseClient<Database> };
  }

  it("are all missing, and the group still loads, from a database that can't store them", async () => {
    const { asked, supabase } = withoutColumn();
    const bundle = await fetchGroupBundle(supabase, GROUP, "user-asha");
    expect(bundle?.members.map((m) => [m.displayName, m.upiId])).toEqual([["Asha", null], ["Rahul", null]]);
    expect(asked).toHaveLength(2);
  });

  it("don't hide any other failure", async () => {
    await expect(fetchGroupBundle(client({ members: { code: "57014" } }), GROUP, "user-asha")).rejects.toEqual({ code: "57014" });
    // Even if asking again without UPI IDs would work: they'd vanish from the screen.
    await expect(fetchGroupBundle(withoutColumn(null, { code: "57014" }).supabase, GROUP, "user-asha")).rejects.toEqual({ code: "57014" });
    await expect(fetchGroupBundle(withoutColumn({ code: "57014" }).supabase, GROUP, "user-asha")).rejects.toEqual({ code: "57014" });
  });
});
