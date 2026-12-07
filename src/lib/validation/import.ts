import { z } from "zod";

import { IMPORT_FIELD_KEYS } from "@/lib/import/fields";
import { DUPLICATE_STRATEGIES } from "@/lib/import/types";

/** Form fields sent with the file upload (multipart/form-data). */
export const importRequestSchema = z.object({
  mapping: z
    .string({ error: "Column mapping is required" })
    .transform((s, ctx) => {
      try {
        return JSON.parse(s) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "Column mapping must be valid JSON" });
        return z.NEVER;
      }
    })
    .pipe(z.partialRecord(z.enum(IMPORT_FIELD_KEYS), z.number().int().min(0))),
  duplicateStrategy: z.enum(DUPLICATE_STRATEGIES).default("skip"),
  dryRun: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
});
