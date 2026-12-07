"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Loader2, Mail, RefreshCw, Save, X } from "lucide-react";
import { toast } from "sonner";

import { OwnerOnly } from "@/components/auth/owner-context";
import { ProviderBadge } from "@/components/qualification/qualification-panel";
import { LocalTime } from "@/components/shared/local-time";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ApiClientError, apiRequest } from "@/lib/api-client";
import { LINKEDIN_NOTE_MAX, outreachChannelLabels, type DraftStatus, type OutreachChannel } from "@/lib/outreach";

export type DraftView = {
  id: string;
  leadId: string;
  channel: OutreachChannel;
  subject: string | null;
  body: string;
  status: DraftStatus;
  version: number;
  provider: string | null;
  model: string | null;
  approvedAt: Date | null;
  createdAt: Date;
  leadEmail: string | null;
};

const statusBadge: Record<DraftStatus, { label: string; variant: "secondary" | "success" | "destructive" | "default" }> = {
  draft: { label: "Awaiting approval", variant: "secondary" },
  approved: { label: "Approved", variant: "success" },
  rejected: { label: "Rejected", variant: "destructive" },
  sent: { label: "Sent", variant: "default" },
};

export function DraftCard({ draft }: { draft: DraftView }) {
  const router = useRouter();
  const [subject, setSubject] = useState(draft.subject ?? "");
  const [body, setBody] = useState(draft.body);
  const [busy, setBusy] = useState<null | "save" | "approve" | "reject" | "regenerate">(null);
  const dirty = body !== draft.body || (draft.channel !== "linkedin_connection" && subject !== (draft.subject ?? ""));
  const isLinkedIn = draft.channel === "linkedin_connection";
  const tooLong = isLinkedIn && body.length > LINKEDIN_NOTE_MAX;
  const locked = draft.status === "sent";

  async function run(kind: NonNullable<typeof busy>, action: () => Promise<unknown>, success: string) {
    setBusy(kind);
    try {
      await action();
      toast.success(success);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  const save = () =>
    run("save", () => apiRequest(`/api/outreach/${draft.id}`, { method: "PATCH", json: isLinkedIn ? { body } : { subject, body } }), draft.status === "approved" ? "Saved. Approval was reset: please approve the new text." : "Draft saved");
  const approve = () => run("approve", () => apiRequest(`/api/outreach/${draft.id}/approve`, { method: "POST" }), "Draft approved. Copy it or open it in your email client to send.");
  const reject = () => run("reject", () => apiRequest(`/api/outreach/${draft.id}/reject`, { method: "POST" }), "Draft rejected");
  const regenerate = () =>
    run("regenerate", () => apiRequest(`/api/leads/${draft.leadId}/outreach`, { method: "POST", json: { channel: draft.channel, offering: localStorage.getItem("gtm.outreach.offering") ?? "" } }), "New version generated");

  async function copy() {
    await navigator.clipboard.writeText(isLinkedIn ? body : `Subject: ${subject}\n\n${body}`);
    toast.success("Copied to clipboard");
  }

  return (
    <article className="flex flex-col gap-3 rounded-lg border p-4" aria-label={`${outreachChannelLabels[draft.channel]} draft v${draft.version}`}>
      <header className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{outreachChannelLabels[draft.channel]}</span>
        <span className="text-xs text-muted-foreground">v{draft.version}</span>
        <Badge variant={statusBadge[draft.status].variant}>{statusBadge[draft.status].label}</Badge>
        {draft.provider && draft.model ? <ProviderBadge provider={draft.provider} model={draft.model} /> : null}
        <span className="ml-auto text-xs text-muted-foreground">
          <LocalTime date={draft.createdAt} relative />
        </span>
      </header>

      {!isLinkedIn ? (
        <Input aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} disabled={locked || !!busy} maxLength={150} />
      ) : null}
      <Textarea aria-label="Message" value={body} onChange={(e) => setBody(e.target.value)} rows={isLinkedIn ? 4 : 9} disabled={locked || !!busy} aria-invalid={tooLong || undefined} />
      <div className="flex flex-wrap items-center gap-2">
        {isLinkedIn ? (
          <span className={`text-xs tabular-nums ${tooLong ? "text-destructive" : "text-muted-foreground"}`}>
            {body.length}/{LINKEDIN_NOTE_MAX}
          </span>
        ) : null}
        <OwnerOnly>
        <div className="ml-auto flex flex-wrap gap-2">
          {dirty ? (
            <Button size="sm" onClick={save} disabled={!!busy || tooLong || !body.trim()}>
              {busy === "save" ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save edits
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={regenerate} disabled={!!busy || locked}>
            {busy === "regenerate" ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />} Regenerate
          </Button>
          {draft.status !== "rejected" && !locked ? (
            <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={reject} disabled={!!busy}>
              {busy === "reject" ? <Loader2 className="animate-spin" aria-hidden /> : <X aria-hidden />} Reject
            </Button>
          ) : null}
          {draft.status !== "approved" && !locked ? (
            <Button size="sm" onClick={approve} disabled={!!busy || dirty} title={dirty ? "Save your edits before approving" : undefined}>
              {busy === "approve" ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} Approve
            </Button>
          ) : null}
        </div>
        </OwnerOnly>
      </div>

      {draft.status === "approved" && !dirty ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-success/30 bg-success/5 px-3 py-2 text-sm">
          <span className="text-muted-foreground">Approved. Send it yourself:</span>
          <Button size="sm" variant="ghost" onClick={copy}>
            <Copy aria-hidden /> Copy
          </Button>
          {!isLinkedIn && draft.leadEmail ? (
            <Button size="sm" variant="ghost" asChild>
              <a href={`mailto:${draft.leadEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}>
                <Mail aria-hidden /> Open in email app
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
