/** The words and checks behind the Settle up sheet. Pure, so they can be tested without a screen. */
import { dateLabel } from "@/core/dates";
import { formatRupees, toAmountInput, type Paise } from "@/core/money";
import type { Debt, MemberId, Payment } from "@/core/types";
import type { BundlePayment } from "@/lib/data/bundle";

/** What the sheet starts from: a debt to settle, a payment to correct, or either again after a failed save. */
export interface SettleDraft {
  /** Generated here and kept across retries, so the server can't record it twice. */
  id: string;
  from: MemberId;
  to: MemberId;
  amountText: string;
  /** "YYYY-MM-DD" */
  date: string;
  /** Today when the sheet opened. */
  today: string;
  /** Why the last save failed, if it did. */
  error?: string;
  /** Failed attempts so far; each one remounts the form so Save works again. */
  attempt?: number;
  /** Opened in a UPI app; the person still has to say whether it went through. */
  asking?: boolean;
  /** The payment as it was, when correcting one that is already recorded. */
  original?: BundlePayment;
}

/** A sheet filled in to settle a debt in full, today. */
export function settleDraft(debt: Debt, today: string): SettleDraft {
  return { id: crypto.randomUUID(), from: debt.from, to: debt.to, amountText: toAmountInput(debt.amountPaise), date: today, today };
}

/** A sheet filled in with a recorded payment, to correct or delete it. */
export function editPaymentDraft(payment: BundlePayment, today: string): SettleDraft {
  const { id, from, to, date, amountPaise } = payment;
  return { id, from, to, amountText: toAmountInput(amountPaise), date, today, original: payment };
}

/** "You paid Neha", "Rahul paid you", "Bilal paid Neha". */
export function paymentText(payment: Pick<Payment, "from" | "to">, meId: MemberId | null, name: (id: MemberId) => string): string {
  const from = payment.from === meId ? "You" : name(payment.from);
  const to = payment.to === meId ? "you" : name(payment.to);
  return `${from} paid ${to}`;
}

/** What saving this amount leaves, given what is owed right now. */
export function settleHint(amountPaise: Paise, owedPaise: Paise): string {
  if (owedPaise === 0) return "This isn't owed any more. Someone may have just recorded it.";
  const left = owedPaise - amountPaise;
  if (left > 0) return `${formatRupees(left)} will still be owed.`;
  if (left < 0) return `That's ${formatRupees(-left)} more than is owed. The extra will show as owed back.`;
  return "This settles it in full.";
}

/**
 * A payment already recorded that looks like this one: the same person paying
 * the same person the same amount on the same day (owner's decision,
 * 2026-12-26: warn, but let them save, since both can be real).
 */
export function findDuplicate(
  payments: readonly BundlePayment[],
  payment: Payment & { id: string; date: string },
): BundlePayment | null {
  return (
    payments.find(
      (p) =>
        p.id !== payment.id &&
        p.from === payment.from &&
        p.to === payment.to &&
        p.amountPaise === payment.amountPaise &&
        p.date === payment.date,
    ) ?? null
  );
}

/** "Asha already recorded this ₹700 payment for today. Save it again?" (or "Pay again?", before opening a UPI app). */
export function duplicateText(
  duplicate: BundlePayment,
  meId: MemberId | null,
  name: (id: MemberId) => string,
  today: string,
  question = "Save it again?",
): string {
  const day = dateLabel(duplicate.date, today).replace(/^(Today|Yesterday)$/, (d) => d.toLowerCase());
  const payment = `this ${formatRupees(duplicate.amountPaise)} payment`;
  const { recordedBy } = duplicate;
  // Someone who has left the group since can't be named.
  if (recordedBy === null) return `T${payment.slice(1)} is already recorded for ${day}. ${question}`;
  return `${recordedBy === meId ? "You" : name(recordedBy)} already recorded ${payment} for ${day}. ${question}`;
}
