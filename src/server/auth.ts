import "server-only";

import { io } from "next/cache";
import { cookies } from "next/headers";

import { authMode, isOwnerRequest, OWNER_COOKIE } from "@/lib/auth/session";
import { getServerEnv } from "@/lib/env";

import { AppError } from "./errors";

/** Is the current request made by the workspace owner? (Reads a cookie: call inside <Suspense> in pages.) */
export async function isOwner(): Promise<boolean> {
  const env = getServerEnv();
  if (authMode(env) === "open_dev") return true;
  const store = await cookies();
  // Verifying the session reads the clock (expiry). io() keeps that out of prerendering
  // (static shells, partial prefetches) and resolves immediately on a real request.
  await io();
  return isOwnerRequest(env, store.get(OWNER_COOKIE)?.value);
}

export class OwnerRequiredError extends AppError {
  constructor() {
    super(401, "owner_required", "Read-only demo: sign in as the owner to make changes.");
  }
}

/** Data Access Layer check for owner-only operations (defence in depth behind proxy.ts). */
export async function requireOwner(): Promise<void> {
  if (!(await isOwner())) throw new OwnerRequiredError();
}

export function currentAuthMode() {
  return authMode(getServerEnv());
}
