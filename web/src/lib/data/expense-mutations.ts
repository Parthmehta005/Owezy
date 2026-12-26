"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import type { Paise } from "@/core/money";
import type { Shares } from "@/core/types";
import { createClient } from "@/lib/supabase/client";
import type { Database } from "@/lib/supabase/types";
import { groupKeys, type BundleExpense, type GroupBundle } from "./bundle";

export interface NewExpense {
  /** Generated on the phone when the sheet opens; a retry reuses it, so it can't duplicate. */
  id: string;
  description: string;
  payerId: string;
  totalPaise: Paise;
  splitType: "equal" | "unequal";
  shares: Shares;
  /** "YYYY-MM-DD" */
  date: string;
}

/** Whether two copies of an expense say the same thing (someone with a zero share counts as left out). */
export function sameExpense(a: Omit<NewExpense, "id">, b: Omit<NewExpense, "id">): boolean {
  const people = new Set([...Object.keys(a.shares), ...Object.keys(b.shares)]);
  return (
    a.description.trim() === b.description.trim() &&
    a.payerId === b.payerId &&
    a.totalPaise === b.totalPaise &&
    a.splitType === b.splitType &&
    a.date === b.date &&
    [...people].every((id) => (a.shares[id] ?? 0) === (b.shares[id] ?? 0))
  );
}

/**
 * Save a new expense. When retrying (`retry`), an earlier attempt may have
 * got through without the phone hearing back. The server then keeps what that
 * attempt stored, so if the person changed something before retrying, the
 * change still has to be made.
 */
export async function saveNewExpense(supabase: SupabaseClient<Database>, groupId: string, input: NewExpense, retry: boolean) {
  const { data: stored, error } = await supabase.rpc("create_expense", {
    group_id: groupId,
    description: input.description,
    payer_member_id: input.payerId,
    total_paise: input.totalPaise,
    split_type: input.splitType,
    shares: input.shares,
    expense_id: input.id,
    expense_date: input.date,
  });
  if (error) throw error;
  if (!retry) return;

  const { data: shares, error: sharesError } = await supabase
    .from("expense_shares")
    .select("member_id, share_paise")
    .eq("expense_id", input.id);
  if (sharesError) throw sharesError;
  const before = {
    description: stored.description,
    payerId: stored.payer_member_id,
    totalPaise: stored.total_paise,
    splitType: stored.split_type as NewExpense["splitType"],
    date: stored.expense_date,
    shares: Object.fromEntries(shares.map((s) => [s.member_id, s.share_paise])),
  };
  if (!sameExpense(before, input)) await updateExpense(supabase, { ...input, expectedVersion: stored.version });
}

async function updateExpense(supabase: SupabaseClient<Database>, input: ExpenseEdit) {
  const { error } = await supabase.rpc("update_expense", {
    expense_id: input.id,
    expected_version: input.expectedVersion,
    description: input.description,
    payer_member_id: input.payerId,
    total_paise: input.totalPaise,
    split_type: input.splitType,
    shares: input.shares,
    expense_date: input.date,
  });
  if (error) throw error;
}

/** Newest date first, then newest added first: the order the list shows. */
function byListOrder(a: BundleExpense, b: BundleExpense) {
  return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
}

/** A message for the person, from a failed Supabase call. */
export function saveErrorMessage(error: unknown): string {
  const e = error as Partial<PostgrestError> | undefined;
  // Validation messages from the database are written for people.
  if (e?.code && ["22023", "23505", "42501", "P0002", "PT409"].includes(e.code) && e.message) return e.message;
  // No code at all: the request never reached the server.
  if (!e?.code) return "Couldn't reach Owezy. Check your connection and try again.";
  return "Something went wrong. Please try again.";
}

/**
 * Add an expense optimistically: it appears in the list at once (marked
 * pending) and is removed again if the save fails. The list is refetched
 * afterwards either way, so it ends up matching the server.
 */
export function useCreateExpense(groupId: string) {
  const queryClient = useQueryClient();
  const key = groupKeys.bundle(groupId);

  return useMutation({
    mutationFn: ({ retry, ...input }: NewExpense & { retry: boolean }) => saveNewExpense(createClient(), groupId, input, retry),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: key });
      const optimistic: BundleExpense = {
        id: input.id,
        description: input.description.trim(),
        payerId: input.payerId,
        totalPaise: input.totalPaise,
        splitType: input.splitType,
        date: input.date,
        createdAt: new Date().toISOString(),
        version: 1,
        shares: input.shares,
        pending: true,
      };
      queryClient.setQueryData<GroupBundle | null>(key, (bundle) =>
        bundle
          ? { ...bundle, expenses: [optimistic, ...bundle.expenses.filter((e) => e.id !== input.id)].sort(byListOrder) }
          : bundle,
      );
    },
    onError: (_error, input) => {
      // Remove just this expense, leaving anything else that changed meanwhile.
      queryClient.setQueryData<GroupBundle | null>(key, (bundle) =>
        bundle ? { ...bundle, expenses: bundle.expenses.filter((e) => e.id !== input.id) } : bundle,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

export interface ExpenseEdit extends NewExpense {
  /** The version the edit was based on; the server rejects it (PT409) if someone changed it since. */
  expectedVersion: number;
}

/** True when a save failed because someone else changed the expense first. */
export function isConflict(error: unknown) {
  return (error as Partial<PostgrestError> | undefined)?.code === "PT409";
}

/** True when the expense no longer exists (someone deleted it). */
export function isGone(error: unknown) {
  return (error as Partial<PostgrestError> | undefined)?.code === "P0002";
}

/**
 * Edit an expense optimistically: the row updates at once (marked pending)
 * and goes back to how it was if the save fails. Refetched afterwards.
 */
export function useUpdateExpense(groupId: string) {
  const queryClient = useQueryClient();
  const key = groupKeys.bundle(groupId);

  return useMutation({
    mutationFn: (input: ExpenseEdit) => updateExpense(createClient(), input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<GroupBundle | null>(key)?.expenses.find((e) => e.id === input.id);
      queryClient.setQueryData<GroupBundle | null>(key, (bundle) =>
        bundle
          ? {
              ...bundle,
              expenses: bundle.expenses
                .map((e) =>
                  e.id === input.id
                    ? {
                        ...e,
                        description: input.description.trim(),
                        payerId: input.payerId,
                        totalPaise: input.totalPaise,
                        splitType: input.splitType,
                        shares: input.shares,
                        date: input.date,
                        pending: true,
                      }
                    : e,
                )
                .sort(byListOrder),
            }
          : bundle,
      );
      return { previous };
    },
    onError: (_error, input, context) => {
      const previous = context?.previous;
      if (!previous) return;
      queryClient.setQueryData<GroupBundle | null>(key, (bundle) =>
        bundle ? { ...bundle, expenses: bundle.expenses.map((e) => (e.id === input.id ? previous : e)).sort(byListOrder) } : bundle,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

/** Remove one expense from the cached list (returns the removed one, for putting it back). */
function removeFromCache(bundle: GroupBundle | null | undefined, id: string) {
  return bundle ? { ...bundle, expenses: bundle.expenses.filter((e) => e.id !== id) } : bundle;
}

function putBackInCache(bundle: GroupBundle | null | undefined, expense: BundleExpense) {
  return bundle
    ? { ...bundle, expenses: [{ ...expense, pending: false }, ...bundle.expenses.filter((e) => e.id !== expense.id)].sort(byListOrder) }
    : bundle;
}

/** Soft-delete an expense: gone from the list at once, back if the server refuses. */
export function useDeleteExpense(groupId: string) {
  const queryClient = useQueryClient();
  const key = groupKeys.bundle(groupId);
  return useMutation({
    mutationFn: async (expense: BundleExpense) => {
      const { error } = await createClient().rpc("delete_expense", { expense_id: expense.id });
      if (error) throw error;
    },
    onMutate: async (expense) => {
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<GroupBundle | null>(key, (b) => removeFromCache(b, expense.id));
    },
    onError: (_error, expense) => queryClient.setQueryData<GroupBundle | null>(key, (b) => putBackInCache(b, expense)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

/** Undo a delete: back in the list at once, removed again if the server refuses. */
export function useRestoreExpense(groupId: string) {
  const queryClient = useQueryClient();
  const key = groupKeys.bundle(groupId);
  return useMutation({
    mutationFn: async (expense: BundleExpense) => {
      const { error } = await createClient().rpc("restore_expense", { expense_id: expense.id });
      if (error) throw error;
    },
    onMutate: async (expense) => {
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<GroupBundle | null>(key, (b) => putBackInCache(b, expense));
    },
    onError: (_error, expense) => queryClient.setQueryData<GroupBundle | null>(key, (b) => removeFromCache(b, expense.id)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}
