import type { NextRequest } from "next/server";

import { CSV_LIMITS, CsvParseError, parseCsv } from "@/lib/csv";
import { mappingProblems } from "@/lib/import/fields";
import { importRequestSchema } from "@/lib/validation/import";
import { AppError, ValidationError } from "@/server/errors";
import { handle, ok } from "@/server/http";
import { importLeadsCsv } from "@/server/import";
import { getCurrentWorkspace } from "@/server/workspace";

/**
 * POST /api/import/csv  (multipart/form-data)
 *   file               the .csv file (max 5 MB, 5,000 rows)
 *   mapping            JSON: { "email": 0, "firstName": 1, ... } (field → column index)
 *   duplicateStrategy  "skip" (default) | "update"
 *   dryRun             "true" (default): validate + preview only | "false": save
 *
 * The server re-parses and re-validates the file itself; the browser preview is never trusted.
 */
export const POST = handle(async (request: NextRequest) => {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new AppError(400, "invalid_request", "Send the file as multipart/form-data");
  }

  const file = form.get("file");
  if (!(file instanceof File)) throw new ValidationError("Choose a CSV file to upload", { file: "Choose a CSV file to upload" });
  // The MIME type is client-declared and varies by OS/browser (often application/octet-stream),
  // so the real checks are the extension and successfully parsing the content as CSV text.
  if (!file.name.toLowerCase().endsWith(".csv")) {
    throw new ValidationError("Only .csv files are supported", { file: "Only .csv files are supported" });
  }
  if (file.size > CSV_LIMITS.maxBytes) throw new ValidationError("The file is larger than 5 MB", { file: "The file is larger than 5 MB" });

  const params = importRequestSchema.parse({
    mapping: form.get("mapping") ?? undefined,
    duplicateStrategy: form.get("duplicateStrategy") ?? undefined,
    dryRun: form.get("dryRun") ?? undefined,
  });

  let csv;
  try {
    csv = parseCsv(await file.text());
  } catch (error) {
    if (error instanceof CsvParseError) throw new ValidationError(error.message, { file: error.message });
    throw error;
  }

  const problems = mappingProblems(params.mapping, csv.headers.length);
  if (problems.length > 0) throw new ValidationError(problems[0], { mapping: problems.join(" ") });

  const workspace = await getCurrentWorkspace();
  const result = await importLeadsCsv(workspace.id, {
    csv,
    mapping: params.mapping,
    strategy: params.duplicateStrategy,
    fileName: file.name.slice(0, 200),
    dryRun: params.dryRun,
  });
  return ok(result, { status: result.committed ? 201 : 200 });
});
