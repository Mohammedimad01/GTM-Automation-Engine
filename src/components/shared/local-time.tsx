"use client";

import { useSyncExternalStore } from "react";

import { formatDateTime, formatRelative } from "@/lib/format";

const subscribe = () => () => {};

/**
 * Renders a timestamp in the viewer's timezone. The server renders the ISO
 * date; the browser swaps in local/relative text after hydration.
 */
export function LocalTime({ date, relative = false }: { date: Date | string; relative?: boolean }) {
  const d = typeof date === "string" ? new Date(date) : date;
  const isClient = useSyncExternalStore(subscribe, () => true, () => false);
  const text = isClient ? (relative ? formatRelative(d) : formatDateTime(d)) : d.toISOString().slice(0, 10);
  return (
    <time dateTime={d.toISOString()} title={isClient ? formatDateTime(d) : undefined}>
      {text}
    </time>
  );
}
