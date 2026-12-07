import { cookies } from "next/headers";

import { OWNER_COOKIE } from "@/lib/auth/session";
import { handle, ok } from "@/server/http";

/** POST /api/auth/logout: clears the owner session cookie. */
export const POST = handle(async () => {
  (await cookies()).delete(OWNER_COOKIE);
  return ok({ signedOut: true });
});
