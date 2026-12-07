import { AccessBadge } from "@/components/auth/access-badge";
import { MobileNav } from "@/components/layout/mobile-nav";
import { Badge } from "@/components/ui/badge";

export function Topbar({ accessPromise }: { accessPromise: Promise<{ owner: boolean; mode: string }> }) {
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background/85 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/70 sm:px-6">
      <MobileNav />
      <div className="flex-1" />
      <AccessBadge statePromise={accessPromise} />
      <Badge variant="outline" className="hidden font-normal sm:inline-flex">
        Workspace: Default
      </Badge>
    </header>
  );
}
