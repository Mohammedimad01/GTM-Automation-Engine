// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  accessDecision,
  authMode,
  consumeLoginAttempt,
  createSessionToken,
  isCrossSiteWrite,
  isOwnerRequest,
  LOGIN_MAX_ATTEMPTS,
  passwordMatches,
  SESSION_TTL_MS,
  verifySessionToken,
} from "./session";

const SECRET = "s".repeat(40);

describe("owner session token", () => {
  it("verifies a fresh token and rejects tampering, other secrets and expiry", () => {
    const now = Date.UTC(2026, 11, 7);
    const { value } = createSessionToken(SECRET, now);
    expect(verifySessionToken(SECRET, value, now + 1000)).toBe(true);
    expect(verifySessionToken("x".repeat(40), value, now)).toBe(false);
    expect(
      verifySessionToken(
        SECRET,
        value.replace(/.$/, (c) => (c === "A" ? "B" : "A")),
        now,
      ),
    ).toBe(false);
    expect(verifySessionToken(SECRET, value, now + SESSION_TTL_MS + 1)).toBe(false);
    // Forged expiry far in the future (signature would not match anyway, and the window is capped)
    expect(verifySessionToken(SECRET, `v1.${now + 10 * SESSION_TTL_MS}.${"a".repeat(43)}`, now)).toBe(false);
    expect(verifySessionToken(SECRET, undefined)).toBe(false);
    expect(verifySessionToken(undefined, value)).toBe(false);
  });

  it("compares passwords in constant time and never accepts a missing password", () => {
    expect(passwordMatches("correct horse battery", "correct horse battery")).toBe(true);
    expect(passwordMatches("correct horse battery", "wrong")).toBe(false);
    expect(passwordMatches(undefined, "")).toBe(false);
  });
});

describe("auth mode (fails closed in production)", () => {
  it("picks the mode from configuration", () => {
    expect(authMode({ NODE_ENV: "production", OWNER_PASSWORD: "p".repeat(12), AUTH_SECRET: SECRET })).toBe("owner_login");
    expect(authMode({ NODE_ENV: "development" })).toBe("open_dev");
    expect(authMode({ NODE_ENV: "test" })).toBe("open_dev");
    expect(authMode({ NODE_ENV: "production" })).toBe("read_only");
    expect(authMode({ NODE_ENV: "development", OWNER_PASSWORD: "p".repeat(12) })).toBe("read_only");
  });

  it("treats a visitor without a valid cookie as read-only", () => {
    const env = { NODE_ENV: "production", OWNER_PASSWORD: "p".repeat(12), AUTH_SECRET: SECRET };
    expect(isOwnerRequest(env, undefined)).toBe(false);
    expect(isOwnerRequest(env, createSessionToken(SECRET).value)).toBe(true);
    expect(isOwnerRequest({ NODE_ENV: "production" }, createSessionToken(SECRET).value)).toBe(false);
  });
});

describe("access policy", () => {
  it("lets visitors read pages and public APIs only", () => {
    expect(accessDecision("GET", "/leads", false)).toBe("allow");
    expect(accessDecision("GET", "/api/leads", false)).toBe("allow");
    expect(accessDecision("GET", "/api/dashboard", false)).toBe("allow");
    for (const [m, p] of [
      ["POST", "/api/leads"],
      ["PATCH", "/api/leads/1"],
      ["DELETE", "/api/companies/1"],
      ["POST", "/api/leads/1/qualify"],
      ["POST", "/api/leads/1/hubspot/sync"],
      ["POST", "/api/enrichments/clay/bulk"],
      ["POST", "/api/import/csv"],
      ["POST", "/api/workflows/lead_qualification/trigger"],
    ])
      expect(accessDecision(m, p, false)).toBe("owner_required");
  });

  it("keeps paid/account reads and settings owner-only", () => {
    expect(accessDecision("GET", "/api/enrichments/clay", false)).toBe("owner_required");
    expect(accessDecision("GET", "/api/integrations/hubspot", false)).toBe("owner_required");
    expect(accessDecision("GET", "/settings", false)).toBe("login_redirect");
  });

  it("leaves self-authenticated endpoints to their own auth", () => {
    expect(accessDecision("POST", "/api/automation/runs", false)).toBe("allow");
    expect(accessDecision("POST", "/api/auth/login", false)).toBe("allow");
    expect(accessDecision("GET", "/api/health", false)).toBe("allow");
  });

  it("allows everything for the owner", () => {
    expect(accessDecision("DELETE", "/api/leads/1", true)).toBe("allow");
    expect(accessDecision("GET", "/settings", true)).toBe("allow");
  });

  it("blocks cross-site writes but not server-to-server calls", () => {
    expect(isCrossSiteWrite("POST", "https://evil.example", "gtm.example.com")).toBe(true);
    expect(isCrossSiteWrite("POST", "https://gtm.example.com", "gtm.example.com")).toBe(false);
    expect(isCrossSiteWrite("POST", null, "gtm.example.com")).toBe(false);
    expect(isCrossSiteWrite("GET", "https://evil.example", "gtm.example.com")).toBe(false);
  });
});

describe("login rate limit", () => {
  it("blocks after the maximum number of attempts in the window", () => {
    const key = `test-${Math.random()}`;
    const now = Date.now();
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) expect(consumeLoginAttempt(key, now)).toBe(0);
    expect(consumeLoginAttempt(key, now)).toBeGreaterThan(0);
    expect(consumeLoginAttempt(key, now + 16 * 60 * 1000)).toBe(0); // window reset
  });
});
