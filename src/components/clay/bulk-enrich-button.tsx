"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiClientError, apiRequest } from "@/lib/api-client";

type Overview = {
  configured: boolean;
  balance: { balance: number } | null;
  balanceError: string | null;
  estimatedCreditsPerCompany: number;
  bulkPreview: {
    count: number;
    estimatedCredits: number;
    companies: { id: string; name: string; missing: string[] }[];
  };
};
type BulkStart = {
  routineRunId: string | null;
  started: { companyId: string }[];
  skipped: { companyId: string; reason: string }[];
  estimatedCredits: number;
};
type Progress = {
  done: boolean;
  finished: number;
  total: number;
  succeeded: number;
  failed: number;
};

const POLL_MS = 3000;
const MAX_POLLS = 60; // ~3 minutes; afterwards results still land via the background job / next page load.

/** Bulk Clay enrichment: preview (count, estimated credits, balance) → explicit confirmation → one run → progress. */
export function BulkEnrichButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [pending, setPending] = useState(false);

  async function openDialog() {
    setOpen(true);
    setOverview(null);
    setLoadError(null);
    setProgress(null);
    try {
      setOverview(await apiRequest<Overview>("/api/enrichments/clay"));
    } catch (error) {
      setLoadError(error instanceof ApiClientError ? error.message : "Could not load the enrichment preview");
    }
  }

  async function run() {
    if (!overview) return;
    setPending(true);
    try {
      // Send exactly the companies the user saw, so what was confirmed is what runs.
      const companyIds = overview.bulkPreview.companies.map((c) => c.id);
      const start = await apiRequest<BulkStart>("/api/enrichments/clay/bulk", {
        method: "POST",
        json: { confirm: true, companyIds },
      });
      if (!start.routineRunId) {
        toast.message("Nothing was enriched", {
          description: start.skipped[0]?.reason,
        });
        return;
      }
      setProgress({
        done: false,
        finished: 0,
        total: start.started.length,
        succeeded: 0,
        failed: 0,
      });
      let last: Progress | null = null;
      for (let i = 0; i < MAX_POLLS; i++) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        last = await apiRequest<Progress>(`/api/enrichments/clay/runs/${encodeURIComponent(start.routineRunId)}`).catch(() => last);
        if (last) setProgress(last);
        if (last?.done) break;
      }
      if (last?.done) {
        const fn = last.failed ? toast.warning : toast.success;
        fn(`Clay enriched ${last.succeeded} of ${last.total} compan${last.total === 1 ? "y" : "ies"}`, {
          description: last.failed ? `${last.failed} failed; see each company's enrichment history for the reason.` : undefined,
        });
      } else {
        toast.message("Clay is still working", {
          description: "Results are applied automatically; refresh the page in a minute.",
        });
      }
      setOpen(false);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Bulk enrichment failed");
    } finally {
      setPending(false);
    }
  }

  const preview = overview?.bulkPreview;
  const notEnough = !!overview?.balance && !!preview && overview.balance.balance < preview.estimatedCredits;

  return (
    <>
      <Button variant="outline" onClick={openDialog}>
        <Sparkles aria-hidden /> Enrich with Clay
      </Button>
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Bulk enrich with Clay</DialogTitle>
            <DialogDescription>
              Enriches companies that are missing industry, size, location or description and have a domain, website or LinkedIn URL. Only empty fields are
              filled; companies enriched in the last 30 days are skipped.
            </DialogDescription>
          </DialogHeader>

          {loadError ? (
            <p className="text-sm text-destructive">{loadError}</p>
          ) : !overview ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-5" />
              <Skeleton className="h-5" />
              <Skeleton className="h-16" />
            </div>
          ) : !overview.configured ? (
            <p className="text-sm text-muted-foreground">Clay isn&apos;t configured. Set CLAY_API_KEY on the server.</p>
          ) : !preview?.count ? (
            <p className="text-sm text-muted-foreground">
              Every company with an identifier already has its key data (or was enriched recently). Nothing to do.
            </p>
          ) : (
            <div className="flex flex-col gap-3 text-sm">
              <dl className="grid grid-cols-[10rem_1fr] gap-2">
                <dt className="text-muted-foreground">Companies</dt>
                <dd>
                  {preview.count}
                  {preview.count === 100 ? " (maximum per run)" : ""}
                </dd>
                <dt className="text-muted-foreground">Estimated cost</dt>
                <dd>
                  ≈ {preview.estimatedCredits} Clay credits ({overview.estimatedCreditsPerCompany} each, measured)
                </dd>
                <dt className="text-muted-foreground">Current balance</dt>
                <dd>{overview.balance ? `${overview.balance.balance} credits` : <span className="text-warning">Unknown ({overview.balanceError})</span>}</dd>
              </dl>
              {notEnough ? <p className="text-destructive">Your balance is lower than the estimate; some companies may fail.</p> : null}
              <ul className="max-h-40 overflow-y-auto rounded-md border p-2 text-xs">
                {preview.companies.map((c) => (
                  <li key={c.id} className="flex justify-between gap-2 py-0.5">
                    <span className="truncate font-medium">{c.name}</span>
                    <span className="shrink-0 text-muted-foreground">missing {c.missing.join(", ") || "details"}</span>
                  </li>
                ))}
              </ul>
              {progress ? (
                <p className="text-muted-foreground" role="status">
                  Clay is working… {progress.finished}/{progress.total} finished
                </p>
              ) : null}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={run} disabled={pending || !preview?.count || !overview?.configured}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
              {pending ? "Enriching…" : preview?.count ? `Enrich ${preview.count} (≈ ${preview.estimatedCredits} credits)` : "Enrich"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
