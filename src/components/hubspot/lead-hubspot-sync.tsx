"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, Loader2, RefreshCw, UploadCloud } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ApiClientError, apiRequest } from "@/lib/api-client";

type Outcome = {
  status: "succeeded" | "skipped";
  operation: "create" | "update" | null;
  contactId: string | null;
  contactUrl: string | null;
  matchedExisting: boolean;
  message: string;
};

type Props = {
  leadId: string;
  leadName: string;
  integrationStatus: string;
  state: string;
  contactId: string | null;
  /** Field label → value that will be sent (empty values are never sent). */
  preview: { label: string; property: string; value: string }[];
  hasEmail: boolean;
};

/** "Sync to HubSpot" with an approval dialog. This click is the CRM-sync approval; nothing syncs automatically. */
export function LeadHubSpotSync({ leadId, leadName, integrationStatus, state, contactId, preview, hasEmail }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  if (integrationStatus !== "connected") {
    return (
      <p className="text-sm text-muted-foreground">
        HubSpot isn&apos;t connected.{" "}
        <Link href="/settings" className="text-primary hover:underline">
          Connect it in Settings
        </Link>{" "}
        to sync this lead.
      </p>
    );
  }
  if (!contactId && !hasEmail) {
    return <p className="text-sm text-muted-foreground">Add an email to this lead to sync it. HubSpot matches contacts by email, which prevents duplicates.</p>;
  }

  const label = state === "failed" ? "Retry sync" : contactId ? "Update in HubSpot" : "Sync to HubSpot";

  async function sync() {
    setPending(true);
    try {
      const out = await apiRequest<Outcome>(`/api/leads/${leadId}/hubspot/sync`, { method: "POST", json: { confirm: true } });
      if (out.status === "skipped") toast.message(out.message);
      else
        toast.success(
          out.matchedExisting ? "Linked to an existing HubSpot contact" : out.operation === "create" ? "HubSpot contact created" : "HubSpot contact updated",
          {
            description: `Contact ${out.contactId}. No email was sent.`,
            action: out.contactUrl ? { label: "Open", onClick: () => window.open(out.contactUrl!, "_blank", "noopener") } : undefined,
          },
        );
      setOpen(false);
    } catch (error) {
      toast.error("HubSpot sync failed", {
        description: error instanceof ApiClientError ? error.message : "Unexpected error. Retry; it will not create a duplicate.",
      });
    } finally {
      setPending(false);
      router.refresh();
    }
  }

  return (
    <>
      <Button size="sm" variant={state === "failed" ? "default" : "outline"} onClick={() => setOpen(true)}>
        {state === "failed" ? <RefreshCw aria-hidden /> : <UploadCloud aria-hidden />} {label}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {contactId ? "Update" : "Sync"} “{leadName}” {contactId ? "in" : "to"} HubSpot?
            </DialogTitle>
            <DialogDescription>
              {contactId
                ? `Updates HubSpot contact ${contactId} with the values below.`
                : "Approves this lead for your CRM. If a HubSpot contact with this email already exists it is updated and linked; otherwise a new contact is created."}{" "}
              No email is sent.
            </DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1.5 rounded-md border p-3 text-sm">
            {preview.map((p) => (
              <div key={p.property} className="contents">
                <dt className="text-muted-foreground">
                  {p.label} <span className="font-mono text-[10px]">({p.property})</span>
                </dt>
                <dd className="break-all">{p.value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">Empty fields are not sent, so values already in HubSpot are never erased.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={sync} disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <UploadCloud aria-hidden />}
              {pending ? "Syncing…" : contactId ? "Approve and update" : "Approve and sync"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function OpenInHubSpot({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
      Open in HubSpot <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}
