import "server-only";
import { createClient } from "@/lib/supabase/server";

export interface MyProfile {
  displayName: string;
  lastGroupId: string | null;
}

/** The signed-in user's profile (created by the sign-up trigger). */
export async function getMyProfile(userId: string): Promise<MyProfile> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("display_name, last_group_id")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return { displayName: data?.display_name ?? "", lastGroupId: data?.last_group_id ?? null };
}

/**
 * The signed-in user's UPI ID (null if they haven't added one), or undefined
 * if this database can't store UPI IDs yet: the live site can be deployed
 * before its migrations are applied, and settings must keep working.
 */
export async function getMyUpiId(userId: string): Promise<string | null | undefined> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").select("upi_id").eq("id", userId).maybeSingle();
  if (error?.code === "42703") return undefined; // no such column
  if (error) throw error;
  return data?.upi_id ?? null;
}
