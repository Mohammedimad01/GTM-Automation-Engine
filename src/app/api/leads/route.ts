import { after, connection, type NextRequest } from "next/server";

import { getServerEnv } from "@/lib/env";
import { redactSecrets } from "@/lib/redact";

import { leadCreateSchema, leadListQuerySchema } from "@/lib/validation/leads";
import { handle, ok, readJson, searchParamsObject } from "@/server/http";
import { automationConfig, triggerWorkflow } from "@/server/automation/runs";
import { createLead, listLeads } from "@/server/leads";
import { getCurrentWorkspace } from "@/server/workspace";

/**
 * GET /api/leads?search=&status=&score=&companyId=&sort=&page=&pageSize=
 * Lists leads in the current workspace.
 */
export const GET = handle(async (request: NextRequest) => {
  await connection();
  const query = leadListQuerySchema.parse(searchParamsObject(request.nextUrl.searchParams));
  const workspace = await getCurrentWorkspace();
  const { items, total, page, pageSize } = await listLeads(workspace.id, query);
  return ok(items, { extra: { pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } } });
});

/**
 * POST /api/leads: create a lead (201).
 * With N8N_AUTO_QUALIFY=true and n8n configured, the lead is sent to the n8n
 * qualification workflow after the response (idempotency key: lead-created:<id>).
 */
export const POST = handle(async (request: NextRequest) => {
  const input = await readJson(request, leadCreateSchema);
  const workspace = await getCurrentWorkspace();
  const lead = await createLead(workspace.id, input);
  if (getServerEnv().N8N_AUTO_QUALIFY && automationConfig().configured) {
    after(async () => {
      try {
        await triggerWorkflow(workspace.id, "lead_qualification", { leadId: lead.id, idempotencyKey: `lead-created:${lead.id}` });
      } catch (error) {
        console.error(`[automation] auto-qualify trigger failed for lead ${lead.id}: ${redactSecrets(error instanceof Error ? error.message : String(error))}`);
      }
    });
  }
  return ok(lead, { status: 201 });
});
