"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiClientError, apiRequest } from "@/lib/api-client";

const providerLabels: Record<string, string> = {
  openai: "OpenAI",
  gemini: "Gemini",
  mock: "Mock (test mode)",
};

type Props = {
  leadId: string;
  providers: string[];
  defaultProvider: string;
  activeIcpName: string | null;
  hasResult: boolean;
  /** Clay pre-qualification enrichment for the lead's company (null: lead has no company). */
  enrichOffer: {
    missing: string[];
    skipReason: string | null;
    defaultOn: boolean;
    estimate: number;
  } | null;
};

type Enrichment =
  | { attempted: false; reason: string; missing: string[] }
  | {
      attempted: true;
      status: "succeeded" | "failed" | "in_progress";
      fieldsUpdated: string[];
      missing: string[];
      error: string | null;
    };

function enrichmentNote(e: Enrichment | null): string | null {
  if (!e || !e.attempted) return null;
  if (e.status === "succeeded")
    return e.fieldsUpdated.length ? `Clay filled ${e.fieldsUpdated.length} company field(s) first.` : "Clay ran but had no new data for the missing fields.";
  if (e.status === "failed") return `Clay enrichment failed (${e.error ?? "unknown error"}); scored with the available data.`;
  return "Clay was still processing; scored with the available data.";
}

export function QualifyButton({ leadId, providers, defaultProvider, activeIcpName, hasResult, enrichOffer }: Props) {
  const router = useRouter();
  const [provider, setProvider] = useState(providers.includes(defaultProvider) ? defaultProvider : providers[0]);
  const [pending, setPending] = useState(false);
  const canEnrich = !!enrichOffer && !enrichOffer.skipReason;
  const [enrich, setEnrich] = useState(canEnrich && enrichOffer.defaultOn);

  if (!activeIcpName) {
    return (
      <p className="text-sm text-muted-foreground">
        No active ICP.{" "}
        <Link href="/icp" className="text-primary hover:underline">
          Set one up in the ICP Builder
        </Link>{" "}
        to qualify leads.
      </p>
    );
  }
  if (providers.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No AI provider configured. Add <code className="font-mono text-xs">OPENAI_API_KEY</code> or <code className="font-mono text-xs">GEMINI_API_KEY</code>{" "}
        (see{" "}
        <Link href="/settings" className="text-primary hover:underline">
          Settings
        </Link>
        ).
      </p>
    );
  }

  async function qualify() {
    setPending(true);
    try {
      const outcome = await apiRequest<{
        result: { score: number };
        statusChange: { to: string } | null;
        enrichment: Enrichment | null;
      }>(`/api/leads/${leadId}/qualify`, {
        method: "POST",
        // Always explicit: the checkbox the user saw is what runs (never a silent credit spend).
        json: { provider, enrich: canEnrich && enrich },
      });
      const description = [enrichmentNote(outcome.enrichment), outcome.statusChange ? `Status changed to ${outcome.statusChange.to}.` : null]
        .filter(Boolean)
        .join(" ");
      const failed = outcome.enrichment?.attempted && outcome.enrichment.status !== "succeeded";
      (failed ? toast.warning : toast.success)(`Scored ${outcome.result.score}/100`, description ? { description } : undefined);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Qualification failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {providers.length > 1 ? (
          <NativeSelect aria-label="AI provider" value={provider} onChange={(e) => setProvider(e.target.value)} disabled={pending} className="w-40">
            {providers.map((p) => (
              <option key={p} value={p}>
                {providerLabels[p] ?? p}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        <Button onClick={qualify} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
          {pending ? "Analyzing…" : hasResult ? "Re-qualify" : "Qualify lead"}
        </Button>
      </div>
      {enrichOffer && enrichOffer.missing.length ? (
        canEnrich ? (
          <label className="flex cursor-pointer items-start gap-2 text-xs">
            <input
              type="checkbox"
              checked={enrich}
              onChange={(e) => setEnrich(e.target.checked)}
              disabled={pending}
              className="mt-0.5 accent-[var(--primary)]"
            />
            <span>
              Enrich the company with Clay first (≈ {enrichOffer.estimate} credit). Missing: {enrichOffer.missing.join(", ")}.
            </span>
          </label>
        ) : (
          <p className="text-xs text-muted-foreground">
            Company data missing ({enrichOffer.missing.join(", ")}); Clay enrichment unavailable: {enrichOffer.skipReason}.
          </p>
        )
      ) : null}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {pending
          ? `${canEnrich && enrich ? "Enriching the company with Clay, then comparing" : "Comparing"} this lead with "${activeIcpName}" using ${providerLabels[provider] ?? provider}. This usually takes ${canEnrich && enrich ? "15–60" : "5–30"} seconds.`
          : `Scores against the active ICP "${activeIcpName}". Each run is kept in history.`}
      </p>
    </div>
  );
}
