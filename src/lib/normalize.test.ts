import { describe, expect, it } from "vitest";

import { escapeLike, normalizeDomain, normalizeEmail, normalizeUrl, parseEmployeeCount } from "@/lib/normalize";

describe("normalizeDomain", () => {
  it.each([
    ["acme.com", "acme.com"],
    ["  ACME.com ", "acme.com"],
    ["https://www.acme.com/about?x=1", "acme.com"],
    ["http://sub.acme.co.uk:8080/", "sub.acme.co.uk"],
    ["www2.acme.io", "acme.io"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeDomain(input)).toBe(expected);
  });

  it.each(["", "not a domain", "localhost", "acme", "http://"])("rejects %j", (input) => {
    expect(normalizeDomain(input)).toBeNull();
  });
});

describe("other normalizers", () => {
  it("lowercases and trims emails", () => expect(normalizeEmail("  Jane@Acme.COM ")).toBe("jane@acme.com"));
  it("adds https:// when missing", () => {
    expect(normalizeUrl("linkedin.com/in/jane")).toBe("https://linkedin.com/in/jane");
    expect(normalizeUrl("http://x.io")).toBe("http://x.io");
  });
  it("parses employee counts but never guesses ranges", () => {
    expect(parseEmployeeCount("1,200")).toBe(1200);
    expect(parseEmployeeCount(" 45 ")).toBe(45);
    expect(parseEmployeeCount("51-200")).toBeNull();
    expect(parseEmployeeCount("about 50")).toBeNull();
  });
  it("escapes LIKE wildcards", () => expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\"));
});
