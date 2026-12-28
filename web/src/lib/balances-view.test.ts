import { describe, expect, it } from "vitest";
import { computeBalances, pairwiseDebts } from "@/core/balances";
import { simplifyDebts } from "@/core/simplify";
import type { BundleExpense, BundlePayment, GroupBundle } from "@/lib/data/bundle";
import { debtLines, groupBalances, mySummary, paymentCount, rawDebts, simplifiedDebts, splitMine } from "./balances-view";

/**
 * Fixture group (amounts in paise), worked out by hand:
 *   1. Asha paid ₹3,000 for Asha, Rahul, Neha equally  -> Rahul owes Asha ₹1,000, Neha owes Asha ₹1,000
 *   2. Neha paid ₹1,50,000: Neha ₹30,000, Bilal ₹1,20,000 -> Bilal owes Neha ₹1,20,000
 *   3. Rahul paid ₹600 for Rahul, Bilal equally         -> Bilal owes Rahul ₹300
 * Nets: Asha +₹2,000, Rahul -₹700, Neha +₹1,19,000, Bilal -₹1,20,300 (sum 0).
 */
const ids = ["asha", "rahul", "neha", "bilal"] as const;

function expense(id: string, payerId: string, totalPaise: number, shares: Record<string, number>): BundleExpense {
  return { id, description: id, payerId, totalPaise, splitType: "unequal", date: "2026-11-20", createdAt: "", version: 1, shares };
}

function fixture(me: string | null): GroupBundle {
  return {
    group: { id: "g", name: "Goa trip" },
    members: ids.map((id) => ({ id, displayName: id[0].toUpperCase() + id.slice(1), isPlaceholder: false, isMe: id === me, avatarUrl: null, upiId: null })),
    meId: me,
    expenses: [
      expense("rahul-600", "rahul", 60000, { rahul: 30000, bilal: 30000 }),
      expense("neha-150000", "neha", 15000000, { neha: 3000000, bilal: 12000000 }),
      expense("asha-3000", "asha", 300000, { asha: 100000, rahul: 100000, neha: 100000 }),
    ],
    payments: [],
  };
}

describe("groupBalances", () => {
  it("matches core computeBalances in member order", () => {
    const bundle = fixture("asha");
    expect(groupBalances(bundle)).toEqual(computeBalances([...ids], bundle.expenses));
  });

  it("gives the hand-worked nets, summing to zero", () => {
    const nets = Object.fromEntries(Object.entries(groupBalances(fixture("asha"))).map(([id, b]) => [id, b.net]));
    expect(nets).toEqual({ asha: 200000, rahul: -70000, neha: 11900000, bilal: -12030000 });
  });
});

describe("mySummary", () => {
  const summaryFor = (me: string | null, bundle = fixture(me)) => mySummary(bundle, groupBalances(bundle));

  it("says what you get back, or what you owe", () => {
    expect(summaryFor("asha")).toEqual({ kind: "gets_back", amountPaise: 200000 });
    expect(summaryFor("bilal")).toEqual({ kind: "owes", amountPaise: 12030000 });
  });

  it("is settled when your net is zero, including with no expenses", () => {
    expect(summaryFor("asha", { ...fixture("asha"), expenses: [] })).toEqual({ kind: "settled" });
    const evenBundle = { ...fixture("asha"), expenses: [expense("solo", "asha", 5000, { asha: 5000 })] };
    expect(summaryFor("asha", evenBundle)).toEqual({ kind: "settled" });
  });

  it("is null for someone who isn't a member", () => {
    expect(summaryFor(null)).toBeNull();
  });
});

describe("raw debts", () => {
  it("are exactly core pairwiseDebts", () => {
    const bundle = fixture("asha");
    expect(rawDebts(bundle)).toEqual(pairwiseDebts(bundle.expenses));
  });

  it("read from Asha's side: hers first, then biggest first", () => {
    const bundle = fixture("asha");
    expect(debtLines(bundle, rawDebts(bundle)).map((l) => [l.text, l.amountPaise, l.tone])).toEqual([
      ["Rahul owes you", 100000, "positive"],
      ["Neha owes you", 100000, "positive"],
      ["Bilal owes Neha", 12000000, "neutral"],
      ["Bilal owes Rahul", 30000, "neutral"],
    ]);
  });

  it("read from Bilal's side", () => {
    const bundle = fixture("bilal");
    expect(debtLines(bundle, rawDebts(bundle)).map((l) => [l.text, l.tone])).toEqual([
      ["You owe Neha", "negative"],
      ["You owe Rahul", "negative"],
      ["Rahul owes Asha", "neutral"],
      ["Neha owes Asha", "neutral"],
    ]);
  });

  it("net out opposite debts between the same two people", () => {
    const bundle = {
      ...fixture("asha"),
      expenses: [
        expense("a", "asha", 1000, { asha: 500, rahul: 500 }),
        expense("b", "rahul", 600, { asha: 300, rahul: 300 }),
      ],
    };
    expect(debtLines(bundle, rawDebts(bundle)).map((l) => [l.text, l.amountPaise])).toEqual([["Rahul owes you", 200]]);
  });
});

describe("simplified debts", () => {
  it("are exactly core simplifyDebts in member order", () => {
    const bundle = fixture("asha");
    const balances = groupBalances(bundle);
    expect(simplifiedDebts(bundle, balances)).toEqual(simplifyDebts([...ids], balances));
  });

  it("settle the fixture in 3 payments instead of 4, read from Bilal's side", () => {
    const bundle = fixture("bilal");
    const lines = debtLines(bundle, simplifiedDebts(bundle, groupBalances(bundle)));
    expect(lines.map((l) => [l.text, l.amountPaise])).toEqual([
      ["You owe Neha", 11900000],
      ["You owe Asha", 130000],
      ["Rahul owes Asha", 70000],
    ]);
    expect(paymentCount(rawDebts(bundle).length, lines.length)).toBe("4 → 3 payments");
  });

  it("leave everyone at zero", () => {
    const bundle = fixture("asha");
    const nets = Object.fromEntries(Object.entries(groupBalances(bundle)).map(([id, b]) => [id, b.net]));
    for (const d of simplifiedDebts(bundle, groupBalances(bundle))) {
      nets[d.from] += d.amountPaise;
      nets[d.to] -= d.amountPaise;
    }
    expect(Object.values(nets).every((n) => n === 0)).toBe(true);
  });

  it("count one payment in the singular", () => {
    expect(paymentCount(1, 1)).toBe("1 → 1 payment");
  });
});

describe("splitMine", () => {
  it("splits raw debts into yours and between others", () => {
    const bundle = fixture("asha");
    const { mine, others } = splitMine(debtLines(bundle, rawDebts(bundle)));
    expect(mine.map((l) => l.text)).toEqual(["Rahul owes you", "Neha owes you"]);
    expect(others.map((l) => l.text)).toEqual(["Bilal owes Neha", "Bilal owes Rahul"]);
  });

  it("with Simplify on, both sections show payments instead", () => {
    const bundle = fixture("asha");
    const { mine, others } = splitMine(debtLines(bundle, simplifiedDebts(bundle, groupBalances(bundle))));
    expect(mine.map((l) => [l.text, l.amountPaise])).toEqual([
      ["Bilal owes you", 130000],
      ["Rahul owes you", 70000],
    ]);
    expect(others.map((l) => [l.text, l.amountPaise])).toEqual([["Bilal owes Neha", 11900000]]);
  });
});

describe("payments", () => {
  const paid = (from: string, to: string, amountPaise: number, extra?: Partial<BundlePayment>): BundlePayment => ({
    id: `${from}-${to}-${amountPaise}`, from, to, amountPaise, date: "2026-11-21", createdAt: "", version: 1, recordedBy: null, ...extra,
  });
  const withPayments = (me: string, ...payments: BundlePayment[]): GroupBundle => ({ ...fixture(me), payments });
  const raw = (b: GroupBundle) => debtLines(b, rawDebts(b)).map((l) => [l.text, l.amountPaise]);
  const simplified = (b: GroupBundle) => debtLines(b, simplifiedDebts(b, groupBalances(b)));

  it("lower the summary, the raw debt and the simplified one by what was paid", () => {
    const b = withPayments("asha", paid("rahul", "asha", 40000));
    expect(mySummary(b, groupBalances(b))).toEqual({ kind: "gets_back", amountPaise: 160000 });
    expect(raw(b)).toContainEqual(["Rahul owes you", 60000]);
    expect(simplified(b).map((l) => [l.text, l.amountPaise])).toContainEqual(["Rahul owes you", 30000]);
  });

  it("count from the moment you tap Save, before the server has them", () => {
    const b = withPayments("asha", paid("rahul", "asha", 100000, { pending: true }));
    expect(raw(b).map(([text]) => text)).not.toContain("Rahul owes you");
  });

  it("settle everyone when every simplified payment is made", () => {
    const start = withPayments("asha");
    const b = withPayments("asha", ...simplified(start).map((l) => paid(l.from, l.to, l.amountPaise)));
    expect(raw(b)).toEqual([]);
    expect(simplified(b)).toEqual([]);
    expect(mySummary(b, groupBalances(b))).toEqual({ kind: "settled" });
  });

  it("change nothing while the database has no payments table", () => {
    const b = { ...fixture("asha"), payments: null };
    expect(raw(b)).toEqual(raw(fixture("asha")));
    expect(groupBalances(b)).toEqual(groupBalances(fixture("asha")));
  });
});
