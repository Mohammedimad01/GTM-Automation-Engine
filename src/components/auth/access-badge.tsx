"use client";

import { Suspense, use } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, LogOut, ShieldCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

function Inner({ statePromise }: { statePromise: Promise<{ owner: boolean; mode: string }> }) {
  const router = useRouter();
  const { owner, mode } = use(statePromise);
  if (mode === "open_dev")
    return (
      <Badge variant="outline" className="font-normal">
        Local dev · no sign-in
      </Badge>
    );
  if (owner)
    return (
      <div className="flex items-center gap-2">
        <Badge variant="success" className="font-normal">
          <ShieldCheck aria-hidden /> Owner
        </Badge>
        <Button
          size="sm"
          variant="ghost"
          onClick={async () => {
            await fetch("/api/auth/logout", { method: "POST" });
            router.refresh();
          }}
        >
          <LogOut aria-hidden /> Sign out
        </Button>
      </div>
    );
  return (
    <div className="flex items-center gap-2">
      <Badge variant="outline" className="font-normal">
        <Eye aria-hidden /> Read-only demo
      </Badge>
      {mode === "owner_login" ? (
        <Button size="sm" variant="ghost" asChild>
          <Link href="/login">Owner sign-in</Link>
        </Button>
      ) : null}
    </div>
  );
}

export function AccessBadge({ statePromise }: { statePromise: Promise<{ owner: boolean; mode: string }> }) {
  return (
    <Suspense fallback={null}>
      <Inner statePromise={statePromise} />
    </Suspense>
  );
}
