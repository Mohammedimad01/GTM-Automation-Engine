import "server-only";

/** Errors with an HTTP meaning. Anything else is treated as an unexpected 500. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export class NotFoundError extends AppError {
  constructor(what: string) {
    super(404, "not_found", `${what} not found`);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, fields?: Record<string, string>) {
    super(409, "conflict", message, fields);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, fields?: Record<string, string>) {
    super(422, "validation_error", message, fields);
  }
}

export class WorkspaceNotConfiguredError extends AppError {
  constructor() {
    super(503, "workspace_not_configured", 'No workspace found. Run "npm run db:seed" to create the default workspace.');
  }
}

type PgErrorInfo = { code: string; constraint?: string };

/** Find the Postgres error (SQLSTATE code + constraint) inside Drizzle/Neon error wrappers. */
export function getPgError(error: unknown): PgErrorInfo | null {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    const e = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code)) {
      return { code: e.code, constraint: typeof e.constraint === "string" ? e.constraint : undefined };
    }
    current = e.cause;
  }
  return null;
}

/** Human-readable messages for our named constraints (see src/db/schema). */
const constraintMessages: Record<string, { message: string; field: string }> = {
  leads_workspace_email_uq: { message: "A lead with this email already exists in this workspace", field: "email" },
  companies_workspace_domain_uq: { message: "A company with this domain already exists in this workspace", field: "domain" },
  leads_identity_chk: { message: "Provide at least an email, LinkedIn URL, first name or last name", field: "_form" },
  leads_icp_score_chk: { message: "ICP score must be between 0 and 100", field: "icpScore" },
  companies_employee_count_chk: { message: "Employee count can't be negative", field: "employeeCount" },
  icp_profiles_workspace_name_uq: { message: "An ICP profile with this name already exists", field: "name" },
  icp_profiles_one_active_uq: { message: "Another ICP profile was activated at the same time. Refresh and try again.", field: "_form" },
  icp_profiles_employee_range_chk: { message: "Maximum employees must be greater than or equal to the minimum", field: "maxEmployees" },
  outreach_drafts_approval_chk: { message: "A draft can only be approved or sent with an approval record", field: "_form" },
};

/** Translate known database errors into AppErrors; returns null for anything unexpected. */
export function fromDatabaseError(error: unknown): AppError | null {
  const pg = getPgError(error);
  if (!pg) return null;
  const known = pg.constraint ? constraintMessages[pg.constraint] : undefined;
  switch (pg.code) {
    case "23505": // unique_violation
      return new ConflictError(known?.message ?? "This record already exists", known ? { [known.field]: known.message } : undefined);
    case "23514": // check_violation
      return new ValidationError(known?.message ?? "The data violates a database rule", known ? { [known.field]: known.message } : undefined);
    case "23503": // foreign_key_violation
      return new ConflictError("A related record no longer exists. Refresh and try again.");
    case "22P02": // invalid_text_representation (e.g. malformed uuid)
      return new ValidationError("Invalid input");
    default:
      return null;
  }
}
