"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ApiClientError, apiRequest } from "@/lib/api-client";

type Props = {
  companyId: string;
  companyName: string;
  missing: string[];
  hasIdentifier: boolean;
  configured: boolean;
  estimate: number;
};

type Outcome = {
  enrichment: {
    status: string;
    fieldsUpdated: string[];
    errorMessage: string | null;
    payload: { plan?: { kept: string[] } } | null;
  } | null;
  skippedReason: string | null;
};

/** Manual Clay enrichment with an explicit cost confirmation (never spends credits silently). */
export function EnrichCompanyButton({ companyId, companyName, missing, hasIdentifier, configured, estimate }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const [pending, setPending] = useState(false);

  if (!configured) return <p className="text-xs text-muted-foreground">Clay isn&apos;t configured (CLAY_API_KEY).</p>;
  if (!hasIdentifier) return <p className="text-xs text-muted-foreground">Add a domain, website or LinkedIn URL so Clay can identify this company.</p>;

  async function run() {
    setPending(true);
    try {
      const out = await apiRequest<Outcome>(`/api/companies/${companyId}/enrich`, { method: "POST", json: { overwrite } });
      const e = out.enrichment;
      if (!e) toast.message(out.skippedReason ?? "Enrichment not started");
      else if (e.status === "failed")
        toast.error("Clay enrichment failed", {
          description: e.errorMessage ?? undefined,
        });
      else if (e.status !== "succeeded") toast.message(out.skippedReason ?? "Clay is still processing; results will appear shortly.");
      else {
        const kept = e.payload?.plan?.kept.length ?? 0;
        toast.success(
          e.fieldsUpdated.length
            ? `Enriched: ${e.fieldsUpdated.length} field${e.fieldsUpdated.length === 1 ? "" : "s"} filled`
            : "Enriched: no empty fields to fill",
          {
            description: kept ? `${kept} existing value${kept === 1 ? " was" : "s were"} kept (not overwritten).` : undefined,
          },
        );
      }
      setOpen(false);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Clay enrichment failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Sparkles aria-hidden /> Enrich with Clay
      </Button>
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Enrich “{companyName}” with Clay?</DialogTitle>
            <DialogDescription>Runs Clay&apos;s Enrich Company function on this company&apos;s domain or LinkedIn URL.</DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[9rem_1fr] gap-2 text-sm">
            <dt className="text-muted-foreground">Estimated cost</dt>
            <dd>≈ {estimate} Clay credit (measured; Clay pricing can change)</dd>
            <dt className="text-muted-foreground">Missing now</dt>
            <dd>{missing.length ? missing.join(", ") : "Nothing important (the run may still add details)"}</dd>
          </dl>
          <label className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm">
            <input
              type="checkbox"
              checked={overwrite}
              onChange={(e) => setOverwrite(e.target.checked)}
              className="mt-0.5 accent-[var(--primary)]"
              disabled={pending}
            />
            <span>
              Overwrite existing values
              <span className="block text-xs text-muted-foreground">
                Off: only empty fields are filled, so values entered manually are kept. Every run is saved in the history either way.
              </span>
            </span>
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={run} disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
              {pending ? "Enriching… (≈10 s)" : `Enrich (≈ ${estimate} credit)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
