import { OwnerProvider } from "@/components/auth/owner-context";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { Topbar } from "@/components/layout/topbar";
import { currentAuthMode, isOwner } from "@/server/auth";

/** App shell shared by every module: sidebar, top bar and content area. */
export default function AppLayout({ children }: LayoutProps<"/">) {
  // Not awaited: the session is read at request time and unwrapped behind <Suspense> by consumers.
  const ownerPromise = isOwner();
  const accessPromise = ownerPromise.then((owner) => ({ owner, mode: currentAuthMode() }));
  return (
    <OwnerProvider ownerPromise={ownerPromise}>
      <div className="flex min-h-svh">
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar accessPromise={accessPromise} />
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:py-8">{children}</main>
        </div>
      </div>
    </OwnerProvider>
  );
}
