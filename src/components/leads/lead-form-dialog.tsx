"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { FormField } from "@/components/shared/form-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ApiClientError, apiRequest } from "@/lib/api-client";
import { LEAD_STATUSES, leadStatusLabels } from "@/lib/domain";
import { fieldErrors } from "@/lib/validation/common";
import { leadCreateSchema, leadUpdateSchema } from "@/lib/validation/leads";

export type LeadFormValues = {
  firstName: string;
  lastName: string;
  email: string;
  jobTitle: string;
  seniority: string;
  phone: string;
  linkedinUrl: string;
  country: string;
  city: string;
  companyId: string;
  status: string;
  notes: string;
};

export type EditableLead = { id: string } & { [K in keyof LeadFormValues]: string | null };

const empty: LeadFormValues = {
  firstName: "",
  lastName: "",
  email: "",
  jobTitle: "",
  seniority: "",
  phone: "",
  linkedinUrl: "",
  country: "",
  city: "",
  companyId: "",
  status: "new",
  notes: "",
};

function toValues(lead?: EditableLead): LeadFormValues {
  if (!lead) return empty;
  const values = { ...empty };
  for (const key of Object.keys(empty) as (keyof LeadFormValues)[]) values[key] = lead[key] ?? "";
  return values;
}

type LeadFormDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companies: { id: string; name: string }[];
  /** Present → edit mode. */
  lead?: EditableLead;
  defaultCompanyId?: string;
};

export function LeadFormDialog({ open, onOpenChange, companies, lead, defaultCompanyId }: LeadFormDialogProps) {
  const router = useRouter();
  const isEdit = !!lead;
  const [values, setValues] = useState<LeadFormValues>(() => ({ ...toValues(lead), ...(defaultCompanyId && !lead ? { companyId: defaultCompanyId } : {}) }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  function reset(nextOpen: boolean) {
    if (pending) return;
    if (nextOpen) {
      setValues({ ...toValues(lead), ...(defaultCompanyId && !lead ? { companyId: defaultCompanyId } : {}) });
      setErrors({});
    }
    onOpenChange(nextOpen);
  }

  const set = (key: keyof LeadFormValues) => (e: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [key]: e.target.value }));
    setErrors((errs) => (errs[key] ? { ...errs, [key]: "" } : errs));
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    // Validate in the browser first for instant feedback; the API validates again.
    const parsed = (isEdit ? leadUpdateSchema : leadCreateSchema).safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setPending(true);
    try {
      await apiRequest(isEdit ? `/api/leads/${lead.id}` : "/api/leads", { method: isEdit ? "PATCH" : "POST", json: values });
      toast.success(isEdit ? "Lead updated" : "Lead created");
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      if (error instanceof ApiClientError) {
        setErrors(error.fields);
        toast.error(error.message);
      } else {
        toast.error("Could not save the lead");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit lead" : "Add lead"}</DialogTitle>
          <DialogDescription>An email, LinkedIn URL or name is required. Everything else is optional.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          {errors._form ? (
            <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errors._form}
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="lead-firstName" label="First name" error={errors.firstName}>
              <Input value={values.firstName} onChange={set("firstName")} autoComplete="off" autoFocus />
            </FormField>
            <FormField id="lead-lastName" label="Last name" error={errors.lastName}>
              <Input value={values.lastName} onChange={set("lastName")} autoComplete="off" />
            </FormField>
            <FormField id="lead-email" label="Email" error={errors.email}>
              <Input type="email" value={values.email} onChange={set("email")} autoComplete="off" />
            </FormField>
            <FormField id="lead-linkedinUrl" label="LinkedIn URL" error={errors.linkedinUrl}>
              <Input value={values.linkedinUrl} onChange={set("linkedinUrl")} placeholder="linkedin.com/in/…" />
            </FormField>
            <FormField id="lead-jobTitle" label="Job title" error={errors.jobTitle}>
              <Input value={values.jobTitle} onChange={set("jobTitle")} />
            </FormField>
            <FormField id="lead-seniority" label="Seniority" error={errors.seniority}>
              <Input value={values.seniority} onChange={set("seniority")} placeholder="e.g. VP, Director" />
            </FormField>
            <FormField id="lead-companyId" label="Company" error={errors.companyId} hint={companies.length === 0 ? "No companies yet. Add one under Companies." : undefined}>
              <NativeSelect value={values.companyId} onChange={set("companyId")}>
                <option value="">No company</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField id="lead-status" label="Status" error={errors.status}>
              <NativeSelect value={values.status} onChange={set("status")}>
                {LEAD_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {leadStatusLabels[s]}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField id="lead-phone" label="Phone" error={errors.phone}>
              <Input value={values.phone} onChange={set("phone")} />
            </FormField>
            <div className="grid grid-cols-2 gap-4">
              <FormField id="lead-city" label="City" error={errors.city}>
                <Input value={values.city} onChange={set("city")} />
              </FormField>
              <FormField id="lead-country" label="Country" error={errors.country}>
                <Input value={values.country} onChange={set("country")} />
              </FormField>
            </div>
          </div>
          <FormField id="lead-notes" label="Notes" error={errors.notes}>
            <Textarea value={values.notes} onChange={set("notes")} rows={3} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => reset(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {isEdit ? "Save changes" : "Create lead"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
