/**
 * Payments started in a UPI app that the person hasn't told us the result of.
 * Kept on the phone, because it may close Owezy while the UPI app is open,
 * and money that was paid must not go unrecorded.
 */
import type { GroupBundle } from "@/lib/data/bundle";
import { createPhoneStore, phoneStorage } from "@/lib/phone-store";
import type { SettleDraft } from "@/lib/settle";

export interface WaitingPayment extends SettleDraft {
  /** When the UPI app was opened (ms). */
  startedAt: number;
}

const waiting = createPhoneStore<WaitingPayment>("upi-waiting");

export const useWaitingPayments = waiting.useItems;
export const removeWaiting = waiting.remove;

export function saveWaiting(groupId: string, draft: SettleDraft, now = Date.now(), store: Storage | null = phoneStorage()) {
  return waiting.put(groupId, draft.id, { ...draft, error: undefined, startedAt: now }, store);
}

/** The payment to ask about: the latest of the signed-in member's own (to one person, if given) that isn't recorded yet. */
export function paymentToAskAbout(items: Record<string, WaitingPayment>, bundle: GroupBundle, to?: string): WaitingPayment | null {
  const [latest] = Object.values(items)
    .filter(
      (w) =>
        w.from === bundle.meId && // someone else may have signed in on this phone since
        (to === undefined || w.to === to) &&
        bundle.members.some((m) => m.id === w.to) &&
        !bundle.payments?.some((p) => p.id === w.id),
    )
    .sort((a, b) => b.startedAt - a.startedAt);
  return latest ?? null;
}
