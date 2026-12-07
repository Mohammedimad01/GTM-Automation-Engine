"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { CompanyFormDialog } from "@/components/companies/company-form-dialog";
import { Button } from "@/components/ui/button";

export function AddCompanyButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden /> Add company
      </Button>
      {open ? <CompanyFormDialog open={open} onOpenChange={setOpen} onSaved={(c) => router.push(`/companies/${c.id}`)} /> : null}
    </>
  );
}
