"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, CalendarDays } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { Label } from "@/components/ui/label";
import { addDays, dateLabel } from "@/core/dates";
import { amountProblem, parseAmount, type Paise } from "@/core/money";
import type { BundleMember, BundlePayment } from "@/lib/data/bundle";
import type { NewPayment } from "@/lib/data/payment-mutations";
import { duplicateText, findDuplicate, paymentText, settleHint, type SettleDraft } from "@/lib/settle";

interface SettleProps {
  draft: SettleDraft;
  members: BundleMember[];
  meId: string | null;
  /** The group's payments, to warn about one that looks already recorded. */
  payments: BundlePayment[];
  /** What the first person owes the second right now, as the list shows it. */
  owedPaise: Paise;
  onClose: () => void;
  onSave: (payment: NewPayment, draft: SettleDraft) => void;
}

/** Record that one member paid another, from a row in Balances. */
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
        {/* Remount per draft so a retry starts from what was typed. */}
        <SettleForm key={`${props.draft.id}:${props.draft.attempt ?? 0}`} {...props} />
      </DrawerContent>
    </Drawer>
  );
}

function SettleForm({ draft, members, meId, payments, owedPaise, onClose, onSave }: SettleProps) {
  const [amountText, setAmountText] = useState(draft.amountText);
  const [date, setDate] = useState(draft.date);
  const [duplicate, setDuplicate] = useState<BundlePayment | null>(null);
  // Kept as it was when Save was tapped, while the sheet slides away.
  const [savedHint, setSavedHint] = useState<string | null>(null);

  const problem = amountProblem(amountText);
  let amount: Paise | null = null;
  try {
    amount = parseAmount(amountText);
  } catch {
    // Not a valid amount yet; `problem` says why once there's something to say.
  }
  const hint = savedHint ?? (amount === null ? null : settleHint(amount, owedPaise));

  const byId = new Map(members.map((m) => [m.id, m]));
  const name = (id: string) => byId.get(id)?.displayName ?? "Someone";

  function save({ evenIfDuplicate }: { evenIfDuplicate: boolean }) {
    if (amount === null || savedHint !== null) return; // a second tap before the sheet closes does nothing
    const payment: NewPayment = { id: draft.id, from: draft.from, to: draft.to, amountPaise: amount, date };
    const same = evenIfDuplicate ? null : findDuplicate(payments, payment);
    setDuplicate(same);
    if (same) return;
    setSavedHint(hint);
    onSave(payment, { ...draft, amountText, date, error: undefined });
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
          Cancel
        </Button>
        <DrawerTitle className="truncate text-base font-bold">Settle up</DrawerTitle>
        <Button type="submit" disabled={amount === null || savedHint !== null} className="rounded-full px-5">
          Save
        </Button>
      </div>
      <DrawerDescription className="sr-only">Record a payment between two people in the group.</DrawerDescription>
      {duplicate && (
        <div role="alertdialog" aria-label="Already recorded?" className="mx-4 mb-2 flex flex-wrap items-center gap-2 rounded-2xl bg-card p-3 shadow-sm">
          <p className="w-full text-sm font-semibold">{duplicateText(duplicate, meId, name, draft.today)}</p>
          <span className="flex-1" />
          <Button type="button" variant="ghost" onClick={() => setDuplicate(null)}>
            Go back
          </Button>
          <Button type="button" onClick={() => save({ evenIfDuplicate: true })}>
            Save again
          </Button>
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
      </div>
    </form>
  );
}
