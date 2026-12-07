import { existsSync } from "node:fs";

import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import { connectToTestDatabase } from "./db-guard";

// Integration tests (npm run test:db) run against the Neon dev branch only.
// Next's loadEnvConfig skips .env.local when NODE_ENV=test, so load it explicitly.
if (process.env.RUN_DB_TESTS === "1") {
  if (!process.env.TEST_DATABASE_URL && existsSync(".env.local")) process.loadEnvFile(".env.local");
  await connectToTestDatabase();
}

afterEach(() => cleanup());
