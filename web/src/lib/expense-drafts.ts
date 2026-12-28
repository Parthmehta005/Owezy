/**
 * Half-filled expenses kept on the phone until they're saved or discarded
 * (the owner's "minimise and come back" feature). One slot per expense id
 * within a group: at most one new expense, plus any edits in progress.
 */
import type { ExpenseDraft } from "@/components/expense-sheet";
import { createPhoneStore, phoneStorage } from "./phone-store";

export interface StoredDraft extends ExpenseDraft {
  /** When it was last changed (ms), to show the most recent first. */
  savedAt: number;
}

const drafts = createPhoneStore<StoredDraft>("drafts");

export const loadDrafts = drafts.load;
/** A group's kept drafts, live. */
export const useDrafts = drafts.useItems;
/** Forget a draft (saved, discarded or deleted); returns the new set. */
export const removeDraft = drafts.remove;

/** Keep (or update) a draft; returns the new set. */
export function saveDraft(groupId: string, draft: ExpenseDraft, now = Date.now(), store: Storage | null = phoneStorage()) {
  // A failed save's message isn't part of the draft.
  return drafts.put(groupId, draft.id, { ...draft, error: undefined, savedAt: now }, store);
}

/** The draft the "Continue expense" bar offers: the new expense if there is one, else the latest edit. */
export function draftToResume(drafts: Record<string, StoredDraft>): StoredDraft | null {
  const all = Object.values(drafts).sort((a, b) => b.savedAt - a.savedAt);
  return all.find((d) => d.mode === "add") ?? all[0] ?? null;
}

/** Whether a new expense has anything worth keeping (or asking before throwing away). */
export function hasContent(draft: ExpenseDraft, start: ExpenseDraft): boolean {
  const pick = (d: ExpenseDraft) =>
    JSON.stringify([d.amountText.trim(), d.description.trim(), d.payerId, d.date, d.splitMode, d.includedIds ?? null, d.unequalTexts ?? {}]);
  return pick(draft) !== pick(start);
}
