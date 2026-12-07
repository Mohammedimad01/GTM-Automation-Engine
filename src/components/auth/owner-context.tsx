"use client";

import { createContext, Suspense, use, type ReactNode } from "react";

const OwnerContext = createContext<Promise<boolean> | null>(null);

/** Receives the (not awaited) owner-session promise from the layout; consumers unwrap it behind Suspense. */
export function OwnerProvider({ ownerPromise, children }: { ownerPromise: Promise<boolean>; children: ReactNode }) {
  return <OwnerContext value={ownerPromise}>{children}</OwnerContext>;
}

function Gate({ children, fallback }: { children: ReactNode; fallback?: ReactNode }) {
  const promise = use(OwnerContext);
  const owner = promise ? use(promise) : false;
  return owner ? children : (fallback ?? null);
}

/**
 * Renders write controls only for the signed-in owner. Visitors (read-only demo) see `fallback`
 * or nothing. UI convenience only: the server enforces the same rule (proxy.ts + handle()).
 */
export function OwnerOnly({ children, fallback }: { children: ReactNode; fallback?: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Gate fallback={fallback}>{children}</Gate>
    </Suspense>
  );
}

/** Visitors' hint shown in place of a write control. */
export function ReadOnlyHint({ children = "Sign in as the owner to make changes." }: { children?: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}
