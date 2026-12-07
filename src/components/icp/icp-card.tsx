"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, Pencil, Power, PowerOff, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { OwnerOnly } from "@/components/auth/owner-context";
import { IcpFormDialog, type EditableIcp } from "@/components/icp/icp-form-dialog";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiClientError, apiRequest } from "@/lib/api-client";
import { formatNumber } from "@/lib/format";

function Tags({ label, items, tone = "secondary" }: { label: string; items: string[]; tone?: "secondary" | "destructive" }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {items.map((i) => (
          <Badge key={i} variant={tone}>
            {i}
          </Badge>
        ))}
      </div>
    </div>
  );
}

function sizeLabel(min: number | null, max: number | null) {
  if (min == null && max == null) return null;
  if (min != null && max != null) return `${formatNumber(min)}–${formatNumber(max)} employees`;
  return min != null ? `${formatNumber(min)}+ employees` : `Up to ${formatNumber(max!)} employees`;
}

export function IcpCard({ profile }: { profile: EditableIcp & { isActive: boolean } }) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [toggling, setToggling] = useState(false);
  const size = sizeLabel(profile.minEmployees, profile.maxEmployees);

  async function toggleActive() {
    setToggling(true);
    try {
      await apiRequest(`/api/icp-profiles/${profile.id}/${profile.isActive ? "deactivate" : "activate"}`, { method: "POST" });
      toast.success(profile.isActive ? `"${profile.name}" deactivated` : `"${profile.name}" is now the active ICP`);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not change the active profile");
    } finally {
      setToggling(false);
    }
  }

  async function onDelete() {
    try {
      await apiRequest(`/api/icp-profiles/${profile.id}`, { method: "DELETE" });
      toast.success(`Deleted "${profile.name}"`);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not delete the profile");
      throw error;
    }
  }

  return (
    <Card className={profile.isActive ? "border-primary/50 ring-1 ring-primary/30" : undefined}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {profile.name}
          {profile.isActive ? (
            <Badge variant="success">
              <CheckCircle2 aria-hidden /> Active
            </Badge>
          ) : (
            <Badge variant="outline">Inactive</Badge>
          )}
        </CardTitle>
        <CardDescription>{profile.description ?? "No description."}</CardDescription>
        <OwnerOnly>
        <CardAction className="flex gap-1">
          <Button variant="ghost" size="icon-sm" onClick={() => setEditOpen(true)} aria-label={`Edit ${profile.name}`}>
            <Pencil />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => setDeleteOpen(true)} aria-label={`Delete ${profile.name}`} className="text-destructive hover:text-destructive">
            <Trash2 />
          </Button>
        </CardAction>
        </OwnerOnly>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Tags label="Industries" items={profile.targetIndustries} />
          <Tags label="Locations" items={profile.targetLocations} />
          <Tags label="Job titles" items={profile.targetJobTitles} />
          <Tags label="Seniority" items={profile.targetSeniorities} />
          {size ? (
            <div className="flex flex-col gap-1.5">
              <p className="text-xs text-muted-foreground">Company size</p>
              <p className="text-sm">{size}</p>
            </div>
          ) : null}
          <Tags label="Business characteristics" items={profile.businessCharacteristics} />
          <Tags label="Excluded industries" items={profile.excludedIndustries} tone="destructive" />
          <Tags label="Excluded locations" items={profile.excludedLocations} tone="destructive" />
          <Tags label="Other exclusions" items={profile.exclusionCriteria} tone="destructive" />
        </div>
        <OwnerOnly>
        <div>
          <Button variant={profile.isActive ? "outline" : "default"} size="sm" onClick={toggleActive} disabled={toggling}>
            {toggling ? <Loader2 className="animate-spin" aria-hidden /> : profile.isActive ? <PowerOff aria-hidden /> : <Power aria-hidden />}
            {profile.isActive ? "Deactivate" : "Set as active ICP"}
          </Button>
        </div>
        </OwnerOnly>
      </CardContent>
      {editOpen ? <IcpFormDialog open={editOpen} onOpenChange={setEditOpen} profile={profile} /> : null}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete "${profile.name}"?`}
        description={<p>Past qualification results keep a full copy of the ICP they were scored against, so history is not lost.</p>}
        confirmLabel="Delete profile"
        onConfirm={onDelete}
      />
    </Card>
  );
}

export function NewIcpButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>New ICP profile</Button>
      {open ? <IcpFormDialog open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}
