"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { CompanyFormDialog, type EditableCompany } from "@/components/companies/company-form-dialog";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ApiClientError, apiRequest } from "@/lib/api-client";

type Props = { company: EditableCompany & { leadCount: number }; layout: "menu" | "buttons" };

export function CompanyActions({ company, layout }: Props) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  async function onDelete() {
    try {
      const result = await apiRequest<{ unlinkedLeads: number }>(`/api/companies/${company.id}`, { method: "DELETE" });
      toast.success(
        `Deleted "${company.name}"`,
        result.unlinkedLeads > 0 ? { description: `${result.unlinkedLeads} lead${result.unlinkedLeads === 1 ? " was" : "s were"} kept and unlinked.` } : undefined,
      );
      if (layout === "buttons") router.push("/companies");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not delete the company");
      throw error;
    }
  }

  return (
    <>
      {layout === "menu" ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${company.name}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link href={`/companies/${company.id}`}>
                <Eye /> View profile
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setEditOpen(true)}>
              <Pencil /> Edit
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setDeleteOpen(true)}>
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setEditOpen(true)}>
            <Pencil aria-hidden /> Edit
          </Button>
          <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setDeleteOpen(true)}>
            <Trash2 aria-hidden /> Delete
          </Button>
        </div>
      )}
      {editOpen ? <CompanyFormDialog open={editOpen} onOpenChange={setEditOpen} company={company} /> : null}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete "${company.name}"?`}
        description={
          <div className="flex flex-col gap-2">
            <p>The company profile and its enrichment history will be permanently deleted.</p>
            {company.leadCount > 0 ? (
              <p>
                Its <strong className="text-foreground">{company.leadCount} lead{company.leadCount === 1 ? "" : "s"}</strong> will be kept, but no longer linked to a company.
              </p>
            ) : null}
          </div>
        }
        confirmLabel="Delete company"
        onConfirm={onDelete}
      />
    </>
  );
}
