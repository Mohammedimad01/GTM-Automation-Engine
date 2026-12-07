import { timestamp, uuid } from "drizzle-orm/pg-core";
import { v7 as uuidv7 } from "uuid";

/**
 * UUID primary key.
 * - App inserts get a UUIDv7 (time-ordered → index-friendly, sortable by creation).
 * - Raw SQL inserts (e.g. from n8n) fall back to the database default gen_random_uuid().
 */
export const id = () =>
  uuid("id")
    .primaryKey()
    .defaultRandom()
    .$defaultFn(() => uuidv7());

/** created_at / updated_at, both timestamptz. updated_at is also maintained by a DB trigger. */
export const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const createdAt = timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
