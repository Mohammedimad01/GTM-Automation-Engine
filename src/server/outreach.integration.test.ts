// @vitest-environment node
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/db";
import { activities, companies, outreachDrafts, users } from "@/db/schema";
import { outreachGenerateSchema } from "@/lib/outreach";
import type { AiProvider, CompletionRequest } from "@/server/ai/types";
import { ConflictError, NotFoundError } from "@/server/errors";
import { createLead } from "@/server/leads";
import { approveDraft, generateDraft, getDraft, listDrafts, rejectDraft, updateDraft } from "@/server/outreach";
import { captureError, createTestWorkspaces } from "@/test/db-fixtures";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.DATABASE_URL;

function scripted(outputs: object[]): AiProvider & { requests: CompletionRequest[] } {
  const requests: CompletionRequest[] = [];
  return {
    name: "gemini",
    model: "scripted-test-model",
    requests,
    async complete(req) {
      requests.push(req);
      return { text: JSON.stringify(outputs.shift()), model: "scripted-test-model", usage: { inputTokens: 50, outputTokens: 60, totalTokens: 110 } };
    },
  };
}

const email = (subject: string) => ({
  subject,
  body: "Hi Vera,\n\nAs VP Sales at Acme, you may be scaling outbound. [Your company] helps teams route leads faster.\n\nOpen to a 15-minute call?\n\n[Your name]",
  personalizationPoints: ["Job title: VP Sales", "Company: Acme"],
});
const gen = (x: Record<string, unknown>) => outreachGenerateSchema.parse(x);

describe.skipIf(!enabled)("outreach drafts (integration, mocked AI)", () => {
  let A: string;
  let B: string;
  let ownerId: string;
  let cleanup: () => Promise<void>;
  let leadId: string;

  beforeAll(async () => {
    const ws = await createTestWorkspaces(2);
    [A, B] = ws.ids;
    cleanup = ws.cleanup;
    const [co] = await getDb().insert(companies).values({ workspaceId: A, name: "Acme", industry: "Software", description: "Logistics SaaS" }).returning({ id: companies.id });
    leadId = (await createLead(A, { firstName: "Vera", email: "vera@acme.example", jobTitle: "VP Sales", companyId: co.id })).id;
    const [u] = await getDb().select({ id: users.id }).from(users).where(eq(users.email, (await getDb().select({ e: users.email }).from(users).limit(1))[0].e));
    ownerId = u.id;
  });
  afterAll(async () => cleanup?.());

  it("generates a draft (status draft, v1) from facts on record and logs it", async () => {
    const ai = scripted([email("Faster lead routing at Acme")]);
    const draft = await generateDraft(A, leadId, gen({ channel: "email", offering: "lead routing automation" }), { providers: [ai] });
    expect(draft).toMatchObject({ channel: "email", status: "draft", version: 1, subject: "Faster lead routing at Acme", provider: "gemini" });
    expect(ai.requests[0].prompt).toContain('"jobTitle": "VP Sales"');
    expect(ai.requests[0].prompt).not.toContain("vera@acme.example"); // email address not sent to AI
    const [act] = await getDb().select().from(activities).where(and(eq(activities.leadId, leadId), eq(activities.type, "outreach_draft_generated")));
    expect(act.metadata).toMatchObject({ draftId: draft.id, personalizationPoints: ["Job title: VP Sales", "Company: Acme"], usage: { totalTokens: 110 } });
  });

  it("regenerating creates a new version and keeps the previous one", async () => {
    await generateDraft(A, leadId, gen({ channel: "email" }), { providers: [scripted([email("Second take")])] });
    const drafts = await listDrafts(A, { leadId });
    expect(drafts.map((d) => [d.version, d.subject])).toEqual([
      [2, "Second take"],
      [1, "Faster lead routing at Acme"],
    ]);
  });

  it("rejects AI output that breaks channel rules (LinkedIn > 300 chars) and saves nothing", async () => {
    const tooLong = { subject: null, body: "x".repeat(400), personalizationPoints: [] };
    const before = (await listDrafts(A, { leadId })).length;
    expect(await captureError(generateDraft(A, leadId, gen({ channel: "linkedin_connection" }), { providers: [scripted([tooLong, tooLong])] }))).toMatchObject({
      kind: "invalid_output",
    });
    expect((await listDrafts(A, { leadId })).length).toBe(before);
  });

  it("supports edit → approve → edit (approval reset) → approve → reject", async () => {
    const [latest] = await listDrafts(A, { leadId });
    const edited = await updateDraft(A, latest.id, { body: "Hi Vera, edited by a human. [Your name]" });
    expect(edited).toMatchObject({ status: "draft", body: "Hi Vera, edited by a human. [Your name]" });

    const approved = await approveDraft(A, latest.id, ownerId);
    expect(approved.status).toBe("approved");
    expect(approved.approvedAt).not.toBeNull();
    expect(approved.approvedById).toBe(ownerId);

    // Editing approved text means the approval no longer covers it.
    const reEdited = await updateDraft(A, latest.id, { subject: "New subject" });
    expect(reEdited).toMatchObject({ status: "draft", approvedAt: null, approvedById: null, subject: "New subject" });

    await approveDraft(A, latest.id, ownerId);
    const rejected = await rejectDraft(A, latest.id, ownerId);
    expect(rejected).toMatchObject({ status: "rejected", approvedAt: null });
  });

  it("the database itself refuses an approved status without an approval record", async () => {
    const [d] = await listDrafts(A, { leadId });
    const error = await captureError(getDb().update(outreachDrafts).set({ status: "approved", approvedAt: null }).where(eq(outreachDrafts.id, d.id)));
    expect(error).toBeTruthy();
  });

  it("sent drafts are immutable", async () => {
    const [d] = await listDrafts(A, { leadId });
    await getDb().update(outreachDrafts).set({ status: "sent", approvedAt: new Date(), sentAt: new Date() }).where(eq(outreachDrafts.id, d.id));
    expect(await captureError(updateDraft(A, d.id, { body: "changed" }))).toBeInstanceOf(ConflictError);
  });

  it("isolates workspaces", async () => {
    const [d] = await listDrafts(A, { leadId });
    expect(await getDraft(B, d.id)).toBeNull();
    expect(await listDrafts(B)).toEqual([]);
    expect(await captureError(approveDraft(B, d.id, ownerId))).toBeInstanceOf(NotFoundError);
    expect(await captureError(generateDraft(B, leadId, gen({ channel: "email" }), { providers: [scripted([email("x")])] }))).toBeInstanceOf(NotFoundError);
  });
});
