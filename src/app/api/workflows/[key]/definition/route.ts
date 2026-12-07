import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import leadQualification from "../../../../../../n8n/lead-qualification.workflow.json";
import outreachGeneration from "../../../../../../n8n/outreach-generation.workflow.json";
import { AppError } from "@/server/errors";
import { handle } from "@/server/http";

const files = {
  lead_qualification: { json: leadQualification, name: "lead-qualification.workflow.json" },
  outreach_generation: { json: outreachGeneration, name: "outreach-generation.workflow.json" },
} as const;

/** GET /api/workflows/:key/definition: download the importable n8n workflow JSON (contains no secrets). */
export const GET = handle(async (_r: NextRequest, ctx: RouteContext<"/api/workflows/[key]/definition">) => {
  const file = files[(await ctx.params).key as keyof typeof files];
  if (!file) throw new AppError(404, "not_found", "Workflow not found");
  return new NextResponse(JSON.stringify(file.json, null, 2), {
    headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${file.name}"` },
  });
});
