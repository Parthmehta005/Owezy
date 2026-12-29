"use client";

import { useState, type FormEvent, type MouseEvent } from "react";
import { ArrowRight, CalendarDays, Check, Copy, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Avatar } from "@/components/avatar";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { Label } from "@/components/ui/label";
import { addDays, dateLabel } from "@/core/dates";
import { amountProblem, formatRupees, parseAmount, type Paise } from "@/core/money";
import { upiPayLink } from "@/core/upi";
import type { BundleMember, BundlePayment } from "@/lib/data/bundle";
import { samePayment, type NewPayment } from "@/lib/data/payment-mutations";
import { duplicateText, findDuplicate, paymentText, settleHint, type SettleDraft } from "@/lib/settle";

interface SettleProps {
  draft: SettleDraft;
  members: BundleMember[];
  meId: string | null;
  /** The group's payments, to warn about one that looks already recorded. */
  payments: BundlePayment[];
  /** What the first person owes the second right now, as the list shows it. */
  owedPaise: Paise;
  /** Shown in the UPI app and bank statement as what the payment was for. */
  groupName: string;
  onClose: () => void;
  onSave: (payment: NewPayment, draft: SettleDraft) => void;
  /** Delete the payment being corrected. */
  onDelete: (payment: BundlePayment) => void;
  /** The UPI app is being opened for this payment. */
  onPayStarted: (draft: SettleDraft) => void;
  /** They said the payment in the UPI app didn't go through. */
  onNotPaid: (draftId: string) => void;
}

/** Record that one member paid another, from a row in Balances; or correct or delete such a payment. */
export function SettleSheet({ open, ...props }: SettleProps & { open: boolean }) {
  return (
    <Drawer open={open} onOpenChange={(o) => !o && props.onClose()} repositionInputs={false}>
      <DrawerContent
        className="h-[calc(100dvh-0.75rem-env(safe-area-inset-top))] bg-background data-[vaul-drawer-direction=bottom]:max-h-none"
        // The amount is already filled in, so don't bring the keyboard up.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        {/* Remount per draft (and version) so a retry starts from what was typed. */}
        <SettleForm key={`${props.draft.id}:${props.draft.original?.version ?? 0}:${props.draft.attempt ?? 0}`} {...props} />
      </DrawerContent>
    </Drawer>
  );
}

function SettleForm({ draft, members, meId, payments, owedPaise, groupName, onClose, onSave, onDelete, onPayStarted, onNotPaid }: SettleProps) {
  const [amountText, setAmountText] = useState(draft.amountText);
  const [date, setDate] = useState(draft.date);
  const [duplicate, setDuplicate] = useState<{ payment: BundlePayment; before: "save" | "pay" } | null>(null);
  // They have been sent to their UPI app, and haven't said how it went.
  const [asking, setAsking] = useState(draft.asking ?? false);
  // Kept as it was when Save was tapped, while the sheet slides away.
  const [savedHint, setSavedHint] = useState<string | null>(null);

  const problem = amountProblem(amountText);
  let amount: Paise | null = null;
  try {
    amount = parseAmount(amountText);
  } catch {
    // Not a valid amount yet; `problem` says why once there's something to say.
  }
  const { original } = draft;
  let hint = savedHint;
  if (hint === null && amount !== null) {
    if (!original) hint = settleHint(amount, owedPaise);
    // What is owed already counts this payment, so say what is being changed instead.
    else hint = amount === original.amountPaise ? "" : `It was ${formatRupees(original.amountPaise)}.`;
  }

  const byId = new Map(members.map((m) => [m.id, m]));
  const name = (id: string) => byId.get(id)?.displayName ?? "Someone";

  function save({ evenIfDuplicate }: { evenIfDuplicate: boolean }) {
    if (amount === null || savedHint !== null) return; // a second tap before the sheet closes does nothing
    const payment: NewPayment = { id: draft.id, from: draft.from, to: draft.to, amountPaise: amount, date };
    const unchanged = original && samePayment(original, payment);
    const same = evenIfDuplicate || unchanged ? null : findDuplicate(payments, payment);
    setDuplicate(same && { payment: same, before: "save" });
    if (same) return;
    setSavedHint(hint);
    onSave(payment, { ...draft, amountText, date, error: undefined, asking });
  }

  // Only your own payments: you can't pay from someone else's account.
  const upiId = draft.from === meId && !original ? (byId.get(draft.to)?.upiId ?? null) : null;
  const payLink = upiId && amount !== null ? upiPayLink({ upiId, name: name(draft.to), amountPaise: amount, note: groupName }) : null;

  /** On tapping a link that opens the UPI app (the browser follows it unless it's stopped here). */
  function pay(event: MouseEvent, { evenIfDuplicate }: { evenIfDuplicate: boolean }) {
    if (amount === null) return event.preventDefault();
    const same = evenIfDuplicate ? null : findDuplicate(payments, { ...draft, amountPaise: amount, date });
    if (same) {
      event.preventDefault();
      setDuplicate({ payment: same, before: "pay" });
      return;
    }
    // Now, not later: the phone may freeze or close Owezy as soon as the UPI app opens.
    onPayStarted({ ...draft, amountText, date, error: undefined, asking: true });
    // After the browser has followed the link, as this takes the link off the screen.
    setTimeout(() => {
      setDuplicate(null);
      setAsking(true);
    });
  }

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save({ evenIfDuplicate: false });
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      {/* Actions at the top: the on-screen keyboard covers the bottom half of the screen. */}
      <div className="flex items-center justify-between gap-1 px-2 pb-2">
        <Button type="button" variant="ghost" className="px-2" onClick={onClose}>
          {asking ? "Close" : "Cancel"}
        </Button>
        <DrawerTitle className="truncate text-base font-bold">{original ? "Edit payment" : "Settle up"}</DrawerTitle>
        <Button
          type="submit"
          disabled={amount === null || savedHint !== null}
          // While asking, "Yes" is the way to save. Kept in place so the title stays centred.
          className={cn("rounded-full px-5", asking && "invisible")}
        >
          Save
        </Button>
      </div>
      <DrawerDescription className="sr-only">
        {original ? "Change or delete this payment." : "Record a payment between two people in the group."}
      </DrawerDescription>
      {asking && !duplicate && (
        <div role="group" aria-labelledby="upi-question" className="mx-4 mb-2 rounded-2xl bg-card p-4 shadow-sm">
          <p id="upi-question" className="font-bold">
            Did the payment go through?
          </p>
          <p className="text-sm text-muted-foreground">Check in your UPI app. Owezy can&apos;t see it.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setAsking(false);
                onNotPaid(draft.id);
              }}
            >
              No
            </Button>
            <Button type="submit" disabled={amount === null || savedHint !== null}>
              Yes, record it
            </Button>
          </div>
        </div>
      )}
      {duplicate && (
        <div role="alertdialog" aria-label="Already recorded?" className="mx-4 mb-2 flex flex-wrap items-center gap-2 rounded-2xl bg-card p-3 shadow-sm">
          <p className="w-full text-sm font-semibold">
            {duplicateText(duplicate.payment, meId, name, draft.today, duplicate.before === "pay" ? "Pay again?" : original && "Save anyway?")}
          </p>
          <span className="flex-1" />
          <Button type="button" variant="ghost" onClick={() => setDuplicate(null)}>
            Go back
          </Button>
          {duplicate.before === "save" ? (
            <Button type="button" onClick={() => save({ evenIfDuplicate: true })}>
              {original ? "Save anyway" : "Save again"}
            </Button>
          ) : (
            payLink && (
              <Button asChild>
                <a href={payLink} onClick={(e) => pay(e, { evenIfDuplicate: true })}>
                  Pay again
                </a>
              </Button>
            )
          )}
        </div>
      )}

      <div className="flex-1 space-y-6 overflow-y-auto px-4 pt-2 pb-6">
        {draft.error && (
          <p role="alert" className="rounded-lg border border-negative/30 bg-negative/10 px-3 py-2 text-sm text-negative">
            {draft.error}
          </p>
        )}

        <div className="flex flex-col items-center gap-2 pt-2 text-center">
          <span aria-hidden className="flex items-center gap-3">
            <Avatar id={draft.from} name={name(draft.from)} photoUrl={byId.get(draft.from)?.avatarUrl} size="lg" />
            <ArrowRight className="size-5 text-muted-foreground" />
            <Avatar id={draft.to} name={name(draft.to)} photoUrl={byId.get(draft.to)?.avatarUrl} size="lg" />
          </span>
          <p className="max-w-full text-lg font-bold break-words" data-testid="settle-who">
            {paymentText(draft, meId, name)}
          </p>
        </div>

        <div className="flex flex-col items-center">
          <Label htmlFor="settle-amount" className="text-xs font-semibold text-muted-foreground">
            Amount<span className="sr-only"> in rupees</span>
          </Label>
          <div className="flex items-baseline justify-center gap-1">
            <span aria-hidden className="text-3xl font-bold text-muted-foreground">
              ₹
            </span>
            <input
              id="settle-amount"
              name="amount"
              inputMode="decimal"
              enterKeyHint="done"
              autoComplete="off"
              placeholder="0"
              value={amountText}
              // Select it all, so typing a part payment replaces the full amount.
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                setAmountText(e.target.value);
                setDuplicate(null);
              }}
              aria-invalid={problem ? true : undefined}
              aria-describedby="settle-hint"
              style={{ width: `calc(${Math.max(1, amountText.length)}ch + 0.1em)` }}
              className="h-16 max-w-[80vw] bg-transparent text-left text-5xl font-extrabold tracking-tight tabular-nums outline-none placeholder:text-muted-foreground/40"
            />
          </div>
          <p id="settle-hint" data-testid="settle-hint" className="min-h-5 text-center text-sm">
            {problem ? <span className="text-destructive">{problem}</span> : <span className="text-muted-foreground">{hint}</span>}
          </p>
        </div>

        <div className="flex justify-center">
          <label className="relative flex min-h-11 items-center gap-2 rounded-full border bg-card px-3 text-sm font-semibold focus-within:ring-3 focus-within:ring-ring/50">
            <CalendarDays aria-hidden className="size-4 text-primary" />
            <span>{dateLabel(date, draft.today)}</span>
            {/* The phone's own date picker, laid over the chip. */}
            <input
              type="date"
              aria-label="Date"
              value={date}
              min="2000-01-01"
              max={addDays(draft.today, 365)}
              onChange={(e) => {
                if (e.target.value) setDate(e.target.value);
                setDuplicate(null);
              }}
              // -inset-px: cover the chip's border too, so the target is the full 44px.
              className="absolute -inset-px cursor-pointer opacity-0"
            />
          </label>
        </div>

        {/* No confirm step: deleting shows an Undo instead. */}
        {original && (
          <Button type="button" variant="ghost" className="w-full text-destructive" onClick={() => onDelete(original)}>
            Delete payment
          </Button>
        )}

        {upiId && !asking && (
          <section aria-label="Pay with UPI" className="space-y-2 pt-2">
            {payLink && amount !== null ? (
              <Button asChild size="lg" className="w-full">
                <a href={payLink} onClick={(e) => pay(e, { evenIfDuplicate: false })}>
                  <Smartphone aria-hidden />
                  Pay {formatRupees(amount)} with UPI
                </a>
              </Button>
            ) : (
              <Button type="button" size="lg" className="w-full" disabled>
                <Smartphone aria-hidden />
                Pay with UPI
              </Button>
            )}
            <CopyUpiId upiId={upiId} />
            <p className="text-center text-sm text-muted-foreground">Already paid? Just tap Save.</p>
          </section>
        )}
      </div>
    </form>
  );
}

/** For paying by hand: some UPI apps refuse payments that start from a link. */
function CopyUpiId({ upiId }: { upiId: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(upiId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy it. Press and hold the UPI ID to copy it yourself.");
    }
  }
  return (
    <div className="flex items-center gap-2 rounded-2xl bg-card py-1 pr-1 pl-4">
      <span className="min-w-0 flex-1 truncate text-sm select-all" data-testid="payee-upi-id">
        {upiId}
      </span>
      <Button type="button" variant="ghost" aria-label="Copy UPI ID" onClick={copy}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}
