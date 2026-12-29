"use client";

import { useState } from "react";
import { HandCoins } from "lucide-react";
import { dateLabel, groupByDate, indiaDate } from "@/core/dates";
import { expenseEffect, type Effect } from "@/core/effect";
import { formatRupees } from "@/core/money";
import { Avatar } from "@/components/avatar";
import type { BundleExpense, BundleMember, BundlePayment } from "@/lib/data/bundle";
import { groupList } from "@/lib/group-list";
import { paymentText } from "@/lib/settle";

/** Today in India, fixed for the life of the screen (re-read on the next visit). */
function useIndiaToday() {
  const [today] = useState(() => indiaDate(new Date()));
  return today;
}

export function ExpenseList({
  expenses,
  payments,
  members,
  meId,
  onSelect,
  onSelectPayment,
}: {
  expenses: BundleExpense[];
  payments: BundlePayment[];
  members: BundleMember[];
  meId: string | null;
  onSelect: (expense: BundleExpense) => void;
  onSelectPayment: (payment: BundlePayment) => void;
}) {
  const today = useIndiaToday();
  const byId = new Map(members.map((m) => [m.id, m]));
  const days = groupByDate(groupList(expenses, payments), (item) => item.date);

  return (
    <section aria-labelledby="expenses-heading" className="space-y-5">
      <h2 id="expenses-heading" className="sr-only">
        Expenses
      </h2>
      {days.map((day) => (
        <div key={day.date}>
          <h3 className="px-1 pb-2 text-xs font-bold tracking-wider text-muted-foreground uppercase">
            {dateLabel(day.date, today)}
          </h3>
          <ul className="divide-y rounded-2xl bg-card px-3">
            {day.items.map((item) => {
              if (item.kind === "payment") {
                const p = item.payment;
                const text = paymentText(p, meId, (id) => byId.get(id)?.displayName ?? "Someone");
                return <PaymentRow key={p.id} payment={p} text={text} onSelect={() => onSelectPayment(p)} />;
              }
              const e = item.expense;
              return (
                <ExpenseRow
                  key={e.id}
                  expense={e}
                  payer={byId.get(e.payerId)}
                  payerName={e.payerId === meId ? "You" : (byId.get(e.payerId)?.displayName ?? "Someone")}
                  meId={meId}
                  onSelect={() => onSelect(e)}
                />
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

function ExpenseRow({
  expense,
  payer,
  payerName,
  meId,
  onSelect,
}: {
  expense: BundleExpense;
  payer: BundleMember | undefined;
  payerName: string;
  meId: string | null;
  onSelect: () => void;
}) {
  const effect: Effect = meId ? expenseEffect(expense, meId) : { kind: "not_involved" };
  return (
    <li
      data-testid="expense-row"
      data-pending={expense.pending || undefined}
      className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300"
    >
      {/* Tap to edit. Not while it's still saving. */}
      <button
        type="button"
        onClick={onSelect}
        disabled={expense.pending}
        className="flex min-h-16 w-full items-center gap-3 py-3 text-left disabled:cursor-default"
      >
      <Avatar id={expense.payerId} name={payer?.displayName ?? "?"} photoUrl={payer?.avatarUrl} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{expense.description}</p>
        <p className="truncate text-sm text-muted-foreground">
          {payerName} paid {formatRupees(expense.totalPaise)}
          {expense.pending && <span className="italic"> · Saving…</span>}
        </p>
      </div>
      <EffectLabel effect={effect} />
      </button>
    </li>
  );
}

/** Someone settling up. Looks unlike an expense: nobody lent or borrowed anything. */
function PaymentRow({ payment, text, onSelect }: { payment: BundlePayment; text: string; onSelect: () => void }) {
  return (
    <li
      data-testid="payment-row"
      data-pending={payment.pending || undefined}
      className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300"
    >
      {/* Tap to edit. Not while it's still saving. */}
      <button
        type="button"
        onClick={onSelect}
        disabled={payment.pending}
        className="flex min-h-16 w-full items-center gap-3 py-3 text-left disabled:cursor-default"
      >
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
          <HandCoins className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          {/* Wraps, so a long name doesn't hide who was paid. */}
          <p className="line-clamp-2 font-semibold break-words">{text}</p>
          <p className="truncate text-sm text-muted-foreground">
            Payment
            {payment.pending && <span className="italic"> · Saving…</span>}
          </p>
        </div>
        <p className="shrink-0 font-bold tabular-nums">{formatRupees(payment.amountPaise)}</p>
      </button>
    </li>
  );
}

function EffectLabel({ effect }: { effect: Effect }) {
  switch (effect.kind) {
    case "lent":
      return (
        <div className="shrink-0 text-right">
          <p className="text-xs font-semibold text-positive">you lent</p>
          <p className="font-bold text-positive tabular-nums">{formatRupees(effect.amountPaise)}</p>
        </div>
      );
    case "borrowed":
      return (
        <div className="shrink-0 text-right">
          <p className="text-xs font-semibold text-negative">you borrowed</p>
          <p className="font-bold text-negative tabular-nums">{formatRupees(effect.amountPaise)}</p>
        </div>
      );
    case "even":
      return <p className="shrink-0 text-xs text-muted-foreground">no balance change</p>;
    case "not_involved":
      return <p className="shrink-0 text-xs text-muted-foreground">not involved</p>;
  }
}
