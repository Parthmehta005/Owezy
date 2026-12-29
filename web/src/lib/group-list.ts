/** The group's one list: expenses and payments together. */
import type { BundleExpense, BundlePayment } from "@/lib/data/bundle";

export type ListItem = { kind: "expense"; date: string; expense: BundleExpense } | { kind: "payment"; date: string; payment: BundlePayment };

/** Newest date first, then newest added first, as each is sorted on its own. */
export function groupList(expenses: readonly BundleExpense[], payments: readonly BundlePayment[]): ListItem[] {
  const createdAt = (item: ListItem) => (item.kind === "expense" ? item.expense : item.payment).createdAt;
  return [
    ...expenses.map((expense): ListItem => ({ kind: "expense", date: expense.date, expense })),
    ...payments.map((payment): ListItem => ({ kind: "payment", date: payment.date, payment })),
  ].sort((a, b) => b.date.localeCompare(a.date) || createdAt(b).localeCompare(createdAt(a)));
}
