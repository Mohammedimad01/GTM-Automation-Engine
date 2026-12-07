"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { FormField } from "@/components/shared/form-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ApiClientError, apiRequest } from "@/lib/api-client";
import { fieldErrors } from "@/lib/validation/common";
import { companyCreateSchema, companyUpdateSchema } from "@/lib/validation/companies";

type Values = {
  name: string;
  domain: string;
  website: string;
  industry: string;
  employeeCount: string;
  city: string;
  country: string;
  linkedinUrl: string;
  description: string;
};

export type EditableCompany = {
  id: string;
  name: string;
  domain: string | null;
  website: string | null;
  industry: string | null;
  employeeCount: number | null;
  city: string | null;
  country: string | null;
  linkedinUrl: string | null;
  description: string | null;
};

function toValues(c?: EditableCompany): Values {
  return {
    name: c?.name ?? "",
    domain: c?.domain ?? "",
    website: c?.website ?? "",
    industry: c?.industry ?? "",
    employeeCount: c?.employeeCount?.toString() ?? "",
    city: c?.city ?? "",
    country: c?.country ?? "",
    linkedinUrl: c?.linkedinUrl ?? "",
    description: c?.description ?? "",
  };
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  company?: EditableCompany;
  /** Called with the saved company (e.g. to navigate to its profile). */
  onSaved?: (company: { id: string }) => void;
};

export function CompanyFormDialog({ open, onOpenChange, company, onSaved }: Props) {
  const router = useRouter();
  const isEdit = !!company;
  const [values, setValues] = useState<Values>(() => toValues(company));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  const set = (key: keyof Values) => (e: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [key]: e.target.value }));
    setErrors((errs) => (errs[key] ? { ...errs, [key]: "" } : errs));
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = (isEdit ? companyUpdateSchema : companyCreateSchema).safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setPending(true);
    try {
      const saved = await apiRequest<{ id: string }>(isEdit ? `/api/companies/${company.id}` : "/api/companies", {
        method: isEdit ? "PATCH" : "POST",
        json: values,
      });
      toast.success(isEdit ? "Company updated" : "Company created");
      onOpenChange(false);
      onSaved?.(saved);
      router.refresh();
    } catch (error) {
      if (error instanceof ApiClientError) {
        setErrors(error.fields);
        toast.error(error.message);
      } else toast.error("Could not save the company");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit company" : "Add company"}</DialogTitle>
          <DialogDescription>The domain is used to prevent duplicate companies. It&apos;s filled from the website if left empty.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="company-name" label="Name *" error={errors.name}>
              <Input value={values.name} onChange={set("name")} autoFocus autoComplete="off" />
            </FormField>
            <FormField id="company-industry" label="Industry" error={errors.industry}>
              <Input value={values.industry} onChange={set("industry")} placeholder="e.g. Software" />
            </FormField>
            <FormField id="company-website" label="Website" error={errors.website}>
              <Input value={values.website} onChange={set("website")} placeholder="acme.com" />
            </FormField>
            <FormField id="company-domain" label="Domain" error={errors.domain}>
              <Input value={values.domain} onChange={set("domain")} placeholder="acme.com" />
            </FormField>
            <FormField id="company-employeeCount" label="Employees" error={errors.employeeCount}>
              <Input inputMode="numeric" value={values.employeeCount} onChange={set("employeeCount")} placeholder="e.g. 250" />
            </FormField>
            <FormField id="company-linkedinUrl" label="LinkedIn URL" error={errors.linkedinUrl}>
              <Input value={values.linkedinUrl} onChange={set("linkedinUrl")} />
            </FormField>
            <FormField id="company-city" label="City" error={errors.city}>
              <Input value={values.city} onChange={set("city")} />
            </FormField>
            <FormField id="company-country" label="Country" error={errors.country}>
              <Input value={values.country} onChange={set("country")} />
            </FormField>
          </div>
          <FormField id="company-description" label="Description" error={errors.description}>
            <Textarea value={values.description} onChange={set("description")} rows={3} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {isEdit ? "Save changes" : "Create company"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
