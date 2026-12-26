import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/supabase/types";
import { sameExpense, saveNewExpense, type NewExpense } from "./expense-mutations";

const input: NewExpense = {
  id: "e1", description: "Cab", payerId: "asha", totalPaise: 15000, splitType: "equal", shares: { asha: 7500, rahul: 7500 }, date: "2026-12-26",
};
const stored = {
  description: "Cab", payer_member_id: "asha", total_paise: 15000, split_type: "equal", expense_date: "2026-12-26", version: 3,
};
const storedShares = [
  { member_id: "asha", share_paise: 7500 },
  { member_id: "rahul", share_paise: 7500 },
];

type Answer = { data?: unknown; error?: { code: string } };

/** A client with canned answers per call, which remembers the order of calls. */
function client(answers: { create?: Answer; shares?: Answer; update?: Answer } = {}) {
  const calls: string[] = [];
  let updated: Record<string, unknown> | null = null;
  const answer = (a: Answer) => ({ data: a.data ?? null, error: a.error ?? null });
  const supabase = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push(name);
      if (name === "create_expense") return answer(answers.create ?? { data: stored });
      updated = args;
      return answer(answers.update ?? { data: stored });
    },
    from: (table: string) => ({
      select: () => ({
        eq: async (column: string, id: string) => {
          calls.push(`${table} ${column}=${id}`);
          return answer(answers.shares ?? { data: storedShares });
        },
      }),
    }),
  };
  return { calls, updated: () => updated, supabase: supabase as unknown as SupabaseClient<Database> };
}

const READ = "expense_shares expense_id=e1";

describe("saveNewExpense", () => {
  it("is one request the first time", async () => {
    const c = client();
    await saveNewExpense(c.supabase, "g", input, false);
    expect(c.calls).toEqual(["create_expense"]);
  });

  it("changes nothing when a retry matches what is stored", async () => {
    const c = client();
    await saveNewExpense(c.supabase, "g", input, true);
    expect(c.calls).toEqual(["create_expense", READ]);
  });

  it.each([
    ["amount", { totalPaise: 20000, shares: { asha: 10000, rahul: 10000 } }],
    ["description", { description: "Taxi" }],
    ["payer", { payerId: "rahul" }],
    ["date", { date: "2026-12-25" }],
    ["split type", { splitType: "unequal" as const }],
    ["shares alone", { shares: { asha: 5000, rahul: 10000 } }],
    ["people alone", { shares: { asha: 7500, neha: 7500 } }],
  ])("makes the correction when a retry has a new %s", async (_, change) => {
    const c = client();
    const corrected = { ...input, ...change };
    await saveNewExpense(c.supabase, "g", corrected, true);
    expect(c.calls).toEqual(["create_expense", READ, "update_expense"]);
    expect(c.updated()).toEqual({
      expense_id: "e1", expected_version: 3, description: corrected.description, payer_member_id: corrected.payerId,
      total_paise: corrected.totalPaise, split_type: corrected.splitType, shares: corrected.shares, expense_date: corrected.date,
    });
  });

  it("fails when any step fails, so the sheet can come back", async () => {
    const error = { code: "PT409" };
    const corrected = { ...input, description: "Taxi" };
    for (const failing of [{ create: { error } }, { shares: { error } }, { update: { error } }]) {
      await expect(saveNewExpense(client(failing).supabase, "g", corrected, true)).rejects.toEqual(error);
    }
  });
});

describe("sameExpense", () => {
  it("ignores spaces around the description, and people with a zero share", () => {
    expect(sameExpense(input, { ...input, description: " Cab ", shares: { ...input.shares, neha: 0 } })).toBe(true);
    expect(sameExpense({ ...input, shares: { ...input.shares, neha: 0 } }, input)).toBe(true);
  });

  it("notices someone added or left out, whichever copy they are in", () => {
    const more = { ...input, shares: { ...input.shares, neha: 1 } };
    expect(sameExpense(input, more)).toBe(false);
    expect(sameExpense(more, input)).toBe(false);
  });
});
