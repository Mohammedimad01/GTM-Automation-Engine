/**
 * Local stand-in for the Clay Public API, for demos and end-to-end checks
 * WITHOUT spending Clay credits. Responses use the structure observed in live
 * Clay responses, with fake sample values.
 *
 *   npm run clay:fake                       # listens on http://localhost:4010
 *   CLAY_API_KEY=fake CLAY_API_BASE_URL=http://localhost:4010/public/v0 npm run dev
 *
 * Fail a company on purpose by giving it a domain that starts with "fail-".
 */
import { createServer } from "node:http";

import { createFakeClay } from "../src/test/fake-clay";

const port = Number(process.env.FAKE_CLAY_PORT ?? 4010);
const failing = new Proxy({} as Record<string, "fail">, { get: (_t, key) => (typeof key === "string" && /^(https?:\/\/)?(www\.)?fail-/.test(key) ? "fail" : undefined) });
const { fetchImpl } = createFakeClay({ pollsUntilComplete: 2, responses: failing, personResponses: failing });

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? Buffer.concat(chunks).toString() : undefined;
  const response = await fetchImpl(`http://localhost${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body });
  console.log(`${req.method} ${req.url} → ${response.status}`);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(await response.text());
}).listen(port, () => console.log(`Fake Clay API on http://localhost:${port}/public/v0 (no credits are spent)`));
