import type { LucideIcon } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type StatCardProps = {
  label: string;
  icon: LucideIcon;
  /** `null` means "no data yet" and renders an em dash, never a made-up number. */
  value: number | string | null;
  hint?: string;
};

export function StatCard({ label, icon: Icon, value, hint }: StatCardProps) {
  const empty = value === null;
  return (
    <Card className="gap-3">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-xs font-medium text-muted-foreground">{label}</CardTitle>
        <Icon className="size-4 text-muted-foreground" aria-hidden />
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        <span
          className={empty ? "text-[28px] leading-none font-light tracking-[-0.02em] text-muted-foreground/60 tabular-nums" : "text-[28px] leading-none font-light tracking-[-0.02em] tabular-nums"}
          aria-label={empty ? `${label}: no data yet` : undefined}
        >
          {empty ? "No data" : value}
        </span>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </CardContent>
    </Card>
  );
}
