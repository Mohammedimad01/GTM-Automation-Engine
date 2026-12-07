import { Suspense } from "react";

import { Brand } from "@/components/layout/brand";
import { SidebarNav, SidebarNavLinks } from "@/components/layout/sidebar-nav";

export function AppSidebar() {
  return (
    <aside className="sticky top-0 hidden h-svh w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar lg:flex">
      <div className="flex h-14 items-center px-4">
        <Brand />
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-4">
        {/* usePathname reads request data; the fallback keeps the shell prerenderable. */}
        <Suspense fallback={<SidebarNavLinks pathname={null} />}>
          <SidebarNav />
        </Suspense>
      </div>
      <div className="border-t border-sidebar-border px-4 py-3 text-[11px] text-muted-foreground">
        Phase 4+5 · AI & automation
      </div>
    </aside>
  );
}
