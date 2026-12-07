"use client";

import { useEffect, useEffectEvent, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";

export type ToolbarFilter = {
  name: string;
  label: string;
  value: string;
  defaultValue: string;
  options: { value: string; label: string }[];
};

type ListToolbarProps = {
  basePath: string;
  search: string;
  searchPlaceholder: string;
  filters: ToolbarFilter[];
  /** Filters only (no free-text search box). */
  hideSearch?: boolean;
};

/**
 * Search + filter controls that write to the URL (?search=&status=...), so
 * results are shareable and survive refresh. The server re-renders the list.
 * Changing any filter resets pagination to page 1.
 */
export function ListToolbar({ basePath, search, searchPlaceholder, filters, hideSearch = false }: ListToolbarProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [text, setText] = useState(search);
  function navigate(next: { search?: string; filters?: Record<string, string> }) {
    const params = new URLSearchParams();
    const searchValue = (next.search ?? search).trim();
    if (searchValue) params.set("search", searchValue);
    for (const f of filters) {
      const value = next.filters?.[f.name] ?? f.value;
      if (value && value !== f.defaultValue) params.set(f.name, value);
    }
    const qs = params.toString();
    startTransition(() => router.replace(qs ? `${basePath}?${qs}` : basePath, { scroll: false }));
  }

  // Debounce typing so we don't query on every keystroke.
  // useEffectEvent: always sees the latest filters without re-arming the timer.
  const onSearchSettled = useEffectEvent((value: string) => navigate({ search: value }));
  useEffect(() => {
    if (text.trim() === search.trim()) return;
    const timer = setTimeout(() => onSearchSettled(text), 300);
    return () => clearTimeout(timer);
  }, [text, search]);

  const hasFilters = !!search || filters.some((f) => f.value !== f.defaultValue);

  return (
    <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
      <div className={hideSearch ? "hidden" : "relative flex-1"}>
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          className="pl-8"
        />
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        {filters.map((f) => (
          <NativeSelect
            key={f.name}
            aria-label={f.label}
            value={f.value}
            onChange={(e) => navigate({ filters: { [f.name]: e.target.value } })}
            className="sm:w-44"
          >
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        ))}
        {hasFilters ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setText("");
              startTransition(() => router.replace(basePath, { scroll: false }));
            }}
          >
            <X aria-hidden /> Clear
          </Button>
        ) : null}
        <span className="flex size-5 items-center justify-center" aria-live="polite">
          {isPending ? <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading results" /> : null}
        </span>
      </div>
    </div>
  );
}
