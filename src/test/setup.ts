import { existsSync } from "node:fs";

import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Integration tests (npm run test:db) read DATABASE_URL from .env.local.
// Next's loadEnvConfig skips .env.local when NODE_ENV=test, so load it explicitly.
if (process.env.RUN_DB_TESTS === "1" && !process.env.DATABASE_URL && existsSync(".env.local")) {
  process.loadEnvFile(".env.local");
}

afterEach(() => cleanup());
