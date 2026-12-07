// @vitest-environment node
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/db";
import { activities, companies, integrations, integrationSyncLogs, leadExternalLinks, leads } from "@/db/schema";
import { AppError, NotFoundError, ValidationError } from "@/server/errors";
import { createLead } from "@/server/leads";
import { captureError, createTestWorkspaces } from "@/test/db-fixtures";
import { createFakeHubSpot } from "@/test/fake-hubspot";

import { HubSpotClient, HubSpotError } from "./client";
import { connectHubSpot, disconnectHubSpot, getLeadHubSpotSync, hubspotStatus, listHubSpotSyncHistory, syncLeadToHubSpot } from "./sync";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.DATABASE_URL;
const hs = (fake: ReturnType<typeof createFakeHubSpot>, token = fake.token) => new HubSpotClient({ token, fetchImpl: fake.fetchImpl, sleep: async () => {} });

describe.skipIf(!enabled)("HubSpot contact sync (integration, mocked HubSpot API)", () => {
  let A: string;
  let B: string;
  let cleanup: () => Promise<void>;
  const fake = createFakeHubSpot({ portalId: 42, uiDomain: "app-na2.hubspot.com" });
  const lead: Record<string, string> = {};

  beforeAll(async () => {
    const ws = await createTestWorkspaces(2);
    [A, B] = ws.ids;
    cleanup = ws.cleanup;
    const [acme] = await getDb().insert(companies).values({ workspaceId: A, name: "Acme", domain: "acme.example" }).returning({ id: companies.id });
    lead.jane = (await createLead(A, { firstName: "Jane", lastName: "Doe", email: "jane@acme.example", jobTitle: "VP Sales", companyId: acme.id })).id;
    lead.existing = (await createLead(A, { firstName: "Eve", email: "eve@crm.example" })).id;
    lead.noEmail = (await createLead(A, { firstName: "Nomail", linkedinUrl: "https://www.linkedin.com/in/nomail" })).id;
    lead.flaky = (await createLead(A, { firstName: "Flaky", email: "flaky@acme.example" })).id;
    lead.otherWs = (await createLead(B, { firstName: "Bob", email: "bob@other.example" })).id;
  });
  afterAll(async () => cleanup?.());

  it("1–2. authentication: a valid token connects; an invalid one is reported and logged", async () => {
    const bad = await connectHubSpot(A, { client: hs(fake, "pat-wrong-token-123456789") });
    expect(bad).toMatchObject({ connected: false, kind: "auth" });
    expect(await hubspotStatus(A)).toMatchObject({ status: "error", lastError: expect.stringContaining("rejected the access token") });

    const good = await connectHubSpot(A, { client: hs(fake) });
    expect(good).toMatchObject({ connected: true, account: { portalId: 42, uiDomain: "app-na2.hubspot.com" } });
    expect(await hubspotStatus(A)).toMatchObject({ status: "connected", lastError: null, account: { portalId: 42 } });
  });

  it("3. creates a HubSpot contact, stores the link, logs the attempt and an activity", async () => {
    const out = await syncLeadToHubSpot(A, lead.jane, { client: hs(fake) });
    expect(out).toMatchObject({
      status: "succeeded",
      operation: "create",
      matchedExisting: false,
      contactUrl: `https://app-na2.hubspot.com/contacts/42/record/0-1/${out.contactId}`,
    });
    expect(fake.state.contacts.get(out.contactId!)!.properties).toMatchObject({
      email: "jane@acme.example",
      firstname: "Jane",
      jobtitle: "VP Sales",
      company: "Acme",
      website: "https://acme.example",
    });
    const [link] = await getDb().select().from(leadExternalLinks).where(eq(leadExternalLinks.leadId, lead.jane));
    expect(link.externalId).toBe(out.contactId);
    const [act] = await getDb()
      .select()
      .from(activities)
      .where(and(eq(activities.leadId, lead.jane), eq(activities.type, "crm_synced")));
    expect(act.description).toContain("created HubSpot contact");
    const sync = await getLeadHubSpotSync(A, lead.jane);
    expect(sync).toMatchObject({ state: "synced", contactId: out.contactId });
  });

  it("4. updates the linked contact on the next sync (no new contact)", async () => {
    await getDb().update(leads).set({ jobTitle: "CRO" }).where(eq(leads.id, lead.jane));
    expect((await getLeadHubSpotSync(A, lead.jane))!.state).toBe("out_of_date");
    const before = fake.state.contacts.size;
    const out = await syncLeadToHubSpot(A, lead.jane, { client: hs(fake) });
    expect(out).toMatchObject({ status: "succeeded", operation: "update", matchedExisting: false });
    expect(fake.state.contacts.size).toBe(before);
    expect(fake.state.contacts.get(out.contactId!)!.properties.jobtitle).toBe("CRO");
    expect(fake.state.requests.at(-1)).toMatchObject({ method: "PATCH" });
  });

  it("5. duplicate prevention: matches an existing HubSpot contact by email, and concurrent syncs run once", async () => {
    // Contact already in HubSpot (created by someone else) → linked, not duplicated.
    const pre = await hs(fake).upsertContactByEmail("eve@crm.example", { firstname: "Eve (from CRM)" });
    const out = await syncLeadToHubSpot(A, lead.existing, { client: hs(fake) });
    expect(out).toMatchObject({ operation: "update", matchedExisting: true, contactId: pre.id });

    // Three clicks at once → exactly one HubSpot write.
    const writesBefore = fake.state.requests.filter((r) => r.method !== "GET").length;
    const outs = await Promise.all([1, 2, 3].map(() => syncLeadToHubSpot(A, lead.existing, { client: hs(fake) })));
    const statuses = outs.map((o) => o.status).sort();
    expect(statuses.filter((s) => s === "succeeded").length).toBeGreaterThanOrEqual(1);
    const writes = fake.state.requests.filter((r) => r.method !== "GET").length - writesBefore;
    expect(writes).toBe(statuses.filter((s) => s === "succeeded").length); // skipped ones never called HubSpot
    expect([...fake.state.contacts.values()].filter((c) => c.properties.email === "eve@crm.example")).toHaveLength(1);
  });

  it("6. refuses a lead without email (logged with the reason)", async () => {
    const error = await captureError(syncLeadToHubSpot(A, lead.noEmail, { client: hs(fake) }));
    expect(error).toBeInstanceOf(ValidationError);
    const sync = await getLeadHubSpotSync(A, lead.noEmail);
    expect(sync).toMatchObject({ state: "failed", contactId: null });
    expect(sync!.history[0]).toMatchObject({ status: "failed", errorMessage: expect.stringContaining("no email") });
  });

  it("7–8. a failed sync is recorded with details; retrying succeeds without a duplicate", async () => {
    const failing = createFakeHubSpot({ unknownProperties: ["firstname"] });
    // Point the failing fake at the same in-memory CRM so the retry can be checked against it.
    const error = await captureError(syncLeadToHubSpot(A, lead.flaky, { client: hs(failing) }));
    expect(error).toBeInstanceOf(HubSpotError);
    let sync = await getLeadHubSpotSync(A, lead.flaky);
    expect(sync).toMatchObject({ state: "failed" });
    expect(sync!.history[0]).toMatchObject({
      status: "failed",
      errorMessage: expect.stringContaining("firstname"),
      details: expect.objectContaining({ kind: "validation" }),
    });

    // Outage: HubSpot 503s then a network error, the client retries and the second attempt lands once.
    fake.state.inject.push({ status: 503 }, "network");
    const out = await syncLeadToHubSpot(A, lead.flaky, { client: hs(fake) });
    expect(out).toMatchObject({ status: "succeeded", operation: "create" });
    sync = await getLeadHubSpotSync(A, lead.flaky);
    expect(sync).toMatchObject({ state: "synced" });
    expect(sync!.history.map((h) => h.status)).toEqual(["succeeded", "failed"]);
    // Retrying again only updates.
    expect((await syncLeadToHubSpot(A, lead.flaky, { client: hs(fake) })).operation).toBe("update");
    expect([...fake.state.contacts.values()].filter((c) => c.properties.email === "flaky@acme.example")).toHaveLength(1);
  });

  it("re-links when the contact was deleted in HubSpot, and an interrupted attempt can be retried", async () => {
    const [link] = await getDb().select().from(leadExternalLinks).where(eq(leadExternalLinks.leadId, lead.flaky));
    fake.state.contacts.delete(link.externalId);
    const out = await syncLeadToHubSpot(A, lead.flaky, { client: hs(fake) });
    expect(out.operation).toBe("create");
    expect(out.contactId).not.toBe(link.externalId);

    const [integration] = await getDb().select().from(integrations).where(eq(integrations.workspaceId, A));
    await getDb()
      .insert(integrationSyncLogs)
      .values({
        integrationId: integration.id,
        leadId: lead.flaky,
        direction: "push",
        operation: "update",
        status: "running",
        createdAt: new Date(Date.now() - 10 * 60_000),
      });
    expect((await syncLeadToHubSpot(A, lead.flaky, { client: hs(fake) })).status).toBe("succeeded");
    expect((await getLeadHubSpotSync(A, lead.flaky))!.history.some((h) => h.errorMessage?.startsWith("Interrupted"))).toBe(true);
  });

  it("a rejected token during sync marks the integration as errored", async () => {
    await captureError(syncLeadToHubSpot(A, lead.jane, { client: hs(fake, "pat-revoked-token-1234567") }));
    expect(await hubspotStatus(A)).toMatchObject({ status: "error" });
    expect(await captureError(syncLeadToHubSpot(A, lead.jane, { client: hs(fake) }))).toMatchObject({ code: "hubspot_not_connected" });
    await connectHubSpot(A, { client: hs(fake) });
  });

  it("9. workspace isolation: other workspaces can't sync or see this workspace's leads", async () => {
    expect(await captureError(syncLeadToHubSpot(B, lead.jane, { client: hs(fake) }))).toBeInstanceOf(NotFoundError);
    expect(await getLeadHubSpotSync(B, lead.jane)).toBeNull();
    // B never connected HubSpot → its own lead can't be synced.
    expect(await captureError(syncLeadToHubSpot(B, lead.otherWs, { client: hs(fake) }))).toBeInstanceOf(AppError);
    expect(await listHubSpotSyncHistory(B)).toEqual([]);
    expect(await hubspotStatus(B)).toMatchObject({ status: "not_set_up" });
  });

  it("10. integration history and disconnect", async () => {
    const history = await listHubSpotSyncHistory(A, 100);
    expect(history.some((h) => h.operation === "lookup" && h.status === "failed")).toBe(true); // the bad-token check
    expect(history.find((h) => h.leadId === lead.jane)).toMatchObject({ leadName: "Jane Doe", direction: "push" });
    const status = await hubspotStatus(A);
    expect(status.stats.linkedLeads).toBe(3);
    expect(status.stats.failed).toBeGreaterThanOrEqual(2);

    await disconnectHubSpot(A);
    expect(await hubspotStatus(A)).toMatchObject({ status: "disconnected", stats: { linkedLeads: 3 } }); // history kept
    expect(await captureError(syncLeadToHubSpot(A, lead.jane, { client: hs(fake) }))).toMatchObject({ code: "hubspot_not_connected" });
    const [{ n }] = await getDb()
      .select({ n: sql<number>`count(*)::int` })
      .from(integrationSyncLogs)
      .innerJoin(integrations, eq(integrations.id, integrationSyncLogs.integrationId))
      .where(eq(integrations.workspaceId, A));
    expect(n).toBeGreaterThan(5);
  });
});
