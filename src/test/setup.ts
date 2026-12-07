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

// Tests must never reach the real Clay API (it spends credits). Clay tests inject a fake client instead.
delete process.env.CLAY_API_KEY;
delete process.env.CLAY_API_BASE_URL;
process.env.CLAY_AUTO_ENRICH_BEFORE_QUALIFICATION = "false";
// Same for HubSpot: tests must never write to a real CRM. HubSpot tests inject a fake client.
delete process.env.HUBSPOT_ACCESS_TOKEN;
delete process.env.HUBSPOT_API_BASE_URL;

afterEach(() => cleanup());
