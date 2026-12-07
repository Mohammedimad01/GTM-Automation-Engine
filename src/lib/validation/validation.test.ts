import { describe, expect, it } from "vitest";

import { fieldErrors } from "@/lib/validation/common";
import { companyCreateSchema, companyListQuerySchema, companyUpdateSchema } from "@/lib/validation/companies";
import { leadCreateSchema, leadListQuerySchema, leadUpdateSchema } from "@/lib/validation/leads";

describe("leadCreateSchema", () => {
  it("normalizes input and turns blanks into null", () => {
    const lead = leadCreateSchema.parse({ firstName: "  Jane ", email: " Jane@Acme.COM ", city: "  ", linkedinUrl: "linkedin.com/in/jane" });
    expect(lead).toMatchObject({ firstName: "Jane", email: "jane@acme.com", city: null, linkedinUrl: "https://linkedin.com/in/jane" });
  });

  it("requires at least one identifying field (mirrors the DB check)", () => {
    const result = leadCreateSchema.safeParse({ jobTitle: "CTO" });
    expect(result.success).toBe(false);
    expect(fieldErrors(result.error!)._form).toMatch(/at least an email/);
  });

  it("rejects bad emails, unknown fields and bad enum values", () => {
    expect(fieldErrors(leadCreateSchema.safeParse({ email: "nope" }).error!).email).toBe("Enter a valid email address");
    expect(leadCreateSchema.safeParse({ firstName: "A", workspaceId: "x" }).success).toBe(false);
    expect(leadCreateSchema.safeParse({ firstName: "A", status: "hot" }).success).toBe(false);
  });

  it("does not let clients set AI-owned fields", () => {
    expect(leadCreateSchema.safeParse({ firstName: "A", icpScore: 99 }).success).toBe(false);
  });
});

describe("leadUpdateSchema", () => {
  it("keeps omitted keys undefined and empty strings null", () => {
    const patch = leadUpdateSchema.parse({ jobTitle: "", status: "contacted" });
    expect(patch).toEqual({ jobTitle: null, status: "contacted" });
    expect("email" in patch).toBe(false);
  });
  it("rejects an empty patch", () => expect(leadUpdateSchema.safeParse({}).success).toBe(false));
});

describe("leadListQuerySchema", () => {
  it("falls back to safe defaults for junk query values", () => {
    expect(leadListQuerySchema.parse({ sort: "drop table", page: "-3", pageSize: "100000", status: "x", score: "?" })).toMatchObject({
      sort: "created_desc",
      page: 1,
      pageSize: 25,
      status: undefined,
      score: "any",
    });
  });
});

describe("companyCreateSchema", () => {
  it("derives the domain from the website", () => {
    expect(companyCreateSchema.parse({ name: "Acme", website: "https://www.acme.com/x" })).toMatchObject({
      domain: "acme.com",
      website: "https://www.acme.com/x",
    });
  });
  it("normalizes an explicit domain and rejects invalid ones", () => {
    expect(companyCreateSchema.parse({ name: "Acme", domain: "HTTPS://Acme.io/" }).domain).toBe("acme.io");
    expect(fieldErrors(companyCreateSchema.safeParse({ name: "Acme", domain: "nope" }).error!).domain).toMatch(/valid domain/);
  });
  it("validates name and employee count", () => {
    const errors = fieldErrors(companyCreateSchema.safeParse({ name: " ", employeeCount: "-5" }).error!);
    expect(errors.name).toBe("Company name is required");
    expect(errors.employeeCount).toMatch(/negative/);
    expect(companyCreateSchema.parse({ name: "A", employeeCount: "1,200" }).employeeCount).toBe(1200);
  });
  it("allows partial updates", () => {
    expect(companyUpdateSchema.parse({ industry: "" })).toEqual({ industry: null });
  });
  it("parses list queries", () => {
    expect(companyListQuerySchema.parse({ industry: "all", sort: "x" })).toMatchObject({ industry: undefined, sort: "name_asc" });
  });
});
