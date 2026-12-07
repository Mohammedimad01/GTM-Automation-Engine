"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Wand2 } from "lucide-react";
import { toast } from "sonner";

import { FormField } from "@/components/shared/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ApiClientError, apiRequest } from "@/lib/api-client";
import { OUTREACH_CHANNELS, outreachChannelLabels, type OutreachChannel } from "@/lib/outreach";

const OFFERING_KEY = "gtm.outreach.offering";
const subscribe = () => () => {};

/** Remembered offering text (browser only), so users don't retype what they sell for every lead. */
function useStoredOffering(): [string, (v: string) => void] {
  const stored = useSyncExternalStore(subscribe, () => localStorage.getItem(OFFERING_KEY) ?? "", () => "");
  const [value, setValue] = useState<string | null>(null);
  return [
    value ?? stored,
    (v: string) => {
      setValue(v);
      localStorage.setItem(OFFERING_KEY, v);
    },
  ];
}

export function OutreachGenerator({ leadId, providers, qualified }: { leadId: string; providers: string[]; qualified: boolean }) {
  const router = useRouter();
  const [channel, setChannel] = useState<OutreachChannel>("email");
  const [tone, setTone] = useState("professional");
  const [offering, setOffering] = useStoredOffering();
  const [instructions, setInstructions] = useState("");
  const [pending, setPending] = useState(false);

  if (providers.length === 0) {
    return <p className="text-sm text-muted-foreground">No AI provider configured. Add an OpenAI or Gemini API key to generate drafts.</p>;
  }

  async function generate() {
    setPending(true);
    try {
      await apiRequest(`/api/leads/${leadId}/outreach`, { method: "POST", json: { channel, tone, offering, instructions } });
      toast.success(`${outreachChannelLabels[channel]} draft generated`, { description: "Review, edit and approve it below. Nothing is sent automatically." });
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not generate a draft");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {!qualified ? <p className="text-xs text-warning">Tip: qualify this lead first. The draft can then use the verified ICP matches for personalization.</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="outreach-channel" label="Channel">
          <NativeSelect value={channel} onChange={(e) => setChannel(e.target.value as OutreachChannel)} disabled={pending}>
            {OUTREACH_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {outreachChannelLabels[c]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id="outreach-tone" label="Tone">
          <NativeSelect value={tone} onChange={(e) => setTone(e.target.value)} disabled={pending}>
            <option value="professional">Professional</option>
            <option value="friendly">Friendly</option>
            <option value="direct">Direct</option>
          </NativeSelect>
        </FormField>
      </div>
      <FormField id="outreach-offering" label="What you offer" hint="Saved in this browser. Without it, the draft uses a [what you offer] placeholder.">
        <Textarea value={offering} onChange={(e) => setOffering(e.target.value)} rows={2} placeholder="e.g. Lead-routing automation that cuts response time from days to minutes" disabled={pending} />
      </FormField>
      <FormField id="outreach-instructions" label="Extra instructions (optional)">
        <Input value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. Mention our free audit" disabled={pending} maxLength={500} />
      </FormField>
      <div className="flex items-center gap-3">
        <Button onClick={generate} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Wand2 aria-hidden />}
          {pending ? "Writing draft…" : "Generate outreach"}
        </Button>
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {pending ? "Personalizing from the lead, company and qualification data…" : "Drafts are never sent automatically."}
        </span>
      </div>
    </div>
  );
}
