"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { isActive, navigation } from "@/config/navigation";
import { cn } from "@/lib/utils";

type SidebarNavProps = {
  /** Called after a link is clicked, e.g. to close the mobile sheet. */
  onNavigate?: () => void;
  /** Pathname override, used for the static (pre-hydration) fallback. */
  pathname?: string | null;
};

export function SidebarNavLinks({ pathname, onNavigate }: SidebarNavProps) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-6">
      {navigation.map((group) => (
        <div key={group.label} className="flex flex-col gap-1">
          <p className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
            {group.label}
          </p>
          {group.items.map((item) => {
            const active = pathname ? isActive(pathname, item.href) : false;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
                )}
              >
                <Icon
                  className={cn("size-4", active ? "text-primary" : "text-muted-foreground")}
                  aria-hidden
                />
                {item.title}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/** Reads the current URL to highlight the active route. Render inside <Suspense>. */
export function SidebarNav({ onNavigate }: Pick<SidebarNavProps, "onNavigate">) {
  const pathname = usePathname();
  return <SidebarNavLinks pathname={pathname} onNavigate={onNavigate} />;
}
