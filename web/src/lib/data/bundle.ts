/**
 * Everything the group screen needs, in one round of queries: the group,
 * its members (in member order), its live expenses with their shares and its
 * live payments.
 * Works with either Supabase client, so the server can render the first
 * paint and the browser can refresh it. RLS limits it to the user's groups.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Paise } from "@/core/money";
import type { Payment, Shares } from "@/core/types";
import type { Database } from "@/lib/supabase/types";

export interface BundleMember {
  id: string;
  displayName: string;
  isPlaceholder: boolean;
  isMe: boolean;
  /** Their sign-in photo, if any (fellow members only). */
  avatarUrl: string | null;
  /** Where to pay them, if they have added it (fellow members only). */
  upiId: string | null;
}

export interface BundleExpense {
  id: string;
  description: string;
  payerId: string;
  totalPaise: Paise;
  splitType: "equal" | "unequal";
  /** The day it happened, "YYYY-MM-DD" (a calendar date, no time zone). */
  date: string;
  createdAt: string;
  /** For stale-edit detection: pass back as expected_version. */
  version: number;
  shares: Shares;
  /** Shown before the server has confirmed it (optimistic update). Client-only. */
  pending?: boolean;
}

/** Money one member (`from`) paid another (`to`) to settle up. */
export interface BundlePayment extends Payment {
  id: string;
  /** The day it was paid, "YYYY-MM-DD". */
  date: string;
  createdAt: string;
  version: number;
  /** The member who recorded it; null if they have left the group. */
  recordedBy: string | null;
  /** Shown before the server has confirmed it (optimistic update). Client-only. */
  pending?: boolean;
}

export interface GroupBundle {
  group: { id: string; name: string };
  members: BundleMember[];
  /** The signed-in user's member id in this group. */
  meId: string | null;
  /** Newest date first, then newest added first. Deleted expenses excluded. */
  expenses: BundleExpense[];
  /**
   * Newest date first, then newest added first. Deleted payments excluded.
   * Null if this database has no payments table yet (the live site can be
   * deployed before its migrations are applied): settling up is then hidden.
   */
  payments: BundlePayment[] | null;
}

/** PostgREST's (or Postgres's) way of saying the table doesn't exist. */
const NO_SUCH_TABLE = ["PGRST205", "42P01"];

/** Members in order. A database without UPI IDs yet (see `payments` above) still gives the rest. */
async function fetchMembers(supabase: SupabaseClient<Database>, groupId: string) {
  const members = await supabase
    .from("members")
    .select("id, display_name, user_id, avatar_url, upi_id")
    .eq("group_id", groupId)
    .order("sort_order");
  if (members.error?.code !== "42703") return members; // no such column
  const without = await supabase.from("members").select("id, display_name, user_id, avatar_url").eq("group_id", groupId).order("sort_order");
  return without.error ? without : { ...without, data: without.data.map((m) => ({ ...m, upi_id: null })) };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const groupKeys = {
  bundle: (groupId: string) => ["group", groupId, "bundle"] as const,
};

/** The group bundle, or null if the group doesn't exist or the user isn't in it. */
export async function fetchGroupBundle(
  supabase: SupabaseClient<Database>,
  groupId: string,
  userId: string,
): Promise<GroupBundle | null> {
  if (!UUID.test(groupId)) return null;
  const [groupRes, membersRes, expensesRes, paymentsRes] = await Promise.all([
    supabase.from("groups").select("id, name").eq("id", groupId).maybeSingle(),
    fetchMembers(supabase, groupId),
    supabase
      .from("expenses")
      .select(
        "id, description, payer_member_id, total_paise, split_type, expense_date, created_at, version, expense_shares(member_id, share_paise)",
      )
      .eq("group_id", groupId)
      .is("deleted_at", null)
      .order("expense_date", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("payments")
      .select("id, from_member_id, to_member_id, amount_paise, payment_date, created_at, created_by, version")
      .eq("group_id", groupId)
      .is("deleted_at", null)
      .order("payment_date", { ascending: false })
      .order("created_at", { ascending: false }),
  ]);
  if (groupRes.error) throw groupRes.error;
  if (membersRes.error) throw membersRes.error;
  if (expensesRes.error) throw expensesRes.error;
  const noPayments = paymentsRes.error !== null && NO_SUCH_TABLE.includes(paymentsRes.error.code);
  if (paymentsRes.error && !noPayments) throw paymentsRes.error;
  if (!groupRes.data) return null;

  const members = membersRes.data.map((m) => ({
    id: m.id,
    displayName: m.display_name,
    isPlaceholder: m.user_id === null,
    isMe: m.user_id === userId,
    avatarUrl: m.avatar_url,
    upiId: m.upi_id,
  }));

  const memberOfUser = new Map(membersRes.data.flatMap((m) => (m.user_id ? [[m.user_id, m.id] as const] : [])));

  return {
    group: groupRes.data,
    members,
    meId: members.find((m) => m.isMe)?.id ?? null,
    expenses: expensesRes.data.map((e) => ({
      id: e.id,
      description: e.description,
      payerId: e.payer_member_id,
      totalPaise: e.total_paise,
      splitType: e.split_type === "unequal" ? "unequal" : "equal",
      date: e.expense_date,
      createdAt: e.created_at,
      version: e.version,
      shares: Object.fromEntries(e.expense_shares.map((s) => [s.member_id, s.share_paise])),
    })),
    payments:
      paymentsRes.data?.map((p) => ({
        id: p.id,
        from: p.from_member_id,
        to: p.to_member_id,
        amountPaise: p.amount_paise,
        date: p.payment_date,
        createdAt: p.created_at,
        version: p.version,
        recordedBy: (p.created_by && memberOfUser.get(p.created_by)) || null,
      })) ?? null,
  };
}
