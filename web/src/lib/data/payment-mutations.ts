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
  const { error: updateError } = await supabase.rpc("update_payment", {
    payment_id: input.id,
    expected_version: stored.version,
    from_member_id: input.from,
    to_member_id: input.to,
    amount_paise: input.amountPaise,
    payment_date: input.date,
  });
  if (updateError) throw updateError;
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
    // The last one to finish refetches for all of them.
    refresh: async () => {
      if (savingPayments(queryClient, groupId) === 1) await queryClient.invalidateQueries({ queryKey: key });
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

/** Undo recording a payment: gone at once, back if the server refuses. */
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
