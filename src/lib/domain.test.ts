// @vitest-environment node
import { describe, expect, it } from "vitest";

import { fitCategory, leadSource, leadStatus } from "@/db/schema/enums";
import { FIT_CATEGORIES, LEAD_SOURCES, LEAD_STATUSES, QUALIFIED_STATUSES } from "@/lib/domain";

describe("domain constants mirror the database enums", () => {
  it("lead statuses", () => expect([...LEAD_STATUSES]).toEqual(leadStatus.enumValues));
  it("lead sources", () => expect([...LEAD_SOURCES]).toEqual(leadSource.enumValues));
  it("fit categories", () => expect([...FIT_CATEGORIES]).toEqual(fitCategory.enumValues));
  it("qualified statuses are valid statuses", () => {
    for (const s of QUALIFIED_STATUSES) expect(LEAD_STATUSES).toContain(s);
  });
});
