"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, PlugZap, Unplug } from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { ApiClientError, apiRequest } from "@/lib/api-client";

type ConnectResult = { connected: true; account: { portalId: number; uiDomain: string } } | { connected: false; error: string; kind: string };

/** Connect / re-check / disconnect HubSpot. The token itself is never sent to or from the browser. */
export function HubSpotConnectionActions({ status, tokenConfigured }: { status: string; tokenConfigured: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  async function connect() {
    setPending(true);
    try {
      const result = await apiRequest<ConnectResult>("/api/integrations/hubspot/connect", { method: "POST" });
      if (result.connected) toast.success("HubSpot connected", { description: `Portal ${result.account.portalId} (${result.account.uiDomain})` });
      else toast.error("HubSpot connection failed", { description: result.error });
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not check the HubSpot connection");
    } finally {
      setPending(false);
    }
  }

  async function disconnect() {
    try {
      await apiRequest("/api/integrations/hubspot/disconnect", { method: "POST" });
      toast.success("HubSpot disconnected", { description: "No lead will be synced until you connect again." });
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not disconnect HubSpot");
      throw error;
    }
  }

  if (!tokenConfigured) return null;
  const connected = status === "connected";
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant={connected ? "outline" : "default"} onClick={connect} disabled={pending}>
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <PlugZap aria-hidden />}
        {pending ? "Checking…" : connected ? "Re-check connection" : status === "error" ? "Retry connection" : "Connect HubSpot"}
      </Button>
      {connected || status === "error" ? (
        <Button size="sm" variant="outline" onClick={() => setConfirmOpen(true)} disabled={pending}>
          <Unplug aria-hidden /> Disconnect
        </Button>
      ) : null}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Disconnect HubSpot?"
        description="Syncing stops for this workspace. Existing HubSpot contacts, links and sync history are kept. To revoke access completely, also delete the token in HubSpot and remove HUBSPOT_ACCESS_TOKEN."
        confirmLabel="Disconnect"
        onConfirm={disconnect}
      />
    </div>
  );
}
