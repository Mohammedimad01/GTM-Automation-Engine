"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Play } from "lucide-react";
import { toast } from "sonner";

import { FormField } from "@/components/shared/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiClientError, apiRequest } from "@/lib/api-client";
import { OUTREACH_CHANNELS, outreachChannelLabels } from "@/lib/outreach";

type RunState = { id: string; status: "pending" | "running" | "succeeded" | "failed"; errorMessage: string | null };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Start a workflow in n8n for one lead, then follow the run until it finishes. */
export function RunWorkflowForm({ workflowKey, leads, disabled }: { workflowKey: string; leads: { id: string; name: string }[]; disabled?: string }) {
  const router = useRouter();
  const [leadId, setLeadId] = useState(leads[0]?.id ?? "");
  const [channel, setChannel] = useState("email");
  const [offering, setOffering] = useState("");
  const [phase, setPhase] = useState<null | "starting" | "running">(null);
  const isOutreach = workflowKey === "outreach_generation";

  async function run() {
    setPhase("starting");
    try {
      const { run: started, replay } = await apiRequest<{ run: RunState; replay: boolean }>(`/api/workflows/${workflowKey}/trigger`, {
        method: "POST",
        json: isOutreach ? { leadId, channel, offering: offering || undefined } : { leadId },
        // One key per click: a double-click or network retry never starts a second run.
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      let current = started;
      setPhase("running");
      for (let i = 0; i < 60 && (current.status === "pending" || current.status === "running"); i++) {
        await sleep(2000);
        current = await apiRequest<RunState>(`/api/workflow-runs/${current.id}`);
      }
      if (current.status === "succeeded") toast.success(replay ? "Already ran (duplicate prevented)" : "Workflow succeeded");
      else if (current.status === "failed") toast.error("Workflow failed", { description: current.errorMessage ?? undefined });
      else toast.message("Still running in n8n. The history will update when it reports back.");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not start the workflow");
    } finally {
      setPhase(null);
    }
  }

  if (disabled) return <p className="text-sm text-muted-foreground">{disabled}</p>;
  if (leads.length === 0) return <p className="text-sm text-muted-foreground">Add a lead first.</p>;

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField id={`${workflowKey}-lead`} label="Lead">
          <NativeSelect value={leadId} onChange={(e) => setLeadId(e.target.value)} disabled={!!phase}>
            {leads.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        {isOutreach ? (
          <FormField id={`${workflowKey}-channel`} label="Channel">
            <NativeSelect value={channel} onChange={(e) => setChannel(e.target.value)} disabled={!!phase}>
              {OUTREACH_CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {outreachChannelLabels[c]}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        ) : null}
      </div>
      {isOutreach ? (
        <FormField id={`${workflowKey}-offering`} label="What you offer (optional)">
          <Input value={offering} onChange={(e) => setOffering(e.target.value)} disabled={!!phase} maxLength={1000} />
        </FormField>
      ) : null}
      <div className="flex items-center gap-3">
        <Button onClick={run} disabled={!!phase || !leadId}>
          {phase ? <Loader2 className="animate-spin" aria-hidden /> : <Play aria-hidden />}
          {phase === "starting" ? "Sending to n8n…" : phase === "running" ? "Running in n8n…" : "Run in n8n"}
        </Button>
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {phase === "running" ? "Waiting for n8n to report back…" : "Each click is one run; duplicates are prevented."}
        </span>
      </div>
    </div>
  );
}
