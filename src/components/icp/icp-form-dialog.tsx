"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { FormField } from "@/components/shared/form-field";
import { TagInput } from "@/components/shared/tag-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ApiClientError, apiRequest } from "@/lib/api-client";
import { fieldErrors } from "@/lib/validation/common";
import { icpCreateSchema, icpUpdateSchema } from "@/lib/validation/icp";

const LIST_FIELDS = [
  "targetIndustries",
  "targetLocations",
  "targetJobTitles",
  "targetSeniorities",
  "businessCharacteristics",
  "excludedIndustries",
  "excludedLocations",
  "exclusionCriteria",
] as const;
type ListField = (typeof LIST_FIELDS)[number];

export type EditableIcp = {
  id: string;
  name: string;
  description: string | null;
  minEmployees: number | null;
  maxEmployees: number | null;
} & Record<ListField, string[]>;

type Values = { name: string; description: string; minEmployees: string; maxEmployees: string } & Record<ListField, string[]>;

function toValues(p?: EditableIcp): Values {
  return {
    name: p?.name ?? "",
    description: p?.description ?? "",
    minEmployees: p?.minEmployees?.toString() ?? "",
    maxEmployees: p?.maxEmployees?.toString() ?? "",
    ...(Object.fromEntries(LIST_FIELDS.map((f) => [f, p?.[f] ?? []])) as Record<ListField, string[]>),
  };
}

export function IcpFormDialog({ open, onOpenChange, profile }: { open: boolean; onOpenChange: (open: boolean) => void; profile?: EditableIcp }) {
  const router = useRouter();
  const isEdit = !!profile;
  const [values, setValues] = useState<Values>(() => toValues(profile));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  const setText = (key: "name" | "description" | "minEmployees" | "maxEmployees") => (e: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [key]: e.target.value }));
  const setList = (key: ListField) => (next: string[]) => setValues((v) => ({ ...v, [key]: next }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = (isEdit ? icpUpdateSchema : icpCreateSchema).safeParse(values);
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setPending(true);
    try {
      await apiRequest(isEdit ? `/api/icp-profiles/${profile.id}` : "/api/icp-profiles", { method: isEdit ? "PATCH" : "POST", json: values });
      toast.success(isEdit ? "ICP profile updated" : "ICP profile created");
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      if (error instanceof ApiClientError) {
        setErrors(error.fields);
        toast.error(error.message);
      } else toast.error("Could not save the ICP profile");
    } finally {
      setPending(false);
    }
  }

  const list = (key: ListField, label: string, placeholder: string, hint?: string) => (
    <FormField id={`icp-${key}`} label={label} error={errors[key]} hint={hint}>
      <TagInput value={values[key]} onChange={setList(key)} placeholder={placeholder} />
    </FormField>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit ICP profile" : "New ICP profile"}</DialogTitle>
          <DialogDescription>Describe who you sell to. The active profile is what AI qualification compares every lead against.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="icp-name" label="Profile name *" error={errors.name}>
              <Input value={values.name} onChange={setText("name")} placeholder="e.g. Mid-market SaaS" autoFocus />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField id="icp-minEmployees" label="Min employees" error={errors.minEmployees}>
                <Input inputMode="numeric" value={values.minEmployees} onChange={setText("minEmployees")} placeholder="50" />
              </FormField>
              <FormField id="icp-maxEmployees" label="Max employees" error={errors.maxEmployees}>
                <Input inputMode="numeric" value={values.maxEmployees} onChange={setText("maxEmployees")} placeholder="1000" />
              </FormField>
            </div>
          </div>
          <FormField id="icp-description" label="Ideal customer description" error={errors.description} hint="In plain words: who buys, why, and what pain you solve. The AI reads this.">
            <Textarea value={values.description} onChange={setText("description")} rows={3} placeholder="B2B SaaS companies scaling outbound sales that struggle with slow lead routing…" />
          </FormField>

          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Target</legend>
            {list("targetIndustries", "Industries", "Software, Fintech…")}
            {list("targetLocations", "Countries / locations", "Germany, United States…")}
            {list("targetJobTitles", "Job titles", "VP Sales, Head of RevOps…")}
            {list("targetSeniorities", "Seniority", "VP, Director, C-level…")}
            <div className="sm:col-span-2">{list("businessCharacteristics", "Business characteristics", "Uses Salesforce, raised Series B…", "Traits the AI looks for in the company data. Unknown traits are reported as missing, never assumed.")}</div>
          </fieldset>

          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Exclude</legend>
            {list("excludedIndustries", "Excluded industries", "Gambling, Government…", "A match caps the score at Poor fit.")}
            {list("excludedLocations", "Excluded locations", "Sanctioned countries…")}
            <div className="sm:col-span-2">{list("exclusionCriteria", "Other exclusion criteria", "Competitors, agencies, students…")}</div>
          </fieldset>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {isEdit ? "Save changes" : "Create profile"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
