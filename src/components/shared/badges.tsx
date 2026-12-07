import { Badge } from "@/components/ui/badge";
import { fitCategoryLabels, leadStatusLabels, type FitCategory, type LeadStatus } from "@/lib/domain";
import { cn } from "@/lib/utils";

const statusVariant: Record<LeadStatus, "default" | "secondary" | "success" | "warning" | "destructive" | "outline"> = {
  new: "secondary",
  enriched: "secondary",
  qualified: "default",
  disqualified: "outline",
  contacted: "default",
  engaged: "default",
  meeting_booked: "success",
  won: "success",
  lost: "destructive",
};

export function LeadStatusBadge({ status }: { status: LeadStatus }) {
  return <Badge variant={statusVariant[status]}>{leadStatusLabels[status]}</Badge>;
}

const fitVariant: Record<FitCategory, "success" | "default" | "warning" | "destructive"> = {
  high_fit: "success",
  medium_fit: "default",
  low_fit: "warning",
  not_a_fit: "destructive",
};

export function FitBadge({ category }: { category: FitCategory | null }) {
  if (!category) return <span className="text-xs text-muted-foreground">Not scored</span>;
  return <Badge variant={fitVariant[category]}>{fitCategoryLabels[category]}</Badge>;
}

/** ICP score 0–100; null renders an em dash (never a made-up number). */
export function ScoreBadge({ score }: { score: number | null }) {
  if (score === null) return <span className="text-muted-foreground" aria-label="Not scored">—</span>;
  const tone = score >= 80 ? "text-success" : score >= 60 ? "text-primary" : score >= 40 ? "text-warning" : "text-destructive";
  return <span className={cn("font-medium tabular-nums", tone)}>{score}</span>;
}
