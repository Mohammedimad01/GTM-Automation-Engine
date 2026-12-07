import { describe, expect, it } from "vitest";

import { getNavItem, isActive, navItems } from "@/config/navigation";

describe("navigation", () => {
  it("has unique hrefs", () => {
    const hrefs = navItems.map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("matches the dashboard only on the root path", () => {
    expect(isActive("/", "/")).toBe(true);
    expect(isActive("/leads", "/")).toBe(false);
  });

  it("matches nested routes to their section", () => {
    expect(isActive("/leads/123", "/leads")).toBe(true);
    expect(getNavItem("/leads/123")?.title).toBe("Leads");
  });

  it("does not match routes that only share a prefix", () => {
    expect(isActive("/leadsx", "/leads")).toBe(false);
    expect(getNavItem("/unknown")).toBeUndefined();
  });
});
