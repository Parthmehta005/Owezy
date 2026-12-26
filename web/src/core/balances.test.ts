import { describe, expect, it } from "vitest";
import { computeBalances, pairwiseDebts } from "./balances";
import { addNames } from "./names";
import { splitEqual } from "./splits";
import type { Balances, Expense, Payment } from "./types";

const netSum = (balances: Balances) => Object.values(balances).reduce((sum, b) => sum + b.net, 0);

describe("computeBalances", () => {
  // test_logic.py: TestBalances.test_payer_shares_own_expense
  it("credits the payer and debits each sharer, payer included", () => {
    const expense: Expense = { payerId: "A", totalPaise: 30000, shares: { A: 10000, B: 10000, C: 10000 } };
    const balances = computeBalances(["A", "B", "C"], [expense]);
    expect(balances.A).toEqual({ paid: 30000, share: 10000, net: 20000 });
    expect(balances.B.net).toBe(-10000);
    expect(balances.C.net).toBe(-10000);
  });

  // test_logic.py: TestBalances.test_payer_not_a_participant
  it("handles a payer who is not sharing the expense", () => {
    const expense: Expense = { payerId: "A", totalPaise: 20000, shares: { B: 10000, C: 10000 } };
    const balances = computeBalances(["A", "B", "C"], [expense]);
    expect(balances.A).toEqual({ paid: 20000, share: 0, net: 20000 });
  });

  // test_logic.py: TestBalances.test_payer_only_participant_changes_nothing
  it("leaves nets at zero when the payer is the only sharer", () => {
    const expense: Expense = { payerId: "A", totalPaise: 5000, shares: { A: 5000 } };
    const balances = computeBalances(["A", "B"], [expense]);
    expect(balances.A.net).toBe(0);
    expect(balances.B.net).toBe(0);
  });

  // test_logic.py: TestBalances.test_balances_sum_to_zero
  it("produces nets that sum to zero", () => {
    const expenses: Expense[] = [
      { payerId: "A", totalPaise: 10000, shares: splitEqual(10000, ["A", "B", "C"]) },
      { payerId: "B", totalPaise: 4500, shares: { A: 1000, C: 3500 } },
    ];
    expect(netSum(computeBalances(["A", "B", "C"], expenses))).toBe(0);
  });

  // test_logic.py: TestNames.test_person_added_later_has_zero_balance_until_used
  it("gives a member added later zero balances until they are used", () => {
    const expense: Expense = { payerId: "Parth", totalPaise: 1000, shares: { Parth: 500, Rahul: 500 } };
    const members = addNames(["Parth", "Rahul"], ["Aditi"]);
    const balances = computeBalances(members, [expense]);
    expect(balances.Aditi).toEqual({ paid: 0, share: 0, net: 0 });
    expect(netSum(balances)).toBe(0);
  });

  it("returns zeros for every member when there are no expenses", () => {
    expect(computeBalances(["A", "B"], [])).toEqual({
      A: { paid: 0, share: 0, net: 0 },
      B: { paid: 0, share: 0, net: 0 },
    });
  });

  it("rejects an expense that names an unknown member", () => {
    expect(() => computeBalances(["A"], [{ payerId: "Z", totalPaise: 100, shares: { A: 100 } }])).toThrow(
      "Unknown member: Z",
    );
    expect(() => computeBalances(["A"], [{ payerId: "A", totalPaise: 100, shares: { Z: 100 } }])).toThrow(
      "Unknown member: Z",
    );
  });

  it("rejects an expense whose shares do not add up to its total", () => {
    expect(() => computeBalances(["A", "B"], [{ payerId: "A", totalPaise: 100, shares: { B: 90 } }])).toThrow(
      "do not add up",
    );
  });
});

describe("computeBalances with payments", () => {
  // A paid 900 for A, B and C: B and C owe A 300 each.
  const dinner: Expense = { payerId: "A", totalPaise: 900, shares: { A: 300, B: 300, C: 300 } };
  const nets = (payments: Payment[], expenses = [dinner]) =>
    Object.fromEntries(Object.entries(computeBalances(["A", "B", "C"], expenses, payments)).map(([id, b]) => [id, b.net]));

  it("lowers both people's balances by exactly the amount paid, and nobody else's", () => {
    expect(nets([])).toEqual({ A: 600, B: -300, C: -300 });
    expect(nets([{ from: "B", to: "A", amountPaise: 100 }])).toEqual({ A: 500, B: -200, C: -300 });
  });

  it("brings the payer to zero when they pay in full, in one payment or several", () => {
    expect(nets([{ from: "B", to: "A", amountPaise: 300 }]).B).toBe(0);
    expect(nets([1, 99, 200].map((amountPaise) => ({ from: "B", to: "A", amountPaise }))).B).toBe(0);
  });

  it("turns the balance around when they pay too much", () => {
    expect(nets([{ from: "B", to: "A", amountPaise: 450 }])).toEqual({ A: 150, B: 150, C: -300 });
  });

  it("counts a payment with no expenses, like an advance", () => {
    expect(nets([{ from: "B", to: "C", amountPaise: 500 }], [])).toEqual({ A: 0, B: 500, C: -500 });
  });

  it("cancels a payment that is paid straight back", () => {
    const there: Payment = { from: "B", to: "A", amountPaise: 100 };
    const back: Payment = { from: "A", to: "B", amountPaise: 100 };
    expect(nets([there, back])).toEqual(nets([]));
  });

  it("does not count payments as spending: paid and share stay as they were", () => {
    const balances = computeBalances(["A", "B", "C"], [dinner], [{ from: "B", to: "A", amountPaise: 300 }]);
    expect(balances.A).toEqual({ paid: 900, share: 300, net: 300 });
    expect(balances.B).toEqual({ paid: 0, share: 300, net: 0 });
  });

  it("gives the same result whatever order the payments come in", () => {
    const payments: Payment[] = [
      { from: "B", to: "A", amountPaise: 100 },
      { from: "C", to: "A", amountPaise: 300 },
      { from: "A", to: "C", amountPaise: 50 },
    ];
    expect(nets([...payments].reverse())).toEqual(nets(payments));
  });

  it("does not modify the payments", () => {
    const payments: Payment[] = [{ from: "B", to: "A", amountPaise: 100 }];
    const copy = structuredClone(payments);
    computeBalances(["A", "B", "C"], [dinner], payments);
    expect(payments).toEqual(copy);
  });

  it("rejects a payment to or from an unknown member", () => {
    expect(() => nets([{ from: "Z", to: "A", amountPaise: 100 }])).toThrow("Unknown member: Z");
    expect(() => nets([{ from: "A", to: "Z", amountPaise: 100 }])).toThrow("Unknown member: Z");
  });
});

describe.each([
  ["computeBalances", (p: Payment) => computeBalances(["A", "B"], [], [p])],
  ["pairwiseDebts", (p: Payment) => pairwiseDebts([], [p])],
])("%s rejects an impossible payment", (_, run) => {
  it.each([
    ["zero", 0, "greater than 0"],
    ["negative", -100, "greater than 0"],
    ["part of a paisa", 0.5, "whole number of paise"],
    ["not a number", NaN, "whole number of paise"],
    ["too large to be exact", Number.MAX_SAFE_INTEGER + 1, "whole number of paise"],
  ])("%s", (_name, amountPaise, message) => {
    expect(() => run({ from: "A", to: "B", amountPaise })).toThrow(message);
  });

  it("to yourself", () => {
    expect(() => run({ from: "A", to: "A", amountPaise: 100 })).toThrow("two different members");
  });
});

describe("pairwiseDebts", () => {
  // test_logic.py: TestPairwiseDebts.test_opposite_debts_are_netted
  it("nets opposite debts between the same two members", () => {
    const expenses: Expense[] = [
      { payerId: "A", totalPaise: 30000, shares: { A: 10000, B: 10000, C: 10000 } },
      { payerId: "B", totalPaise: 10000, shares: { A: 5000, B: 5000 } },
    ];
    // B owes A 100, A owes B 50 -> B owes A 50. C owes A 100.
    expect(pairwiseDebts(expenses)).toEqual([
      { from: "B", to: "A", amountPaise: 5000 },
      { from: "C", to: "A", amountPaise: 10000 },
    ]);
  });

  // test_logic.py: TestPairwiseDebts.test_exactly_cancelling_debts_disappear
  it("drops debts that cancel out exactly", () => {
    const expenses: Expense[] = [
      { payerId: "A", totalPaise: 10000, shares: { B: 10000 } },
      { payerId: "B", totalPaise: 10000, shares: { A: 10000 } },
    ];
    expect(pairwiseDebts(expenses)).toEqual([]);
  });

  it("adds up repeated debts in the same direction", () => {
    const expenses: Expense[] = [
      { payerId: "A", totalPaise: 1000, shares: { B: 1000 } },
      { payerId: "A", totalPaise: 500, shares: { A: 250, B: 250 } },
    ];
    expect(pairwiseDebts(expenses)).toEqual([{ from: "B", to: "A", amountPaise: 1250 }]);
  });

  it("ignores the payer's own share and zero shares", () => {
    const expenses: Expense[] = [{ payerId: "A", totalPaise: 1000, shares: { A: 1000, B: 0 } }];
    expect(pairwiseDebts(expenses)).toEqual([]);
  });

  it("does not modify the input expenses", () => {
    const expenses: Expense[] = [{ payerId: "A", totalPaise: 1000, shares: { B: 1000 } }];
    const copy = structuredClone(expenses);
    pairwiseDebts(expenses);
    expect(expenses).toEqual(copy);
  });
});

describe("pairwiseDebts with payments", () => {
  const bOwesA: Expense = { payerId: "A", totalPaise: 700, shares: { B: 700 } };
  const pay = (from: string, to: string, amountPaise: number): Payment => ({ from, to, amountPaise });

  it("takes a part payment off the debt", () => {
    expect(pairwiseDebts([bOwesA], [pay("B", "A", 500)])).toEqual([{ from: "B", to: "A", amountPaise: 200 }]);
  });

  it("drops the debt once it is paid in full, in one payment or several", () => {
    expect(pairwiseDebts([bOwesA], [pay("B", "A", 700)])).toEqual([]);
    expect(pairwiseDebts([bOwesA], [pay("B", "A", 300), pay("B", "A", 400)])).toEqual([]);
  });

  it("turns the debt around when they pay too much", () => {
    expect(pairwiseDebts([bOwesA], [pay("B", "A", 1000)])).toEqual([{ from: "A", to: "B", amountPaise: 300 }]);
  });

  it("adds to the debt when the person owed is the one who pays", () => {
    expect(pairwiseDebts([bOwesA], [pay("A", "B", 100)])).toEqual([{ from: "B", to: "A", amountPaise: 800 }]);
  });

  it("makes a debt of a payment between people who owed nothing", () => {
    expect(pairwiseDebts([], [pay("B", "C", 500)])).toEqual([{ from: "C", to: "B", amountPaise: 500 }]);
  });

  it("leaves other people's debts alone", () => {
    const cOwesA: Expense = { payerId: "A", totalPaise: 400, shares: { C: 400 } };
    expect(pairwiseDebts([bOwesA, cOwesA], [pay("B", "A", 700)])).toEqual([{ from: "C", to: "A", amountPaise: 400 }]);
  });

  it("does not modify the payments", () => {
    const payments = [pay("B", "A", 500)];
    const copy = structuredClone(payments);
    pairwiseDebts([bOwesA], payments);
    expect(payments).toEqual(copy);
  });
});

describe("pairwiseDebts: debts that go round in a circle", () => {
  /** `from` owes `to`: `to` paid for them. */
  const owes = (from: string, to: string, amountPaise: number): Expense => ({ payerId: to, totalPaise: amountPaise, shares: { [from]: amountPaise } });
  const pay = (from: string, to: string, amountPaise: number): Payment => ({ from, to, amountPaise });

  it("are gone once the simplified payment settles everyone", () => {
    // A owes B, B owes C. Simplified: A pays C. That leaves the circle A -> B -> C -> A.
    const expenses = [owes("A", "B", 100), owes("B", "C", 100)];
    expect(pairwiseDebts(expenses, [pay("A", "C", 100)])).toEqual([]);
  });

  it("shrink by the smallest debt in the circle, leaving the rest", () => {
    const expenses = [owes("A", "B", 100), owes("B", "C", 150)];
    expect(pairwiseDebts(expenses, [pay("A", "C", 60)])).toEqual([
      { from: "A", to: "B", amountPaise: 40 },
      { from: "B", to: "C", amountPaise: 90 },
    ]);
  });

  it("are all removed when several share people", () => {
    // A -> B -> C -> A and A -> B -> D -> A, both through A -> B.
    const expenses = [owes("A", "B", 200), owes("B", "C", 100), owes("B", "D", 100)];
    expect(pairwiseDebts(expenses, [pay("A", "C", 100), pay("A", "D", 100)])).toEqual([]);
  });

  it("are found when the walk starts outside the circle", () => {
    // D owes A, who is in the circle A -> B -> C -> A.
    const expenses = [owes("D", "A", 30), owes("A", "B", 100), owes("B", "C", 100)];
    expect(pairwiseDebts(expenses, [pay("A", "C", 100)])).toEqual([{ from: "D", to: "A", amountPaise: 30 }]);
  });

  it("are not mistaken for two routes to the same person", () => {
    // A owes B and C, who both owe D: no circle, so nothing changes.
    const expenses = [owes("A", "B", 10), owes("A", "C", 20), owes("B", "D", 30), owes("C", "D", 40), owes("E", "F", 5)];
    const debts = pairwiseDebts(expenses);
    expect(pairwiseDebts(expenses, [pay("E", "F", 5)])).toEqual(debts.slice(0, 4));
  });

  it("are looked for quickly in a big group", () => {
    // 30 people, each owing everyone after them: hundreds of millions of
    // routes, so a search that walks them all never finishes.
    const ids = Array.from({ length: 30 }, (_, i) => `m${i}`);
    const expenses = ids.flatMap((from, i) => ids.slice(i + 1).map((to) => owes(from, to, 100)));
    expect(pairwiseDebts(expenses, [pay("m0", "m1", 100)])).toHaveLength(expenses.length - 1);
  });

  it("stay as they are in a group with no payments (the owner's choice)", () => {
    const circle = [owes("A", "B", 100), owes("B", "C", 100), owes("C", "A", 100)];
    expect(pairwiseDebts(circle)).toHaveLength(3);
    expect(pairwiseDebts(circle, [])).toHaveLength(3);
  });
});
