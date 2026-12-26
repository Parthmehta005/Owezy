/**
 * Balances and raw debts. Port of compute_balances / pairwise_debts from
 * logic.py, plus payments between members, which the Python app doesn't have.
 */
import { assertPaise, type Paise } from "./money";
import type { Balances, Debt, Expense, MemberId, Payment } from "./types";

/** Throws unless the expense's amounts are whole paise and its shares sum to its total. */
function assertConsistent(expense: Expense): void {
  assertPaise(expense.totalPaise, "Total");
  let sum = 0;
  for (const share of Object.values(expense.shares)) {
    assertPaise(share, "Each share");
    sum += share;
  }
  if (sum !== expense.totalPaise) {
    throw new Error("An expense's shares do not add up to its total.");
  }
}

/** Throws unless the payment is a positive whole number of paise between two different members. */
function assertValidPayment(payment: Payment): void {
  assertPaise(payment.amountPaise, "Payment");
  if (payment.amountPaise <= 0) throw new Error("A payment must be greater than 0.");
  if (payment.from === payment.to) throw new Error("A payment must be between two different members.");
}

/**
 * Each member's paid / share / net totals, in paise, for every member in
 * `memberIds` (members with no expenses or payments get zeros). Nets always
 * sum to 0.
 */
export function computeBalances(
  memberIds: readonly MemberId[],
  expenses: readonly Expense[],
  payments: readonly Payment[] = [],
): Balances {
  const balances: Balances = {};
  for (const id of memberIds) balances[id] = { paid: 0, share: 0, net: 0 };

  const entry = (id: MemberId) => {
    const balance = balances[id];
    if (!balance) throw new Error(`Unknown member: ${id}`);
    return balance;
  };

  for (const expense of expenses) {
    assertConsistent(expense);
    entry(expense.payerId).paid += expense.totalPaise;
    for (const [id, share] of Object.entries(expense.shares)) {
      entry(id).share += share;
    }
  }
  for (const balance of Object.values(balances)) {
    balance.net = balance.paid - balance.share;
  }
  for (const payment of payments) {
    assertValidPayment(payment);
    entry(payment.from).net += payment.amountPaise;
    entry(payment.to).net -= payment.amountPaise;
  }
  return balances;
}

/**
 * The raw debts the expenses imply (the "before simplification" view): each
 * sharer owes the payer their share, and opposite debts between the same two
 * members are netted. A payment counts against what its payer owes the
 * receiver; paying more than that turns the debt around. Pairs that cancel out
 * exactly are dropped, and once there are payments, so are debts that go round
 * in a circle. Order follows the first time each pair appears.
 */
export function pairwiseDebts(expenses: readonly Expense[], payments: readonly Payment[] = []): Debt[] {
  // Keyed "from\0to"; ids never contain \0.
  const owed = new Map<string, Debt>();
  const keyOf = (from: MemberId, to: MemberId) => `${from}\0${to}`;
  const addDebt = (from: MemberId, to: MemberId, amountPaise: Paise) => {
    const key = keyOf(from, to);
    const debt = owed.get(key) ?? { from, to, amountPaise: 0 };
    debt.amountPaise += amountPaise;
    owed.set(key, debt);
  };

  for (const expense of expenses) {
    assertConsistent(expense);
    for (const [id, share] of Object.entries(expense.shares)) {
      if (id === expense.payerId || share <= 0) continue;
      addDebt(id, expense.payerId, share);
    }
  }
  for (const payment of payments) {
    assertValidPayment(payment);
    // Netted below against what the payer owes the receiver.
    addDebt(payment.to, payment.from, payment.amountPaise);
  }

  const netted: Debt[] = [];
  for (const debt of owed.values()) {
    const opposite = owed.get(keyOf(debt.to, debt.from))?.amountPaise ?? 0;
    const difference = debt.amountPaise - opposite;
    if (difference > 0) netted.push({ ...debt, amountPaise: difference });
  }
  return payments.length > 0 ? withoutCircles(netted) : netted;
}

/**
 * Cancel debts that go round in a circle (A owes B, B owes C, C owes A), by
 * taking the smallest of them off each. Nets don't change, no debt grows, and
 * none appears between two new people. Without this, paying what simplifyDebts
 * proposes could settle everyone and still leave raw debts on the screen;
 * with it, no debts are left once every net is zero.
 */
function withoutCircles(debts: Debt[]): Debt[] {
  let left = debts;
  for (let circle = findCircle(left); circle; circle = findCircle(left)) {
    const inCircle = new Set(circle);
    const smallest = Math.min(...circle.map((d) => d.amountPaise));
    left = left
      .map((d) => (inCircle.has(d) ? { ...d, amountPaise: d.amountPaise - smallest } : d))
      .filter((d) => d.amountPaise > 0);
  }
  return left;
}

/** The debts of one circle, or null if there is none. */
function findCircle(debts: readonly Debt[]): Debt[] | null {
  const owedBy = new Map<MemberId, Debt[]>();
  for (const debt of debts) owedBy.set(debt.from, [...(owedBy.get(debt.from) ?? []), debt]);
  const cleared = new Set<MemberId>(); // no circle can be reached from these
  const path: Debt[] = [];

  const follow = (id: MemberId): Debt[] | null => {
    const start = path.findIndex((d) => d.from === id);
    if (start >= 0) return path.slice(start);
    if (cleared.has(id)) return null;
    for (const debt of owedBy.get(id) ?? []) {
      path.push(debt);
      const circle = follow(debt.to);
      if (circle) return circle;
      path.pop();
    }
    cleared.add(id);
    return null;
  };

  for (const id of owedBy.keys()) {
    const circle = follow(id);
    if (circle) return circle;
  }
  return null;
}
