/** Shapes shared by the import API and the import wizard UI. */

export const DUPLICATE_STRATEGIES = ["skip", "update"] as const;
export type DuplicateStrategy = (typeof DUPLICATE_STRATEGIES)[number];

export type RowAction = "create" | "update" | "skip_existing" | "skip_duplicate" | "invalid";

export type ImportRowResult = {
  rowNumber: number;
  action: RowAction;
  name: string;
  email: string | null;
  company: string | null;
  errors: string[];
  warnings: string[];
  /** For skip_duplicate: the earlier row with the same email/LinkedIn. */
  duplicateOfRow?: number;
};

export type ImportSummary = {
  totalRows: number;
  toCreate: number;
  toUpdate: number;
  skippedExisting: number;
  skippedDuplicates: number;
  invalid: number;
  withWarnings: number;
  companiesToCreate: number;
  companiesMatched: number;
};

export type ImportResponse = {
  committed: boolean;
  fileName: string;
  summary: ImportSummary;
  rows: ImportRowResult[];
};
