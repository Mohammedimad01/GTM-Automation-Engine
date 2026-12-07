// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Static checks against the latest drizzle-kit snapshot (the schema as
 * migrations leave it). They guard future schema changes, not just today's.
 */
type Snapshot = {
  tables: Record<
    string,
    {
      name: string;
      columns: Record<string, { name: string; type: string; primaryKey: boolean }>;
      indexes: Record<string, { columns: { expression: string; isExpression: boolean }[] }>;
      foreignKeys: Record<string, { columnsFrom: string[] }>;
      uniqueConstraints: Record<string, { columns: string[] }>;
    }
  >;
};

const metaDir = join(process.cwd(), "drizzle", "meta");
const latest = readdirSync(metaDir)
  .filter((f) => f.endsWith("_snapshot.json"))
  .sort()
  .at(-1)!;
const snapshot = JSON.parse(readFileSync(join(metaDir, latest), "utf8")) as Snapshot;
const tables = Object.values(snapshot.tables);

describe("database schema", () => {
  it("uses UUID primary keys on every table", () => {
    for (const table of tables) {
      const pk = Object.values(table.columns).filter((c) => c.primaryKey);
      expect(pk, table.name).toHaveLength(1);
      expect(pk[0].type, table.name).toBe("uuid");
    }
  });

  it("has created_at on every table", () => {
    for (const table of tables) {
      expect(Object.keys(table.columns), table.name).toContain("created_at");
    }
  });

  it("indexes every foreign key column (Postgres does not do this automatically)", () => {
    for (const table of tables) {
      const leadingColumns = new Set([
        ...Object.values(table.indexes).map((i) => i.columns[0]?.expression),
        ...Object.values(table.uniqueConstraints).map((u) => u.columns[0]),
      ]);
      for (const fk of Object.values(table.foreignKeys)) {
        expect(leadingColumns.has(fk.columnsFrom[0]), `${table.name}.${fk.columnsFrom[0]} needs an index`).toBe(true);
      }
    }
  });
});
