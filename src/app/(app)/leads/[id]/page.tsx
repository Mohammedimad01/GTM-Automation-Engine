import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Building2, Mail, MapPin, Phone, Sparkles } from "lucide-react";
import { z } from "zod";

import { OwnerOnly, ReadOnlyHint } from "@/components/auth/owner-context";
import { EnrichLeadButton } from "@/components/clay/enrich-lead-button";
import { HubSpotSyncHistory } from "@/components/hubspot/sync-history";
import { LeadHubSpotSync, OpenInHubSpot } from "@/components/hubspot/lead-hubspot-sync";
import { LeadActions } from "@/components/leads/lead-actions";
import { ActivityList } from "@/components/shared/activity-list";
import { FitBadge, LeadStatusBadge, ScoreBadge } from "@/components/shared/badges";
import { LocalTime } from "@/components/shared/local-time";
import { DraftsList } from "@/components/outreach/drafts-list";
import { OutreachGenerator } from "@/components/outreach/outreach-generator";
import { QualificationPanel } from "@/components/qualification/qualification-panel";
import { QualifyButton } from "@/components/qualification/qualify-button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { leadDisplayName } from "@/lib/display";
import { CLAY_COMPANY_CREDIT_ESTIMATE } from "@/lib/clay";
import { leadSourceLabels } from "@/lib/domain";
import { HUBSPOT_CONTACT_MAPPING, HUBSPOT_FIELD_LABELS, LEAD_SYNC_STATE_LABELS, type HubSpotMappedField } from "@/lib/hubspot";
import { getServerEnv } from "@/lib/env";
import { listActivities } from "@/server/activities";
import { isOwner } from "@/server/auth";
import { previewQualificationEnrichment } from "@/server/clay/enrichment";
import { personInputs, refreshOpenPersonEnrichment } from "@/server/clay/person";
import { availableProviders } from "@/server/ai";
import { listCompanyOptions } from "@/server/companies";
import { getActiveIcp } from "@/server/icp";
import { getLead } from "@/server/leads";
import { getLeadHubSpotSync, hubspotSyncPreview } from "@/server/hubspot/sync";
import { listDrafts } from "@/server/outreach";
import { listQualifications } from "@/server/qualification";
import { getCurrentWorkspace } from "@/server/workspace";

export const metadata = { title: "Lead" };

export default function LeadPage({ params }: PageProps<"/leads/[id]">) {
  return (
    <div className="flex flex-col gap-6">
      <Link href="/leads" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Leads
      </Link>
      <Suspense fallback={<DetailSkeleton />}>
        <LeadDetail params={params} />
      </Suspense>
    </div>
  );
}

async function LeadDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const workspace = await getCurrentWorkspace();
  const clayConfigured = !!getServerEnv().CLAY_API_KEY;
  // Apply any Clay person-enrichment result that arrived after its request returned.
  // Applying a finished Clay person run calls Clay: only for the owner.
  if (clayConfigured && (await isOwner())) await refreshOpenPersonEnrichment(workspace.id, id).catch(() => undefined);
  const lead = await getLead(workspace.id, id);
  if (!lead) notFound();
  const [activity, companies, qualifications, activeIcp, drafts, hubspot, hubspotProperties] = await Promise.all([
    listActivities(workspace.id, { leadId: id, limit: 20 }),
    listCompanyOptions(workspace.id),
    listQualifications(workspace.id, id),
    getActiveIcp(workspace.id),
    listDrafts(workspace.id, { leadId: id }),
    getLeadHubSpotSync(workspace.id, id),
    hubspotSyncPreview(workspace.id, id),
  ]);
  const propertyToField = Object.fromEntries(Object.entries(HUBSPOT_CONTACT_MAPPING).map(([f, p]) => [p, f as HubSpotMappedField]));
  const hubspotPreview = Object.entries(hubspotProperties).map(([property, value]) => ({
    property,
    value,
    label: HUBSPOT_FIELD_LABELS[propertyToField[property]] ?? property,
  }));
  const providers = availableProviders();
  const env = getServerEnv();
  const defaultProvider = env.AI_PROVIDER;
  const enrichGate = lead.companyId && activeIcp ? await previewQualificationEnrichment(workspace.id, lead.companyId, activeIcp) : null;
  const enrichOffer = enrichGate
    ? {
        missing: enrichGate.missing,
        skipReason: enrichGate.skipReason,
        defaultOn: env.CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION,
        estimate: CLAY_COMPANY_CREDIT_ESTIMATE,
      }
    : null;
  const name = leadDisplayName(lead);
  const location = [lead.city, lead.country].filter(Boolean).join(", ");

  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-2xl leading-tight font-light tracking-[-0.02em] sm:text-[32px]">{name}</h1>
          <p className="text-sm text-muted-foreground">{[lead.jobTitle, lead.company?.name].filter(Boolean).join(" at ") || "No title or company"}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <LeadStatusBadge status={lead.status} />
            <span className="text-xs text-muted-foreground">
              Source: {leadSourceLabels[lead.source]} · Added <LocalTime date={lead.createdAt} />
            </span>
          </div>
        </div>
        <OwnerOnly>
          <LeadActions lead={lead} name={name} companies={companies} layout="buttons" />
        </OwnerOnly>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Contact</CardTitle>
            <CardAction>
              <OwnerOnly>
                <EnrichLeadButton leadId={lead.id} leadName={name} canIdentify={!!personInputs(lead)} configured={clayConfigured} />
              </OwnerOnly>
            </CardAction>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Detail
                icon={Mail}
                label="Email"
                value={
                  lead.email ? (
                    <a className="hover:underline" href={`mailto:${lead.email}`}>
                      {lead.email}
                    </a>
                  ) : null
                }
              />
              <Detail icon={Phone} label="Phone" value={lead.phone} />
              <Detail
                icon={Building2}
                label="Company"
                value={
                  lead.company ? (
                    <Link className="hover:underline" href={`/companies/${lead.company.id}`}>
                      {lead.company.name}
                    </Link>
                  ) : null
                }
              />
              <Detail icon={MapPin} label="Location" value={location || null} />
              <Detail
                label="LinkedIn"
                value={
                  lead.linkedinUrl ? (
                    <a className="break-all hover:underline" href={lead.linkedinUrl} target="_blank" rel="noopener noreferrer">
                      {lead.linkedinUrl}
                    </a>
                  ) : null
                }
              />
              <Detail label="Seniority" value={lead.seniority} />
            </dl>
            {lead.notes ? (
              <div className="mt-5 border-t pt-4">
                <p className="mb-1 text-xs text-muted-foreground">Notes</p>
                <p className="whitespace-pre-wrap text-sm">{lead.notes}</p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" aria-hidden /> ICP fit
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {lead.icpScore === null ? (
              <p className="text-sm text-muted-foreground">Not scored yet.</p>
            ) : (
              <div className="flex flex-col gap-2">
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl">
                    <ScoreBadge score={lead.icpScore} />
                  </span>
                  <span className="text-sm text-muted-foreground">/ 100</span>
                </div>
                <FitBadge category={lead.fitCategory} />
                {lead.qualifiedAt ? (
                  <p className="text-xs text-muted-foreground">
                    Scored <LocalTime date={lead.qualifiedAt} relative />
                  </p>
                ) : null}
              </div>
            )}
            <OwnerOnly fallback={<ReadOnlyHint />}>
              <QualifyButton
                leadId={lead.id}
                providers={providers}
                defaultProvider={defaultProvider}
                activeIcpName={activeIcp?.name ?? null}
                hasResult={qualifications.length > 0}
                enrichOffer={enrichOffer}
              />
            </OwnerOnly>
          </CardContent>
        </Card>
      </div>

      {qualifications.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>AI qualification</CardTitle>
            <CardDescription>
              Fit against the ICP based only on data on record. A score is an application rule for prioritization, not a prediction of buying intent.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <QualificationPanel history={qualifications} />
          </CardContent>
        </Card>
      ) : null}

      <Card id="outreach">
        <CardHeader>
          <CardTitle>Outreach drafts</CardTitle>
          <CardDescription>AI-written drafts personalized from data on record. A person must approve each one; this app never sends messages.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <OwnerOnly>
            <OutreachGenerator leadId={lead.id} providers={providers} qualified={qualifications.length > 0} />
          </OwnerOnly>
          <DraftsList drafts={drafts} />
        </CardContent>
      </Card>

      <Card id="hubspot">
        <CardHeader>
          <CardTitle>HubSpot</CardTitle>
          <CardDescription>
            {hubspot?.contactId ? (
              <>
                {LEAD_SYNC_STATE_LABELS[hubspot.state]} · contact {hubspot.contactId}
                {hubspot.lastSyncedAt ? (
                  <>
                    {" "}
                    · last synced <LocalTime date={hubspot.lastSyncedAt} relative />
                  </>
                ) : null}
              </>
            ) : (
              <>{LEAD_SYNC_STATE_LABELS[hubspot?.state ?? "not_synced"]}. Leads are only sent to HubSpot when you approve them here.</>
            )}
          </CardDescription>
          <CardAction>
            <OwnerOnly>
            <LeadHubSpotSync
              leadId={lead.id}
              leadName={name}
              integrationStatus={hubspot?.integrationStatus ?? "not_set_up"}
              state={hubspot?.state ?? "not_synced"}
              contactId={hubspot?.contactId ?? null}
              preview={hubspotPreview}
              hasEmail={!!lead.email}
            />
          </OwnerOnly>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {hubspot?.contactUrl ? <OpenInHubSpot url={hubspot.contactUrl} /> : null}
          {hubspot?.history.length ? (
            <HubSpotSyncHistory items={hubspot.history} contactUrl={hubspot.contactUrl ? () => hubspot.contactUrl : undefined} />
          ) : (
            <p className="text-sm text-muted-foreground">No sync attempts yet.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Activity</CardTitle>
        </CardHeader>
        <CardContent>
          <ActivityList items={activity} />
        </CardContent>
      </Card>
    </>
  );
}

function Detail({ label, value, icon: Icon }: { label: string; value: React.ReactNode; icon?: typeof Mail }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {Icon ? <Icon className="size-3.5" aria-hidden /> : null}
        {label}
      </dt>
      <dd className="text-sm">{value ?? <span className="text-muted-foreground">Not set</span>}</dd>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-4 w-48" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-48 lg:col-span-2" />
        <Skeleton className="h-48" />
      </div>
    </div>
  );
}
