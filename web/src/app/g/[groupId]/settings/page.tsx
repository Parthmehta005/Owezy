import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { AvatarColors } from "@/components/avatar";
import { InviteLink } from "@/components/invite-link";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { getCurrentUser } from "@/lib/auth/user";
import { getGroupView } from "@/lib/data/groups";
import { getMyUpiId } from "@/lib/data/profile";
import { AddMembersForm, LeaveGroup, MemberRow, RenameForm, UpiIdForm } from "./settings-forms";

export const metadata: Metadata = { title: "Group settings · Owezy" };

export default function SettingsPage({ params }: PageProps<"/g/[groupId]/settings">) {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <Settings params={params} />
    </Suspense>
  );
}

async function Settings({ params }: { params: PageProps<"/g/[groupId]/settings">["params"] }) {
  const { groupId } = await params;
  const user = await getCurrentUser();
  const [view, upiId] = await Promise.all([getGroupView(groupId, user.id), getMyUpiId(user.id)]);
  if (!view) notFound();
  const { group, members } = view;

  return (
    <>
      <header className="sticky top-0 z-10 flex items-center gap-1 bg-background/95 px-2 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2 backdrop-blur">
        <Link
          href={`/g/${group.id}`}
          className="flex min-h-11 min-w-0 items-center gap-1 rounded-md px-2 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ChevronLeft aria-hidden className="size-5 shrink-0" />
          <span className="truncate">{group.name}</span>
        </Link>
      </header>
      <main className="flex flex-1 flex-col gap-8 px-4 pt-2 pb-8">
        <h1 className="px-1 text-2xl font-extrabold tracking-tight">Settings</h1>

        <section aria-labelledby="invite-heading" className="space-y-2">
          <h2 id="invite-heading" className="px-1 text-xs font-bold tracking-wider text-muted-foreground uppercase">
            Invite people
          </h2>
          <div className="rounded-2xl bg-card p-4">
            <InviteLink code={view.inviteCode} groupName={group.name} />
          </div>
        </section>

        <RenameForm groupId={group.id} name={group.name} />

        {upiId !== undefined && <UpiIdForm upiId={upiId} />}

        <section aria-labelledby="appearance-heading" className="space-y-2">
          <h2 id="appearance-heading" className="px-1 text-xs font-bold tracking-wider text-muted-foreground uppercase">
            Appearance
          </h2>
          <ThemeSwitcher />
          <p className="px-1 text-sm text-muted-foreground">Saved on this phone, for all your groups.</p>
        </section>

        <section aria-labelledby="members-heading" className="space-y-2">
          <h2 id="members-heading" className="px-1 text-xs font-bold tracking-wider text-muted-foreground uppercase">
            Members
          </h2>
          <AvatarColors memberIds={members.map((m) => m.id)}>
            <ul className="divide-y rounded-2xl bg-card px-4">
              {members.map((m) => (
                <MemberRow key={m.id} groupId={group.id} member={m} />
              ))}
            </ul>
          </AvatarColors>
          <AddMembersForm groupId={group.id} existingNames={members.map((m) => m.displayName)} />
        </section>

        <section className="mt-auto">
          <LeaveGroup groupId={group.id} groupName={group.name} />
        </section>
      </main>
    </>
  );
}

function SettingsSkeleton() {
  return (
    <div aria-busy aria-label="Loading settings" className="animate-pulse">
      <div className="border-b px-4 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2">
        <div className="h-11 w-32 rounded-md bg-muted" />
      </div>
      <div className="space-y-10 px-4 py-6">
        <div className="h-8 w-28 rounded bg-muted" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-3">
            <div className="h-5 w-32 rounded bg-muted" />
            <div className="h-11 rounded-md bg-muted" />
          </div>
        ))}
      </div>
    </div>
  );
}
