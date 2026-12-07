/**
 * Live AI check (NOT part of the automated tests): sends one realistic
 * qualification request to each configured provider and validates the result.
 * Uses no database. Costs a few hundred tokens per provider.
 *
 * Usage: npm run ai:smoke            (all providers with keys)
 *        npm run ai:smoke -- gemini  (one provider)
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  // Imported after env loading so the providers see the keys.
  const { GeminiProvider, DEFAULT_GEMINI_MODEL } = await import("../src/server/ai/gemini");
  const { OpenAiProvider, DEFAULT_OPENAI_MODEL } = await import("../src/server/ai/openai");
  const { generateStructured } = await import("../src/server/ai/index");
  const { qualificationAiSchema } = await import("../src/lib/qualification");
  const { QUALIFICATION_SYSTEM_PROMPT } = await import("../src/server/qualification");

  const only = process.argv[2];
  const providers = [
    process.env.OPENAI_API_KEY && new OpenAiProvider(process.env.OPENAI_API_KEY, process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL),
    process.env.GEMINI_API_KEY && new GeminiProvider(process.env.GEMINI_API_KEY, process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL),
  ].filter((p): p is InstanceType<typeof OpenAiProvider> | InstanceType<typeof GeminiProvider> => !!p && (!only || p.name === only));
  if (!providers.length) throw new Error("No provider configured. Set OPENAI_API_KEY and/or GEMINI_API_KEY in .env.local.");

  // Sample data (fictional company on a reserved .example domain). Employee count is deliberately missing.
  const input = {
    lead: { name: "Jordan Sample", jobTitle: "VP of Sales", seniority: null, city: "Munich", country: "Germany", emailDomain: "sample-logistics.example", hasLinkedinProfile: true, notes: null },
    company: { name: "Sample Logistics GmbH", domain: "sample-logistics.example", website: null, industry: "Logistics Software", employeeCount: null, city: "Munich", country: "Germany", description: "B2B SaaS for freight route planning." },
    icp: {
      name: "EU B2B SaaS",
      idealCustomerDescription: "B2B SaaS companies with a growing outbound sales team.",
      targetIndustries: ["Software", "SaaS"],
      targetLocations: ["Germany", "Netherlands"],
      minEmployees: 50,
      maxEmployees: 1000,
      targetJobTitles: ["VP Sales", "Head of Sales", "CRO"],
      targetSeniorities: ["VP", "C-level"],
      businessCharacteristics: ["Has an outbound sales team"],
      excludedIndustries: ["Gambling"],
      excludedLocations: [],
      exclusionCriteria: [],
    },
  };

  let failed = 0;
  for (const provider of providers) {
    process.stdout.write(`\n▶ ${provider.name} (${provider.model}) … `);
    try {
      const r = await generateStructured({
        task: "lead_qualification",
        system: QUALIFICATION_SYSTEM_PROMPT,
        prompt: `Evaluate this lead against the ICP. Data (JSON):\n${JSON.stringify(input, null, 2)}`,
        schemaName: "lead_qualification",
        providerSchema: qualificationAiSchema,
        schema: qualificationAiSchema,
        providers: [provider],
      });
      console.log(`OK in ${r.latencyMs} ms, tokens ${JSON.stringify(r.usage)}, attempts ${r.attempts}`);
      console.log(`  score ${r.data.score}; missing: ${r.data.missingInformation.join(", ") || "none"}`);
      console.log(`  ${r.data.criteria.map((c) => `${c.criterion}=${c.result}/${c.basis}`).join(" · ")}`);
      const sizeCriterion = r.data.criteria.find((c) => /size|employee/i.test(c.criterion));
      if (sizeCriterion && sizeCriterion.result !== "unknown") console.log("  ⚠ employee count was missing but the model did not mark size as unknown");
    } catch (error) {
      failed++;
      console.log(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failed) process.exit(1);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
