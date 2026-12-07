import { formatNumber, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

export type BarDatum = {
  key: string;
  label: string;
  count: number;
  /** Neutral gray: absence of data (e.g. "Not scored"). */
  muted?: boolean;
  /** Red: failures, so they never read as success. */
  destructive?: boolean;
};

/**
 * Horizontal bar list for one series of counts (dataviz spec: bars ≤24px thick,
 * square at the baseline, 4px rounded data-end, value at the tip, text in text
 * inks). Every value is real text in the DOM, so the list doubles as its table
 * view; hover/focus adds the share of total.
 */
export function BarList({ data, total, unit = "leads", label }: { data: BarDatum[]; total: number; unit?: string; label: string }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <ul className="flex flex-col gap-2.5" aria-label={label}>
      {data.map((d) => {
        const share = formatPercent(d.count, total);
        return (
          <li
            key={d.key}
            tabIndex={0}
            aria-label={`${d.label}: ${formatNumber(d.count)} ${unit} (${share})`}
            className="group relative grid grid-cols-[minmax(6rem,9rem)_1fr] items-center gap-3 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="truncate text-sm text-muted-foreground" title={d.label}>
              {d.label}
            </span>
            <span className="flex min-w-0 items-center gap-2">
              {d.count > 0 ? (
                <span
                  className={cn("h-4 min-w-1 rounded-r-[4px] transition-opacity group-hover:opacity-80", d.destructive ? "bg-destructive" : d.muted ? "bg-muted-foreground/50" : "bg-primary")}
                  style={{ width: `${(d.count / max) * 100}%` }}
                  aria-hidden
                />
              ) : null}
              <span className="shrink-0 text-sm font-medium tabular-nums">{formatNumber(d.count)}</span>
            </span>
            <span
              role="tooltip"
              className="pointer-events-none absolute top-full left-36 z-10 mt-1 hidden rounded-md border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow-md group-hover:block group-focus-visible:block"
            >
              <strong className="font-semibold">{formatNumber(d.count)}</strong> {unit} · {share} of total · {d.label}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
