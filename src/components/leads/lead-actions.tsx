"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { type EditableLead, LeadFormDialog } from "@/components/leads/lead-form-dialog";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ApiClientError, apiRequest } from "@/lib/api-client";

type LeadActionsProps = {
  lead: EditableLead;
  name: string;
  companies: { id: string; name: string }[];
  /** "menu" for table rows, "buttons" for the detail page. */
  layout: "menu" | "buttons";
};

export function LeadActions({ lead, name, companies, layout }: LeadActionsProps) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  async function onDelete() {
    try {
      await apiRequest(`/api/leads/${lead.id}`, { method: "DELETE" });
      toast.success(`Deleted "${name}"`);
      if (layout === "buttons") router.push("/leads");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not delete the lead");
      throw error;
    }
  }

  return (
    <>
      {layout === "menu" ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${name}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link href={`/leads/${lead.id}`}>
                <Eye /> View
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

      {editOpen ? <LeadFormDialog open={editOpen} onOpenChange={setEditOpen} companies={companies} lead={lead} /> : null}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete "${name}"?`}
        description={
          <p>
            This permanently deletes the lead and its AI scores and outreach drafts. Activity history is kept. This can&apos;t be undone.
          </p>
        }
        confirmLabel="Delete lead"
        onConfirm={onDelete}
      />
    </>
  );
}
