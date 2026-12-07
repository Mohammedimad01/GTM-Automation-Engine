import { neon } from "@neondatabase/serverless";

/**
 * Safety guard for integration tests (npm run test:db):
 * 1. They use TEST_DATABASE_URL only. Never DATABASE_URL, never a fallback.
 * 2. Before any test runs, ask the database which Neon branch it is
 *    (`neon.branch_id`) and abort if it is the production branch.
 */
export async function connectToTestDatabase(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error("Integration tests need TEST_DATABASE_URL (the Neon dev branch). Refusing to fall back to DATABASE_URL.");
  }
  const productionBranch = process.env.NEON_PRODUCTION_BRANCH_ID;
  const [row] = (await neon(url)`select current_setting('neon.branch_id', true) as branch`) as { branch: string | null }[];
  if (productionBranch && row?.branch === productionBranch) {
    throw new Error(`TEST_DATABASE_URL points at the PRODUCTION branch (${productionBranch}). Refusing to run integration tests.`);
  }
  // Everything under test (getDb(), getServerEnv()) reads DATABASE_URL.
  process.env.DATABASE_URL = url;
}
