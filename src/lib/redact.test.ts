import { describe, expect, it } from "vitest";

import { redactSecrets } from "@/lib/redact";

// All values below are fake fixtures.
describe("redactSecrets", () => {
  it("redacts Postgres connection strings", () => {
    const out = redactSecrets("failed: postgresql://user:fakepass@db.example.test/db?sslmode=require");
    expect(out).not.toContain("fakepass");
    expect(out).toContain("postgresql://[redacted]");
  });

  it("redacts bearer tokens and API-key-shaped strings", () => {
    const out = redactSecrets(
      "Authorization: Bearer fake.jwt.value and sk-proj_FAKEKEY000000 and npg_FAKETOKEN0000",
    );
    expect(out).not.toMatch(/fake\.jwt\.value|FAKEKEY000000|FAKETOKEN0000/);
  });

  it("leaves ordinary messages alone", () => {
    expect(redactSecrets('relation "leads" does not exist')).toBe('relation "leads" does not exist');
  });
});
