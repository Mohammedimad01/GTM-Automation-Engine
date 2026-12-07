import { connection } from "next/server";
import { CircleCheck, CircleDashed, TriangleAlert } from "lucide-react";

import { checkDatabaseHealth } from "@/db/health";
import { Badge } from "@/components/ui/badge";

/** Server Component: runs a live query against the database on every request. */
export async function DatabaseStatus() {
  await connection();
  const health = await checkDatabaseHealth();

  if (health.status === "not_configured") {
    return (
      <div className="flex items-center gap-3 text-sm">
        <CircleDashed className="size-4 text-muted-foreground" aria-hidden />
        <span>
          Not configured. Set <code className="font-mono text-xs">DATABASE_URL</code> in{" "}
          <code className="font-mono text-xs">.env.local</code>.
        </span>
      </div>
    );
  }

  if (health.status === "error") {
    return (
      <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <div className="flex flex-col gap-1">
          <span className="font-medium">Could not reach the database</span>
          <span className="text-muted-foreground">{health.message}</span>
        </div>
      </div>
    );
  }

  const facts = [
    ["Database", health.database],
    ["PostgreSQL", health.serverVersion],
    ["Tables", String(health.tableCount)],
    ["Migrations applied", String(health.appliedMigrations)],
    ["Round-trip", `${health.latencyMs} ms`],
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <CircleCheck className="size-4 text-success" aria-hidden />
        <span className="text-sm font-medium">Connected</span>
        <Badge variant="success">Live query succeeded</Badge>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {facts.map(([label, value]) => (
          <div key={label} className="rounded-md border px-3 py-2">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-mono text-sm tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
