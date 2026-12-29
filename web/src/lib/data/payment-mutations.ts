"use client";

import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Payment } from "@/core/types";
import { createClient } from "@/lib/supabase/client";
import type { Database } from "@/lib/supabase/types";
import { groupKeys, type BundlePayment, type GroupBundle } from "./bundle";

export interface NewPayment extends Payment {
  /** Generated on the phone when the sheet opens; a retry reuses it, so it can't be recorded twice. */
  id: string;
  /** "YYYY-MM-DD" */
  date: string;
}

/** Whether two copies of a payment say the same thing. */
export function samePayment(a: Omit<NewPayment, "id">, b: Omit<NewPayment, "id">): boolean {
  return a.from === b.from && a.to === b.to && a.amountPaise === b.amountPaise && a.date === b.date;
}

/**
 * Save a new payment, or finish saving one whose earlier attempt got through
 * without the phone hearing back. The server then answers with what that
 * attempt stored, so if the person changed something before retrying, the
 * change still has to be made.
 */
export async function savePayment(supabase: SupabaseClient<Database>, groupId: string, input: NewPayment): Promise<void> {
  const { data: stored, error } = await supabase.rpc("create_payment", {
    group_id: groupId,
    from_member_id: input.from,
    to_member_id: input.to,
    amount_paise: input.amountPaise,
    payment_id: input.id,
    payment_date: input.date,
  });
  if (error) throw error;
  if (stored.amount_paise === input.amountPaise && stored.payment_date === input.date) return;
  await updatePayment(supabase, { ...input, expectedVersion: stored.version });
}

export interface PaymentEdit extends NewPayment {
  /** The version the edit was based on; the server rejects it (PT409) if it has changed since. */
  expectedVersion: number;
}

export async function updatePayment(supabase: SupabaseClient<Database>, input: PaymentEdit): Promise<void> {
  const { error } = await supabase.rpc("update_payment", {
    payment_id: input.id,
    expected_version: input.expectedVersion,
    from_member_id: input.from,
    to_member_id: input.to,
    amount_paise: input.amountPaise,
    payment_date: input.date,
  });
  if (error) throw error;
}

/** Newest date first, then newest added first, as the server returns them. */
function byListOrder(a: BundlePayment, b: BundlePayment) {
  return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
}

export function addPayment(bundle: GroupBundle | null | undefined, payment: BundlePayment) {
  if (!bundle?.payments) return bundle;
  return { ...bundle, payments: [payment, ...bundle.payments.filter((p) => p.id !== payment.id)].sort(byListOrder) };
}

export function removePayment(bundle: GroupBundle | null | undefined, id: string) {
  if (!bundle?.payments) return bundle;
  return { ...bundle, payments: bundle.payments.filter((p) => p.id !== id) };
}

const mutationKey = (groupId: string) => ["payments", groupId];

/** Whether a payment is still being saved or undone (a refetch now would briefly drop it from the balances). */
export function savingPayments(queryClient: QueryClient, groupId: string) {
  return queryClient.isMutating({ mutationKey: mutationKey(groupId) });
}

function usePaymentCache(groupId: string) {
  const queryClient = useQueryClient();
  const key = groupKeys.bundle(groupId);
  return {
    key,
    get: () => queryClient.getQueryData<GroupBundle | null>(key),
    cancel: () => queryClient.cancelQueries({ queryKey: key }),
    change: (update: (bundle: GroupBundle | null | undefined) => GroupBundle | null | undefined) =>
      queryClient.setQueryData<GroupBundle | null>(key, update),
    // The last one to finish refetches for all of them. A failed save is only
    // reported after this, as the refetch may show it was saved after all. But
    // with no connection the refetch can't finish, so don't wait for it long.
    refresh: async () => {
      if (savingPayments(queryClient, groupId) !== 1) return;
      const refetched = queryClient.invalidateQueries({ queryKey: key });
      await Promise.race([refetched, new Promise((resolve) => setTimeout(resolve, 2000))]);
    },
  };
}

/** Record a payment: balances drop at once, and go back if the save fails. */
export function useCreatePayment(groupId: string) {
  const cache = usePaymentCache(groupId);
  return useMutation({
    mutationKey: mutationKey(groupId),
    // With no connection, fail and say so. By default it would wait for one
    // looking saved, and be lost if the app was closed first.
    networkMode: "always",
    mutationFn: (input: NewPayment) => savePayment(createClient(), groupId, input),
    onMutate: async (input) => {
      await cache.cancel();
      cache.change((bundle) =>
        addPayment(bundle, {
          ...input,
          createdAt: new Date().toISOString(),
          version: 1,
          recordedBy: bundle?.meId ?? null,
          pending: true,
        }),
      );
    },
    onError: (_error, input) => cache.change((bundle) => removePayment(bundle, input.id)),
    onSettled: cache.refresh,
  });
}

/** Correct a payment: changed at once (marked pending), and back as it was if the save fails. */
export function useUpdatePayment(groupId: string) {
  const cache = usePaymentCache(groupId);
  return useMutation({
    mutationKey: mutationKey(groupId),
    networkMode: "always",
    mutationFn: (input: PaymentEdit) => updatePayment(createClient(), input),
    onMutate: async ({ id, from, to, amountPaise, date }) => {
      await cache.cancel();
      const previous = cache.get()?.payments?.find((p) => p.id === id);
      if (previous) cache.change((bundle) => addPayment(bundle, { ...previous, from, to, amountPaise, date, pending: true }));
      return { previous };
    },
    onError: (_error, _input, context) => {
      const previous = context?.previous;
      if (previous) cache.change((bundle) => addPayment(bundle, previous));
    },
    onSettled: cache.refresh,
  });
}

/** Undo a delete: back at once, gone again if the server refuses. */
export function useRestorePayment(groupId: string) {
  const cache = usePaymentCache(groupId);
  return useMutation({
    mutationKey: mutationKey(groupId),
    networkMode: "always",
    mutationFn: async (payment: BundlePayment) => {
      const { error } = await createClient().rpc("restore_payment", { payment_id: payment.id });
      if (error) throw error;
    },
    onMutate: async (payment) => {
      await cache.cancel();
      cache.change((bundle) => addPayment(bundle, { ...payment, pending: true }));
    },
    onError: (_error, payment) => cache.change((bundle) => removePayment(bundle, payment.id)),
    onSettled: cache.refresh,
  });
}

/** Delete a payment, or undo recording it: gone at once, back if the server refuses. */
export function useDeletePayment(groupId: string) {
  const cache = usePaymentCache(groupId);
  return useMutation({
    mutationKey: mutationKey(groupId),
    networkMode: "always",
    mutationFn: async (paymentId: string) => {
      const { error } = await createClient().rpc("delete_payment", { payment_id: paymentId });
      if (error) throw error;
    },
    onMutate: async (paymentId) => {
      await cache.cancel();
      const removed = cache.get()?.payments?.find((p) => p.id === paymentId);
      cache.change((bundle) => removePayment(bundle, paymentId));
      return { removed };
    },
    onError: (_error, _id, context) => {
      const removed = context?.removed;
      if (removed) cache.change((bundle) => addPayment(bundle, removed));
    },
    onSettled: cache.refresh,
  });
}
