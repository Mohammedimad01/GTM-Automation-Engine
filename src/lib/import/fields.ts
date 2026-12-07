/** Fields a CSV column can be mapped to, and automatic header matching. */

export const IMPORT_FIELDS = [
  { key: "email", label: "Email", group: "Lead", identity: true },
  { key: "firstName", label: "First name", group: "Lead", identity: true },
  { key: "lastName", label: "Last name", group: "Lead", identity: true },
  { key: "fullName", label: "Full name", group: "Lead", identity: true },
  { key: "linkedinUrl", label: "LinkedIn URL", group: "Lead", identity: true },
  { key: "jobTitle", label: "Job title", group: "Lead" },
  { key: "seniority", label: "Seniority", group: "Lead" },
  { key: "phone", label: "Phone", group: "Lead" },
  { key: "city", label: "City", group: "Lead" },
  { key: "country", label: "Country", group: "Lead" },
  { key: "status", label: "Status", group: "Lead" },
  { key: "notes", label: "Notes", group: "Lead" },
  { key: "companyName", label: "Company name", group: "Company" },
  { key: "companyDomain", label: "Company domain", group: "Company" },
  { key: "companyWebsite", label: "Company website", group: "Company" },
  { key: "companyIndustry", label: "Industry", group: "Company" },
  { key: "companyEmployees", label: "Employee count", group: "Company" },
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number]["key"];
export const IMPORT_FIELD_KEYS = IMPORT_FIELDS.map((f) => f.key) as [ImportField, ...ImportField[]];
export const IDENTITY_FIELDS = IMPORT_FIELDS.filter((f) => "identity" in f && f.identity).map((f) => f.key);

/** field → CSV column index */
export type ColumnMapping = Partial<Record<ImportField, number>>;

const aliases: Record<ImportField, string[]> = {
  email: ["email", "emailaddress", "workemail", "businessemail", "mail", "e-mail"],
  firstName: ["firstname", "first", "givenname", "fname"],
  lastName: ["lastname", "last", "surname", "familyname", "lname"],
  fullName: ["name", "fullname", "contactname", "leadname", "contact"],
  linkedinUrl: ["linkedin", "linkedinurl", "linkedinprofile", "personlinkedinurl", "linkedinprofileurl"],
  jobTitle: ["title", "jobtitle", "position", "role", "job"],
  seniority: ["seniority", "level"],
  phone: ["phone", "phonenumber", "mobile", "mobilephone", "telephone", "directphone"],
  city: ["city", "town"],
  country: ["country", "countryname"],
  status: ["status", "leadstatus", "stage"],
  notes: ["notes", "note", "comments", "comment"],
  companyName: ["company", "companyname", "organization", "organisation", "account", "accountname", "employer"],
  companyDomain: ["domain", "companydomain", "emaildomain"],
  companyWebsite: ["website", "companywebsite", "url", "companyurl", "web"],
  companyIndustry: ["industry", "companyindustry", "sector", "vertical"],
  companyEmployees: ["employees", "employeecount", "numberofemployees", "companysize", "headcount", "noofemployees"],
};

const normalizeHeader = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Map CSV headers to fields by common names ("E-mail", "Job Title", "Company Name"…). Each column is used once. */
export function autoMapColumns(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<number>();
  const normalized = headers.map(normalizeHeader);
  for (const field of IMPORT_FIELD_KEYS) {
    const wanted = aliases[field].map(normalizeHeader);
    const index = normalized.findIndex((h, i) => !used.has(i) && wanted.includes(h));
    if (index >= 0) {
      mapping[field] = index;
      used.add(index);
    }
  }
  // Prefer explicit first/last names over a "Name" column.
  if (mapping.fullName !== undefined && mapping.firstName !== undefined && mapping.lastName !== undefined) delete mapping.fullName;
  return mapping;
}

/** Problems that block validation (shown on the mapping step). */
export function mappingProblems(mapping: ColumnMapping, columnCount: number): string[] {
  const problems: string[] = [];
  const entries = Object.entries(mapping).filter(([, v]) => v !== undefined) as [ImportField, number][];
  if (!entries.some(([field]) => IDENTITY_FIELDS.includes(field as (typeof IDENTITY_FIELDS)[number]))) {
    problems.push("Map at least one of: Email, First name, Last name, Full name or LinkedIn URL.");
  }
  const seen = new Map<number, ImportField>();
  for (const [field, index] of entries) {
    if (index < 0 || index >= columnCount) problems.push(`"${field}" points to a column that doesn't exist.`);
    if (seen.has(index)) problems.push("Each CSV column can only be mapped to one field.");
    seen.set(index, field);
  }
  return [...new Set(problems)];
}
