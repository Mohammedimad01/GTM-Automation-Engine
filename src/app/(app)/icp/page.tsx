import { Suspense } from "react";
import { connection } from "next/server";
import { Target } from "lucide-react";

import { OwnerOnly, ReadOnlyHint } from "@/components/auth/owner-context";
import { IcpCard, NewIcpButton } from "@/components/icp/icp-card";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listIcpProfiles } from "@/server/icp";
import { getCurrentWorkspace } from "@/server/workspace";

export const metadata = { title: "ICP Builder" };

export default function IcpPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="ICP Builder"
        description="Define your Ideal Customer Profile. Only one profile is active at a time, and AI qualification scores leads against it."
        actions={<OwnerOnly><NewIcpButton /></OwnerOnly>}
      />
      <Suspense fallback={<Skeleton className="h-64" />}>
        <IcpList />
      </Suspense>
    </div>
  );
}

async function IcpList() {
  await connection();
  const workspace = await getCurrentWorkspace();
  const profiles = await listIcpProfiles(workspace.id);
  if (profiles.length === 0) {
    return (
      <EmptyState
        icon={Target}
        title="No ICP profile yet"
        description="Create a profile describing your target industries, company sizes, job titles and exclusions. Your first profile becomes active automatically."
        action={<OwnerOnly fallback={<ReadOnlyHint />}><NewIcpButton /></OwnerOnly>}
      />
    );
  }
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {profiles.map((p) => (
        <IcpCard key={p.id} profile={p} />
      ))}
    </div>
  );
}
