import { neon } from "@neondatabase/serverless";

/**
 * Print which Neon branch a script is about to modify, and refuse to touch the
 * production branch unless --production was passed explicitly.
 */
export async function confirmTargetBranch(url: string, script: string): Promise<void> {
  const [row] = (await neon(url)`select current_setting('neon.branch_id', true) as branch`) as { branch: string | null }[];
  const branch = row?.branch ?? "unknown";
  const production = process.env.NEON_PRODUCTION_BRANCH_ID;
  const isProduction = !!production && branch === production;
  console.log(`[${script}] target Neon branch: ${branch}${isProduction ? " (PRODUCTION)" : ""}`);
  if (isProduction && !process.argv.includes("--production")) {
    throw new Error(`Refusing to run ${script} against the production branch. Re-run with --production if this is intended.`);
  }
}
