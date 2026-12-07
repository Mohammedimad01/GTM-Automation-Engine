"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiClientError, apiRequest } from "@/lib/api-client";

const providerLabels: Record<string, string> = { openai: "OpenAI", gemini: "Gemini", mock: "Mock (test mode)" };

type Props = {
  leadId: string;
  providers: string[];
  defaultProvider: string;
  activeIcpName: string | null;
  hasResult: boolean;
};

export function QualifyButton({ leadId, providers, defaultProvider, activeIcpName, hasResult }: Props) {
  const router = useRouter();
  const [provider, setProvider] = useState(providers.includes(defaultProvider) ? defaultProvider : providers[0]);
  const [pending, setPending] = useState(false);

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
      const outcome = await apiRequest<{ result: { score: number }; statusChange: { to: string } | null }>(`/api/leads/${leadId}/qualify`, {
        method: "POST",
        json: { provider },
      });
      toast.success(`Scored ${outcome.result.score}/100`, outcome.statusChange ? { description: `Status changed to ${outcome.statusChange.to}.` } : undefined);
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
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {pending
          ? `Comparing this lead with "${activeIcpName}" using ${providerLabels[provider] ?? provider}. This usually takes 5–30 seconds.`
          : `Scores against the active ICP "${activeIcpName}". Each run is kept in history.`}
      </p>
    </div>
  );
}
