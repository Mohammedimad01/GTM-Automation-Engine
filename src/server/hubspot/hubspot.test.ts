// @vitest-environment node
import { describe, expect, it } from "vitest";

import { hubspotContactUrl, leadSyncState, mapLeadToContactProperties } from "@/lib/hubspot";
import { createFakeHubSpot } from "@/test/fake-hubspot";

import { HubSpotClient, HubSpotError, toHubSpotError } from "./client";

const client = (fake: ReturnType<typeof createFakeHubSpot>, token = fake.token) =>
  new HubSpotClient({ token, fetchImpl: fake.fetchImpl, sleep: async () => {} });
const lead = {
  email: "jane@acme.example",
  firstName: "Jane",
  lastName: "Doe",
  jobTitle: "VP Sales",
  phone: null,
  city: "Berlin",
  country: "",
  linkedinUrl: "https://www.linkedin.com/in/jane",
  company: { name: "Acme", website: null, domain: "acme.example" },
};

describe("lead → HubSpot contact mapping", () => {
  it("maps to standard properties and never sends empty values (HubSpot data is not erased)", () => {
    expect(mapLeadToContactProperties(lead)).toEqual({
      email: "jane@acme.example",
      firstname: "Jane",
      lastname: "Doe",
      jobtitle: "VP Sales",
      city: "Berlin",
      hs_linkedin_url: "https://www.linkedin.com/in/jane",
      company: "Acme",
      website: "https://acme.example",
    });
  });

  it("builds contact links only for HubSpot domains", () => {
    expect(hubspotContactUrl({ uiDomain: "app-na2.hubspot.com", portalId: 42 }, "101")).toBe("https://app-na2.hubspot.com/contacts/42/record/0-1/101");
    expect(hubspotContactUrl({ uiDomain: "evil.example", portalId: 42 }, "101")).toBeNull();
  });

  it("derives the lead sync state", () => {
    const t = new Date("2026-12-07T10:00:00Z");
    const later = new Date("2026-12-07T11:00:00Z");
    expect(leadSyncState({ linkedAt: null, lastAttempt: null, leadUpdatedAt: t })).toBe("not_synced");
    expect(leadSyncState({ linkedAt: later, lastAttempt: { status: "succeeded", createdAt: later }, leadUpdatedAt: t })).toBe("synced");
    expect(leadSyncState({ linkedAt: t, lastAttempt: { status: "succeeded", createdAt: t }, leadUpdatedAt: later })).toBe("out_of_date");
    expect(leadSyncState({ linkedAt: t, lastAttempt: { status: "failed", createdAt: later }, leadUpdatedAt: t })).toBe("failed");
    expect(leadSyncState({ linkedAt: null, lastAttempt: { status: "running", createdAt: later }, leadUpdatedAt: t })).toBe("in_progress");
  });
});

describe("HubSpotClient (mocked HubSpot API)", () => {
  it("authenticates and reads account details", async () => {
    const fake = createFakeHubSpot({ portalId: 42, uiDomain: "app-na2.hubspot.com" });
    await expect(client(fake).accountDetails()).resolves.toMatchObject({ portalId: 42, uiDomain: "app-na2.hubspot.com" });
    await expect(client(fake).checkContactsAccess()).resolves.toBeUndefined();
  });

  it("reports an invalid token as an auth error without leaking it", async () => {
    const fake = createFakeHubSpot();
    const error = await client(fake, "pat-na1-11111111-2222-3333")
      .accountDetails()
      .catch((e) => e);
    expect(error).toBeInstanceOf(HubSpotError);
    expect(error.kind).toBe("auth");
    expect(error.message).not.toContain("pat-na1");
    expect(fake.state.requests).toHaveLength(1); // auth errors are not retried
  });

  it("names missing scopes", async () => {
    const error = await client(createFakeHubSpot({ missingScopes: true }))
      .checkContactsAccess()
      .catch((e) => e);
    expect(error).toMatchObject({ kind: "missing_scopes", details: { missingScopes: ["crm.objects.contacts.read"] } });
  });

  it("upsert by email creates once, then updates the same contact (no duplicates)", async () => {
    const fake = createFakeHubSpot();
    const c = client(fake);
    const first = await c.upsertContactByEmail("jane@acme.example", { firstname: "Jane" });
    const second = await c.upsertContactByEmail("JANE@acme.example", { jobtitle: "CRO" });
    expect(first.created).toBe(true);
    expect(second).toEqual({ id: first.id, created: false });
    expect(fake.state.contacts.size).toBe(1);
  });

  it("retries rate limits, 5xx and network errors, then succeeds", async () => {
    const fake = createFakeHubSpot();
    fake.state.inject.push(
      { status: 429, body: { status: "error", message: "Ten second limit", errorType: "RATE_LIMIT", policyName: "TEN_SECONDLY_ROLLING" } },
      { status: 502 },
      "network",
    );
    await expect(client(fake).upsertContactByEmail("a@b.example", {})).resolves.toMatchObject({ created: true });
    expect(fake.state.requests).toHaveLength(4);
    expect(fake.state.contacts.size).toBe(1);
  });

  it("does not retry the daily limit or validation errors", async () => {
    const fake = createFakeHubSpot({ unknownProperties: ["hs_linkedin_url"] });
    fake.state.inject.push({
      status: 429,
      body: { status: "error", message: "You have reached your daily limit.", errorType: "RATE_LIMIT", policyName: "DAILY" },
    });
    await expect(client(fake).upsertContactByEmail("a@b.example", {})).rejects.toMatchObject({ kind: "rate_limit", message: expect.stringContaining("daily") });
    const invalid = await client(fake)
      .upsertContactByEmail("a@b.example", { hs_linkedin_url: "x" })
      .catch((e) => e);
    expect(invalid).toMatchObject({ kind: "validation", details: { properties: ["hs_linkedin_url"] } });
    expect(fake.state.requests).toHaveLength(2);
  });

  it("gives up after repeated outages with a retryable error", async () => {
    const fake = createFakeHubSpot();
    fake.state.inject.push({ status: 503 }, { status: 503 }, { status: 503 }, { status: 503 });
    await expect(client(fake).accountDetails()).rejects.toMatchObject({ kind: "unavailable", retryable: true });
  });

  it("parses duplicate-contact conflicts", () => {
    expect(toHubSpotError(409, { message: "Contact already exists. Existing ID: 5551", category: "CONFLICT" })).toMatchObject({
      kind: "conflict",
      details: { existingId: "5551" },
    });
  });
});
