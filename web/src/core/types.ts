import type { Paise } from "./money";

/** A group member's id (a database uuid in the app; any string in tests). */
export type MemberId = string;

/** Each member's share of one expense, in paise. Sums exactly to the expense total. */
export type Shares = Record<MemberId, Paise>;

/** The part of an expense the balance logic needs. */
export interface Expense {
  payerId: MemberId;
  totalPaise: Paise;
  shares: Shares;
}

/** Money `from` has already given back to `to`. (A settlement from simplifyDebts becomes one once it's paid.) */
export interface Payment {
  from: MemberId;
  to: MemberId;
  amountPaise: Paise;
}

/**
 * One member's totals. `paid` and `share` count expenses only. `net` is
 * `paid - share`, plus payments they made, minus payments they received:
 * positive gets money back, negative owes.
 */
export interface Balance {
  paid: Paise;
  share: Paise;
  net: Paise;
}

export type Balances = Record<MemberId, Balance>;

/** "`from` pays `to` `amountPaise`": a raw debt or a proposed settlement. */
export interface Debt {
  from: MemberId;
  to: MemberId;
  amountPaise: Paise;
}
