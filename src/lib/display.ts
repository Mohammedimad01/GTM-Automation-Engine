import { fullName } from "@/lib/normalize";

type LeadNameFields = { firstName: string | null; lastName: string | null; email: string | null; linkedinUrl?: string | null };

/** Best available human label for a lead (leads may have only an email or LinkedIn URL). */
export function leadDisplayName(lead: LeadNameFields): string {
  return fullName(lead.firstName, lead.lastName) || lead.email || lead.linkedinUrl || "Unnamed lead";
}
