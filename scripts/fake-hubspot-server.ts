/**
 * Local stand-in for the HubSpot CRM API, for demos and end-to-end checks
 * WITHOUT touching a real CRM (in-memory; contacts vanish on restart).
 *
 *   npm run hubspot:fake                    # http://localhost:4020
 *   HUBSPOT_ACCESS_TOKEN=fake-local-token HUBSPOT_API_BASE_URL=http://localhost:4020 npm run dev
 *
 * Any lead whose email starts with "fail-" is rejected by HubSpot validation (to demo failures and retries).
 */
import { createServer } from "node:http";

import { createFakeHubSpot } from "../src/test/fake-hubspot";

const port = Number(process.env.FAKE_HUBSPOT_PORT ?? 4020);
const { fetchImpl, state } = createFakeHubSpot({ token: "fake-local-token", portalId: 1234567, uiDomain: "app.hubspot.com" });

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  let body = chunks.length ? Buffer.concat(chunks).toString() : undefined;
  // Demo failure: "fail-" emails get an invalid-email validation error.
  if (body && /"(id|email)":"fail-/.test(body)) body = body.replace(/"fail-[^"]*"/g, '"not-an-email"');
  const response = await fetchImpl(`http://localhost${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body });
  console.log(`${req.method} ${req.url} → ${response.status} (contacts: ${state.contacts.size})`);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(await response.text());
}).listen(port, () => console.log(`Fake HubSpot API on http://localhost:${port} (token: fake-local-token; no real CRM is touched)`));
