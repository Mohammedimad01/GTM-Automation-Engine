"use client";

import { useState } from "react";
import { Plus } from "lucide-react";

import { LeadFormDialog } from "@/components/leads/lead-form-dialog";
import { Button } from "@/components/ui/button";

export function AddLeadButton({ companies, defaultCompanyId, variant = "default" }: { companies: { id: string; name: string }[]; defaultCompanyId?: string; variant?: "default" | "outline" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        <Plus aria-hidden /> Add lead
      </Button>
      {open ? <LeadFormDialog open={open} onOpenChange={setOpen} companies={companies} defaultCompanyId={defaultCompanyId} /> : null}
    </>
  );
}
