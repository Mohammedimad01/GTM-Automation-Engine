/**
 * HubSpot contact mapping and sync-state rules, shared by server and UI (no secrets here).
 * API version: HubSpot's date-based "2026-09" (current; supported 18 months from GA).
 */

export const HUBSPOT_API_VERSION = "2026-09";
/** Private app scopes the integration needs. */
export const HUBSPOT_REQUIRED_SCOPES = ["crm.objects.contacts.read", "crm.objects.contacts.write"] as const;

/** GTM lead field → HubSpot contact property (standard properties, confirmed to exist in the connected portal). */
export const HUBSPOT_CONTACT_MAPPING = {
  email: "email",
  firstName: "firstname",
  lastName: "lastname",
  jobTitle: "jobtitle",
  phone: "phone",
  city: "city",
  country: "country",
  linkedinUrl: "hs_linkedin_url",
  companyName: "company",
  companyWebsite: "website",
} as const;
export type HubSpotMappedField = keyof typeof HUBSPOT_CONTACT_MAPPING;

export const HUBSPOT_FIELD_LABELS: Record<HubSpotMappedField, string> = {
  email: "Email",
  firstName: "First name",
  lastName: "Last name",
  jobTitle: "Job title",
  phone: "Phone",
  city: "City",
  country: "Country",
  linkedinUrl: "LinkedIn URL",
  companyName: "Company name",
  companyWebsite: "Company website",
};

export type SyncableLead = {
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  jobTitle: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  linkedinUrl: string | null;
  company: { name: string; website?: string | null; domain?: string | null } | null;
};

/** Values of a lead in GTM terms (empty values left out). */
export function leadSyncValues(lead: SyncableLead): Partial<Record<HubSpotMappedField, string>> {
  const website = lead.company?.website ?? (lead.company?.domain ? `https://${lead.company.domain}` : null);
  const values: Record<HubSpotMappedField, string | null | undefined> = {
    email: lead.email,
    firstName: lead.firstName,
    lastName: lead.lastName,
    jobTitle: lead.jobTitle,
    phone: lead.phone,
    city: lead.city,
    country: lead.country,
    linkedinUrl: lead.linkedinUrl,
    companyName: lead.company?.name,
    companyWebsite: website,
  };
  return Object.fromEntries(Object.entries(values).filter(([, v]) => typeof v === "string" && v.trim() !== "")) as Partial<Record<HubSpotMappedField, string>>;
}

/**
 * HubSpot properties to send. Empty GTM values are NOT sent, so a sync never
 * erases data someone entered in HubSpot.
 */
export function mapLeadToContactProperties(lead: SyncableLead): Record<string, string> {
  const values = leadSyncValues(lead);
  return Object.fromEntries(Object.entries(values).map(([field, value]) => [HUBSPOT_CONTACT_MAPPING[field as HubSpotMappedField], value!.trim()]));
}

export function hubspotContactUrl(account: { uiDomain: string; portalId: number | string } | null, contactId: string): string | null {
  if (!account || !/^[a-z0-9.-]+\.hubspot\.com$/i.test(account.uiDomain)) return null;
  return `https://${account.uiDomain}/contacts/${account.portalId}/record/0-1/${encodeURIComponent(contactId)}`;
}

export type LeadSyncState = "not_synced" | "in_progress" | "synced" | "out_of_date" | "failed";

/** Sync state shown on the lead page. */
export function leadSyncState(input: { linkedAt: Date | null; lastAttempt: { status: string; createdAt: Date } | null; leadUpdatedAt: Date }): LeadSyncState {
  const { linkedAt, lastAttempt, leadUpdatedAt } = input;
  if (lastAttempt?.status === "running" || lastAttempt?.status === "pending") return "in_progress";
  if (lastAttempt?.status === "failed") return "failed";
  if (!linkedAt) return "not_synced";
  // Both timestamps come from the database clock, so a strict comparison is safe.
  return leadUpdatedAt.getTime() > linkedAt.getTime() ? "out_of_date" : "synced";
}

export const LEAD_SYNC_STATE_LABELS: Record<LeadSyncState, string> = {
  not_synced: "Not synced",
  in_progress: "Syncing…",
  synced: "Synced",
  out_of_date: "Changed since last sync",
  failed: "Last sync failed",
};
