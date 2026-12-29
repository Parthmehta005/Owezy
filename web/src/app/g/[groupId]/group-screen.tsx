"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pencil, Plus, ReceiptText, Settings, Smartphone } from "lucide-react";
import { indiaDate } from "@/core/dates";
import { formatRupees } from "@/core/money";
import { AvatarColors } from "@/components/avatar";
import { BalanceSummary } from "@/components/balance-summary";
import { BalancesView } from "@/components/balances-view";
import { ExpenseList } from "@/components/expense-list";
import { ExpenseSheet, draftFromExpense, newDraft, type ExpenseDraft } from "@/components/expense-sheet";
import { GroupSwitcher } from "@/components/group-switcher";
import { MembersButton } from "@/components/members-button";
import { PullToRefresh } from "@/components/pull-to-refresh";
import { SettleSheet } from "@/components/settle-sheet";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { groupKeys, type BundlePayment, type GroupBundle } from "@/lib/data/bundle";
import {
  isConflict,
  isGone,
  sameExpense,
  saveErrorMessage,
  useCreateExpense,
  useDeleteExpense,
  useRestoreExpense,
  useUpdateExpense,
  type NewExpense,
} from "@/lib/data/expense-mutations";
import {
  samePayment,
  savingPayments,
  useCreatePayment,
  useDeletePayment,
  useRestorePayment,
  useUpdatePayment,
  type NewPayment,
} from "@/lib/data/payment-mutations";
import { debtLines, groupBalances, mySummary, rawDebts, simplifiedDebts, type DebtLine } from "@/lib/balances-view";
import type { GroupSummary } from "@/lib/data/groups";
import { useGroupBundle } from "@/lib/data/use-group-bundle";
import { draftToResume, removeDraft, saveDraft, useDrafts } from "@/lib/expense-drafts";
import { editPaymentDraft, paymentText, settleDraft, type SettleDraft } from "@/lib/settle";
import { paymentToAskAbout, removeWaiting, saveWaiting, useWaitingPayments } from "@/lib/upi-waiting";

/** The message for a save that failed, one per expense or payment. */
const failedToast = (id: string) => `failed:${id}`;

export function GroupScreen({
  groupId,
  userId,
  initial,
  initialAt,
  groups,
}: {
  groupId: string;
  userId: string;
  initial: GroupBundle;
  initialAt: number;
  groups: GroupSummary[];
}) {
  const { data: bundle, isRefetchError, isFetching, refetch } = useGroupBundle(groupId, userId, initial, initialAt);
  const createExpense = useCreateExpense(groupId);
  const updateExpense = useUpdateExpense(groupId);
  const deleteExpense = useDeleteExpense(groupId);
  const restoreExpense = useRestoreExpense(groupId);
  const createPayment = useCreatePayment(groupId);
  const updatePayment = useUpdatePayment(groupId);
  const deletePayment = useDeletePayment(groupId);
  const restorePayment = useRestorePayment(groupId);
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const [today] = useState(() => indiaDate(new Date()));
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draft, setDraft] = useState<ExpenseDraft | null>(null);
  const [resumed, setResumed] = useState(false);
  // Minimised expenses, kept on the phone until saved or discarded.
  const drafts = useDrafts(groupId);
  // Payments started in a UPI app, until they say how it went.
  const waitingPayments = useWaitingPayments(groupId);
  const keyboardPrimer = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState("expenses");
  const [simplify, setSimplify] = useState(false);
  const [settleOpen, setSettleOpen] = useState(false);
  const [settling, setSettling] = useState<SettleDraft | null>(null);
  // Whether a sheet is open at the moment a slow save fails.
  const sheetInUse = useRef(false);
  useEffect(() => {
    sheetInUse.current = sheetOpen || settleOpen;
  }, [sheetOpen, settleOpen]);
  const view = useMemo(() => {
    if (!bundle) return null;
    const balances = groupBalances(bundle);
    return {
      summary: mySummary(bundle, balances),
      raw: debtLines(bundle, rawDebts(bundle)),
      // Your own standing with each person, for the balance box.
      mine: debtLines(bundle, rawDebts(bundle)).filter((l) => l.tone !== "neutral"),
      simplified: debtLines(bundle, simplifiedDebts(bundle, balances)),
    };
  }, [bundle]);

  // Once a payment is on the server there is nothing left to ask, even if the
  // app was closed before it heard back.
  useEffect(() => {
    for (const p of bundle?.payments ?? []) if (!p.pending && p.id in waitingPayments) removeWaiting(groupId, p.id);
  }, [bundle, groupId, waitingPayments]);

  const nextAttempt = (d: ExpenseDraft | null) => (d?.attempt ?? 0) + 1;

  /** What the phone has now: right after a failed save, this includes the refetch that follows it. */
  const latestBundle = () => queryClient.getQueryData<GroupBundle | null>(groupKeys.bundle(groupId));

  /**
   * A save failed: bring its sheet back to try again. If they have opened
   * another sheet since, don't replace it; say so and offer to open this one.
   */
  function bringBack(id: string, message: string, open: () => void) {
    if (!sheetInUse.current) return open();
    toast.error(message, { id: failedToast(id), duration: Infinity, action: { label: "Open", onClick: open } });
  }

  function openSheet(d: ExpenseDraft, wasMinimised: boolean) {
    setNotice(null);
    toast.dismiss(failedToast(d.id)); // it's being dealt with
    setDraft(d);
    setResumed(wasMinimised);
    setSettleOpen(false);
    setSheetOpen(true);
  }

  /** Keep the draft on the phone while it has changes (or was already kept). */
  function keepDraft(d: ExpenseDraft, changed: boolean) {
    if (changed || resumed) saveDraft(groupId, d);
    else removeDraft(groupId, d.id);
  }

  function discard(draftId: string) {
    removeDraft(groupId, draftId);
    setSheetOpen(false);
  }

  /** Bring the sheet back with what was typed and why it failed; Save retries. */
  function reopenWithError(typed: ExpenseDraft, error: unknown) {
    const reason = saveErrorMessage(error);
    const failed = { ...typed, attempt: nextAttempt(typed) };
    saveDraft(groupId, failed); // still unsaved: keep it
    bringBack(typed.id, `Not saved: "${typed.description.trim()}". ${reason}`, () =>
      openSheet({ ...failed, error: `Not saved: ${reason} Your details are below; tap Save to try again.` }, true),
    );
  }

  function save(expense: NewExpense, typed: ExpenseDraft) {
    setSheetOpen(false);
    setNotice(null);
    removeDraft(groupId, typed.id);
    if (typed.mode === "add") {
      createExpense.mutateAsync({ ...expense, retry: Boolean(typed.attempt) }).catch((error) => {
        // The refetch after a failure may show that it was saved after all, and only the answer got lost.
        const stored = latestBundle()?.expenses.find((e) => e.id === expense.id);
        if (!stored || !sameExpense(stored, expense)) reopenWithError(typed, error);
      });
      return;
    }
    updateExpense.mutateAsync({ ...expense, expectedVersion: typed.version ?? 1 }).catch(async (error) => {
      if (!isConflict(error) && !isGone(error)) return reopenWithError(typed, error);
      // Someone else changed or deleted it first: load the latest and show that.
      await queryClient.refetchQueries({ queryKey: groupKeys.bundle(groupId) });
      const latest = latestBundle()?.expenses.find((e) => e.id === expense.id);
      const name = typed.description.trim() || "That expense";
      if (!latest) {
        setNotice(`"${name}" was deleted by someone else, so your changes weren't saved.`);
        return;
      }
      bringBack(typed.id, `Not saved: someone else changed "${name}" first.`, () =>
        openSheet(
          draftFromExpense(latest, {
            error: "Someone else changed this expense while you were editing. These are the latest details; make your change again.",
            attempt: nextAttempt(typed),
          }),
          false,
        ),
      );
    });
  }

  function remove(expenseId: string) {
    const expense = bundle?.expenses.find((e) => e.id === expenseId);
    if (!expense) return;
    setSheetOpen(false);
    setNotice(null);
    removeDraft(groupId, expenseId);
    const name = expense.description;
    const deleting = deleteExpense.mutateAsync(expense);
    deleting.catch((error) => toast.error(`Couldn't delete "${name}". ${saveErrorMessage(error)}`));
    toast(`Deleted "${name}"`, {
      duration: 6000,
      action: {
        label: "Undo",
        onClick: async () => {
          // Wait for the delete to land first, or a slow delete could
          // arrive after the restore and remove it again.
          try {
            await deleting;
          } catch {
            return; // the delete failed, so it's still there
          }
          restoreExpense.mutate(expense, {
            onError: (error) => toast.error(`Couldn't bring back "${name}". ${saveErrorMessage(error)}`),
          });
        },
      },
    });
  }

  function openSettle(d: SettleDraft) {
    setNotice(null);
    toast.dismiss(failedToast(d.id)); // it's being dealt with
    setSettling(d);
    setSheetOpen(false);
    setSettleOpen(true);
  }

  function startSettling(line: DebtLine) {
    // A day may have passed since the screen opened, so ask for today again.
    const now = indiaDate(new Date());
    // They may have paid this in a UPI app already: ask, rather than offer to pay it a second time.
    const unanswered = bundle && line.from === bundle.meId ? paymentToAskAbout(waitingPayments, bundle, line.to) : null;
    openSettleFresh(unanswered ? { ...unanswered, today: now } : settleDraft(line, now));
  }

  function openSettleFresh(d: SettleDraft) {
    openSettle(d);
    // Someone may have recorded this already: get their payment in time to warn.
    if (savingPayments(queryClient, groupId) === 0) void refetch();
  }

  /** "Rahul paid you ₹700" */
  function describePayment(payment: NewPayment) {
    const name = (id: string) => bundle?.members.find((m) => m.id === id)?.displayName ?? "Someone";
    return `${paymentText(payment, bundle?.meId ?? null, name)} ${formatRupees(payment.amountPaise)}`;
  }

  /** What the phone has for a payment now (see latestBundle). */
  const latestPayment = (id: string) => latestBundle()?.payments?.find((p) => p.id === id);

  function correctPayment(payment: NewPayment, typed: SettleDraft, original: BundlePayment) {
    setSettleOpen(false);
    if (samePayment(original, payment)) return; // nothing to save
    toast.dismiss(payment.id); // an Undo for how it was
    updatePayment.mutateAsync({ ...payment, expectedVersion: original.version }).catch(async (error) => {
      const changedSince = isConflict(error) || isGone(error);
      if (changedSince) await queryClient.refetchQueries({ queryKey: groupKeys.bundle(groupId) });
      const latest = latestPayment(payment.id);
      // It was saved after all, and only the answer got lost.
      if (latest && latest.version !== original.version && samePayment(latest, payment)) return;
      const what = describePayment(original);
      const attempt = (typed.attempt ?? 0) + 1;
      if (!changedSince) {
        const reason = saveErrorMessage(error);
        bringBack(payment.id, `Not saved: your change to "${what}". ${reason}`, () =>
          openSettle({ ...typed, attempt, error: `Not saved: ${reason} Your change is below; tap Save to try again.` }),
        );
      } else if (!latest) {
        setNotice(`"${what}" was deleted by someone else, so your change wasn't saved.`);
      } else {
        bringBack(payment.id, `Not saved: "${what}" has changed since you opened it.`, () =>
          openSettle({
            ...editPaymentDraft(latest, typed.today),
            attempt,
            error: "This payment has changed since you opened it. These are the latest details; make your change again.",
          }),
        );
      }
    });
  }

  function removePayment(payment: BundlePayment) {
    setSettleOpen(false);
    setNotice(null);
    const what = describePayment(payment);
    const deleting = deletePayment.mutateAsync(payment.id);
    deleting.catch((error) => {
      if (latestPayment(payment.id)) toast.error(`Couldn't delete "${what}". ${saveErrorMessage(error)}`, { id: payment.id, action: null });
    });
    toast(`Deleted "${what}"`, {
      id: payment.id, // replaces the one from recording it, if that is still showing
      duration: 6000,
      action: {
        label: "Undo",
        onClick: async () => {
          // Wait for the delete to land first, or it could arrive after the undo.
          try {
            await deleting;
          } catch {
            if (latestPayment(payment.id)) return; // it was never deleted
          }
          restorePayment.mutateAsync(payment).catch((error) => toast.error(`Couldn't bring back "${what}". ${saveErrorMessage(error)}`));
        },
      },
    });
  }

  function recordPayment(payment: NewPayment, typed: SettleDraft) {
    setSettleOpen(false);
    // Paid in a UPI app: remember it, as last typed, until it is safely recorded.
    if (typed.asking) saveWaiting(groupId, typed);
    const what = describePayment(payment);
    const saving = createPayment.mutateAsync(payment);
    saving.then(
      () => removeWaiting(groupId, payment.id),
      () => {}, // handled below
    );
    toast(what, {
      id: payment.id,
      duration: 6000,
      action: {
        label: "Undo",
        onClick: async () => {
          // Wait for the save to land first, or it could arrive after the undo.
          try {
            await saving;
          } catch {
            return; // it was never saved
          }
          deletePayment.mutateAsync(payment.id).catch((error) => toast.error(`Couldn't undo "${what}". ${saveErrorMessage(error)}`));
        },
      },
    });
    saving.catch((error) => {
      // The refetch after a failure may show that it was saved after all, and only the answer got lost.
      if (latestBundle()?.payments?.some((p) => p.id === payment.id && samePayment(p, payment))) {
        removeWaiting(groupId, payment.id);
        return;
      }
      toast.dismiss(payment.id);
      const reason = saveErrorMessage(error);
      bringBack(payment.id, `Not saved: "${what}". ${reason}`, () =>
        openSettle({
          ...typed,
          error: `Not saved: ${reason} Your details are below; tap ${typed.asking ? '"Yes, record it"' : "Save"} to try again.`,
          attempt: (typed.attempt ?? 0) + 1,
        }),
      );
    });
  }

  const resumable = draftToResume(drafts);
  const toAskAbout = bundle && paymentToAskAbout(waitingPayments, bundle);

  // A refresh found the group gone for this user (e.g. they left on another device).
  if (!bundle) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-xl font-semibold">You&apos;re no longer in this group</h1>
        <Button asChild variant="outline">
          <Link href="/">Go to my groups</Link>
        </Button>
      </main>
    );
  }

  return (
    <AvatarColors memberIds={bundle.members.map((m) => m.id)}>
      <PullToRefresh onRefresh={() => refetch()} />
      <header className="sticky top-0 z-10 flex items-center gap-1 bg-background/95 px-4 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2 backdrop-blur">
        <GroupSwitcher current={bundle.group} groups={groups} />
        <span className="flex-1" />
        <MembersButton members={bundle.members} />
        <Link
          href={`/g/${bundle.group.id}/settings`}
          className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <Settings aria-hidden className="size-5" />
          <span className="sr-only">Group settings</span>
        </Link>
      </header>
      <main className="flex flex-1 flex-col gap-5 px-4 pt-3 pb-28">
        {notice && (
          <p role="alert" className="rounded-lg border border-negative/30 bg-negative/10 px-3 py-2 text-sm text-negative">
            {notice}
          </p>
        )}
        {/* A background refresh failed (after retries): keep showing what we have. */}
        {isRefetchError && (
          <div role="status" className="flex items-center justify-between gap-3 rounded-lg border px-3 py-1 text-sm">
            <span className="text-muted-foreground">Couldn&apos;t refresh. Showing what was loaded before.</span>
            <Button variant="outline" size="sm" disabled={isFetching} onClick={() => refetch()}>
              {isFetching ? "Refreshing…" : "Retry"}
            </Button>
          </div>
        )}
        {view?.summary && (
          <BalanceSummary summary={view.summary} people={view.mine} members={bundle.members} onShowAll={() => setTab("balances")} />
        )}
        <Tabs value={tab} onValueChange={setTab} className="flex-1 gap-4">
          <TabsList className="w-full">
            <TabsTrigger value="expenses">Expenses</TabsTrigger>
            <TabsTrigger value="balances">Balances</TabsTrigger>
          </TabsList>
          <TabsContent value="expenses" className="flex flex-col text-base">
            {bundle.expenses.length === 0 && !bundle.payments?.length ? (
              <section aria-labelledby="expenses-heading" className="flex flex-1 flex-col items-center justify-center gap-2 py-12 text-center">
                <span aria-hidden className="mb-2 flex size-14 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
                  <ReceiptText className="size-7" />
                </span>
                <h2 id="expenses-heading" className="text-lg font-bold">
                  No expenses yet
                </h2>
                <p className="max-w-xs text-sm text-muted-foreground">Tap Add expense to log the first one. Everyone in the group will see it.</p>
              </section>
            ) : (
              <ExpenseList
                expenses={bundle.expenses}
                payments={bundle.payments ?? []}
                members={bundle.members}
                meId={bundle.meId}
                onSelect={(e) => openSheet(drafts[e.id] ?? draftFromExpense(e), e.id in drafts)}
                onSelectPayment={(p) => openSettle(editPaymentDraft(p, indiaDate(new Date())))}
              />
            )}
          </TabsContent>
          <TabsContent value="balances" className="text-base">
            <BalancesView
              raw={view?.raw ?? []}
              simplified={view?.simplified ?? []}
              simplify={simplify}
              onSimplifyChange={setSimplify}
              members={bundle.members}
              onSettle={bundle.payments ? startSettling : undefined}
            />
          </TabsContent>
        </Tabs>
      </main>

      {/* iPhone opens the keyboard only if focus happens during the tap itself.
          The + button focuses this field synchronously; the sheet then moves
          focus to the amount and the number pad stays up. */}
      <input ref={keyboardPrimer} aria-hidden tabIndex={-1} inputMode="decimal" className="fixed top-0 left-0 size-px opacity-0" />
      <Button
        size="lg"
        className="fixed right-[max(1rem,calc((100vw-480px)/2+1rem))] bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-20 h-14 gap-2 rounded-full pr-6 pl-5 text-base font-bold shadow-lg shadow-primary/30"
        onClick={() => {
          keyboardPrimer.current?.focus();
          const minimised = Object.values(drafts).find((d) => d.mode === "add");
          openSheet(minimised ?? newDraft(bundle.meId ?? bundle.members[0].id, today), Boolean(minimised));
        }}
      >
        <Plus aria-hidden className="size-5" strokeWidth={2.6} />
        Add expense
      </Button>

      {/* What is unfinished waits here, above the + button. */}
      <div className="fixed right-[max(1rem,calc((100vw-480px)/2+1rem))] bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-[max(1rem,calc((100vw-480px)/2+1rem))] z-20 flex flex-col gap-2">
        {/* A payment made in a UPI app, until they say how it went. */}
        {!sheetOpen && !settleOpen && toAskAbout && (
          <button
            type="button"
            data-testid="ask-paid"
            onClick={() => openSettleFresh({ ...toAskAbout, today: indiaDate(new Date()) })}
            className="flex min-h-12 items-center gap-3 rounded-2xl border bg-card px-4 text-left shadow-lg"
          >
            <Smartphone aria-hidden className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate text-sm font-bold">
              Did you pay {bundle.members.find((m) => m.id === toAskAbout.to)?.displayName} ₹{toAskAbout.amountText.trim()}?
            </span>
          </button>
        )}
        {/* A minimised expense, until it's saved or discarded. */}
        {!sheetOpen && resumable && (
          <button
            type="button"
            data-testid="resume-draft"
            onClick={() => {
              keyboardPrimer.current?.focus();
              openSheet(resumable, true);
            }}
            className="flex min-h-12 items-center gap-3 rounded-2xl border bg-card px-4 text-left shadow-lg"
          >
            <Pencil aria-hidden className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate text-sm">
              <span className="font-bold">{resumable.mode === "edit" ? "Continue editing" : "Continue expense"}</span>
              {resumable.amountText.trim() && <span className="text-muted-foreground"> · ₹{resumable.amountText.trim()}</span>}
              {resumable.description.trim() && <span className="text-muted-foreground"> · {resumable.description.trim()}</span>}
            </span>
          </button>
        )}
      </div>

      {draft && (
        <ExpenseSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          draft={draft}
          members={bundle.members}
          meId={bundle.meId}
          today={today}
          resumed={resumed}
          onSave={save}
          onDelete={remove}
          onDraftChange={keepDraft}
          onDiscard={discard}
        />
      )}
      {settling && (
        <SettleSheet
          open={settleOpen}
          onClose={() => setSettleOpen(false)}
          draft={settling}
          members={bundle.members}
          meId={bundle.meId}
          payments={bundle.payments ?? []}
          owedPaise={
            (simplify ? view?.simplified : view?.raw)?.find((l) => l.from === settling.from && l.to === settling.to)?.amountPaise ?? 0
          }
          groupName={bundle.group.name}
          onSave={(payment, typed) => (typed.original ? correctPayment(payment, typed, typed.original) : recordPayment(payment, typed))}
          onDelete={removePayment}
          onPayStarted={(d) => saveWaiting(groupId, d)}
          onNotPaid={(id) => removeWaiting(groupId, id)}
        />
      )}
    </AvatarColors>
  );
}
