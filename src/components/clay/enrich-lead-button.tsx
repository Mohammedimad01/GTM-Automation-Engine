"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, UserSearch } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ApiClientError, apiRequest } from "@/lib/api-client";

type Outcome = {
  status: "succeeded" | "failed" | "in_progress" | "skipped";
  fieldsUpdated: string[];
  kept: string[];
  creditsUsed: number | null;
  message: string;
};

/** Optional Clay person enrichment. The cost is unknown until the first run, so the dialog says so. */
export function EnrichLeadButton({
  leadId,
  leadName,
  canIdentify,
  configured,
}: {
  leadId: string;
  leadName: string;
  canIdentify: boolean;
  configured: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  if (!configured || !canIdentify) return null;

  async function run() {
    setPending(true);
    try {
      const out = await apiRequest<Outcome>(`/api/leads/${leadId}/enrich`, { method: "POST", json: { confirm: true } });
      const credits = out.creditsUsed !== null ? ` · ${out.creditsUsed} credits used` : "";
      if (out.status === "succeeded")
        toast.success(`Clay: ${out.message}`, { description: `${out.kept.length ? `Kept ${out.kept.length} existing value(s).` : ""}${credits}` || undefined });
      else if (out.status === "failed") toast.error("Clay person enrichment failed", { description: out.message + credits });
      else toast.message(out.message);
      setOpen(false);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Clay person enrichment failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <UserSearch aria-hidden /> Enrich person
      </Button>
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Enrich “{leadName}” with Clay?</DialogTitle>
            <DialogDescription>Runs Clay&apos;s Enrich Person on this lead&apos;s LinkedIn profile or email.</DialogDescription>
          </DialogHeader>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            <li>
              <span className="font-medium">Cost not measured yet.</span> Clay charges credits per person; the exact amount is recorded after this run (see
              Settings).
            </li>
            <li>Only empty fields are filled: job title, LinkedIn URL, city, country.</li>
            <li>Emails and phone numbers from Clay are never stored.</li>
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={run} disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <UserSearch aria-hidden />}
              {pending ? "Enriching…" : "Enrich (spends credits)"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
