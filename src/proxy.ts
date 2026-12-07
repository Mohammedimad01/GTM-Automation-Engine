import { NextResponse, type NextRequest } from "next/server";

import { accessDecision, isCrossSiteWrite, isOwnerRequest, OWNER_COOKIE } from "@/lib/auth/session";

/**
 * First gate for every request (Next.js 16 Proxy, Node.js runtime).
 * - Visitors: read-only (GET pages and APIs). Writes → 401; owner-only pages → /login.
 * - Owner: signed session cookie (see src/lib/auth/session.ts).
 * - n8n endpoints (/api/automation/*) authenticate with their own secret/run token.
 * Route handlers re-check ownership in handle(), so this is not the only line of defence.
 *
 * Reads process.env directly (like scripts/ tooling): the Zod env module is `server-only`,
 * which the proxy bundle can't import. Values are validated at startup by src/lib/env.ts.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const method = request.method;

  if (isCrossSiteWrite(method, request.headers.get("origin"), request.headers.get("host"))) {
    return NextResponse.json({ error: { code: "cross_site_request", message: "Cross-site requests are not allowed" } }, { status: 403 });
  }

  const owner = isOwnerRequest(
    { NODE_ENV: process.env.NODE_ENV, OWNER_PASSWORD: process.env.OWNER_PASSWORD, AUTH_SECRET: process.env.AUTH_SECRET },
    request.cookies.get(OWNER_COOKIE)?.value,
  );
  const decision = accessDecision(method, pathname, owner);

  if (decision === "owner_required") {
    return NextResponse.json({ error: { code: "owner_required", message: "Read-only demo: sign in as the owner to make changes." } }, { status: 401 });
  }
  if (decision === "login_redirect") {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|ico|webp)$).*)"],
};
