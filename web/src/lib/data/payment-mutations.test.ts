import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/supabase/types";
import type { BundlePayment, GroupBundle } from "./bundle";
import { addPayment, removePayment, samePayment, savePayment, updatePayment, type NewPayment } from "./payment-mutations";

const input: NewPayment = { id: "p1", from: "rahul", to: "asha", amountPaise: 50000, date: "2026-12-26" };

/** A client that answers each RPC in turn and remembers the calls. */
function client(...answers: { data?: unknown; error?: { code: string } }[]) {
  const calls: [string, Record<string, unknown>][] = [];
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push([name, args]);
    const { data = null, error = null } = answers[calls.length - 1];
    return { data, error };
  };
  return { calls, supabase: { rpc } as unknown as SupabaseClient<Database> };
}

describe("savePayment", () => {
  const stored = { amount_paise: 50000, payment_date: "2026-12-26", version: 1 };

  it("creates it once, under the phone's id", async () => {
    const { calls, supabase } = client({ data: stored });
    await savePayment(supabase, "g", input);
    expect(calls).toEqual([
      ["create_payment", { group_id: "g", from_member_id: "rahul", to_member_id: "asha", amount_paise: 50000, payment_id: "p1", payment_date: "2026-12-26" }],
    ]);
  });

  it.each([
    ["amount", { amount_paise: 70000 }],
    ["date", { payment_date: "2026-12-25" }],
  ])("makes the change when a retry has a new %s but the first attempt did get through", async (_, before) => {
    const { calls, supabase } = client({ data: { ...stored, ...before, version: 3 } }, { data: stored });
    await savePayment(supabase, "g", input);
    expect(calls[1]).toEqual([
      "update_payment",
      { payment_id: "p1", expected_version: 3, from_member_id: "rahul", to_member_id: "asha", amount_paise: 50000, payment_date: "2026-12-26" },
    ]);
  });

  it("fails when either step fails", async () => {
    await expect(savePayment(client({ error: { code: "42501" } }).supabase, "g", input)).rejects.toEqual({ code: "42501" });
    const second = client({ data: { ...stored, amount_paise: 1 } }, { error: { code: "PT409" } });
    await expect(savePayment(second.supabase, "g", input)).rejects.toEqual({ code: "PT409" });
  });
});

describe("updatePayment", () => {
  it("sends the change with the version it was based on", async () => {
    const { calls, supabase } = client({});
    await updatePayment(supabase, { ...input, expectedVersion: 4 });
    expect(calls).toEqual([
      ["update_payment", { payment_id: "p1", expected_version: 4, from_member_id: "rahul", to_member_id: "asha", amount_paise: 50000, payment_date: "2026-12-26" }],
    ]);
  });

  it("fails if the server refuses", async () => {
    await expect(updatePayment(client({ error: { code: "PT409" } }).supabase, { ...input, expectedVersion: 1 })).rejects.toEqual({ code: "PT409" });
  });
});

describe("the cached payments", () => {
  const payment = (id: string, date: string, createdAt: string): BundlePayment => ({ ...input, id, date, createdAt, version: 1, recordedBy: null });
  const bundle = (payments: BundlePayment[] | null): GroupBundle => ({ group: { id: "g", name: "Goa" }, members: [], meId: null, expenses: [], payments });
  const a = payment("a", "2026-12-26", "2");
  const b = payment("b", "2026-12-26", "1");
  const c = payment("c", "2026-12-20", "3");

  it("add in list order, replacing one with the same id", () => {
    expect(addPayment(bundle([a, c]), b)?.payments).toEqual([a, b, c]);
    const again = { ...a, pending: true };
    expect(addPayment(bundle([a, c]), again)?.payments).toEqual([again, c]);
  });

  it("remove just the one", () => {
    expect(removePayment(bundle([a, b, c]), "b")?.payments).toEqual([a, c]);
  });

  it("stay as they are when there's no group, or no payments table", () => {
    for (const none of [undefined, null, bundle(null)]) {
      expect(addPayment(none, a)).toBe(none);
      expect(removePayment(none, "a")).toBe(none);
    }
  });
});

describe("samePayment", () => {
  it("compares everything but the id", () => {
    expect(samePayment(input, { ...input })).toBe(true);
    for (const change of [{ from: "neha" }, { to: "neha" }, { amountPaise: 1 }, { date: "2026-12-25" }]) {
      expect(samePayment(input, { ...input, ...change })).toBe(false);
    }
  });
});
