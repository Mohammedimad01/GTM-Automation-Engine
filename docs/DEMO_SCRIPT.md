# Demo walkthrough (8–10 minutes)

A script for a live demo or screen recording. Use the deployed app with fictional demo data ([`docs/demo/demo-leads.csv`](demo/demo-leads.csv)), signed in as the owner. Steps marked **(costs)** call paid APIs: about 0.5 Clay credit per company enrichment, one AI request per qualification or draft, one HubSpot contact per sync (delete it afterwards).

## Before you start

- Sign in at `/login`. The top bar shows **Owner**.
- Settings: database connected, AI provider configured, Clay balance shown, HubSpot **Re-check connection** passes.
- An ICP exists and is active (or create one in step 3).
- Optional: a published n8n workflow for step 8.

## 1. The problem (30 s)

"Outbound teams repeat the same loop for every prospect: research the company, decide if it fits the ICP, write a first message, put the contact in the CRM. This app automates each step but keeps a person in control of anything that costs money or leaves the system."

Show the **Dashboard**: every number is a live database query.

## 2. Import prospects (1 min)

Leads → **Import CSV** → upload `demo-leads.csv` → show auto-mapped columns, the preview with duplicates and invalid rows, then import. "Nothing is saved until I confirm; the import is one transaction."

## 3. Define the ICP (1 min)

ICP Builder → **New ICP profile**: industries *Software Development*, location *Germany*, 50–2,000 employees, titles *VP Sales, Head of Revenue Operations*, excluded industry *Online Gambling*. **Set as active ICP**. "The AI only evaluates against this; exclusions are enforced in code, not trusted to the model."

## 4. Enrich a company with Clay **(costs)** (1 min)

Open a company that has only a name and domain → **Enrich with Clay**. Point at the dialog: estimated credits, missing fields, *Overwrite existing values* off. Run it, then show the filled fields and the **Enrichment history** entry with the measured credits. "Manual values are never overwritten unless I ask."

## 5. Qualify with AI **(costs)** (1.5 min)

Open a lead at that company → **Qualify lead**. Walk through the result:
- score and fit category (thresholds are app rules),
- each criterion with *Verified*, *Assumption* or *Missing* and the evidence,
- **Missing information**: "it reports what it doesn't know instead of guessing",
- the model and provider, and that every run is kept in history.

Optionally qualify the *Luce Gaming* lead: the exclusion rule caps the score.

## 6. Draft, edit, approve (1.5 min) **(costs)**

**Generate outreach** (email). Edit a sentence → **Save edits** → **Approve**. "There is no send button anywhere in the app. Approved drafts are copied or opened in my own email client."

## 7. Sync to HubSpot **(costs)** (1 min)

**Sync to HubSpot** → the dialog lists the exact properties → **Approve and sync** → **Open in HubSpot** to show the contact. Sync again after editing the lead: "same contact, updated; HubSpot matches by email, so retries can't create duplicates." Show the *Daniel Okafor* lead (no email): sync is refused with the reason.

## 8. Automation with n8n (1 min)

Automation Center → **Run in n8n** on a lead → the run appears with its n8n execution id and steps. "n8n orchestrates; the app owns the data and the AI. Every step is authenticated and idempotent: a duplicate webhook is answered 'already processed'." Show a failed run's readable error if one exists.

## 9. Analytics and history (30 s)

Analytics: qualification breakdown, Clay runs and credits, drafts by status, CRM syncs, workflow successes and failures. CRM Integration: every sync attempt with its outcome.

## 10. Security and access (30 s)

Sign out: the app becomes a **read-only demo**: no write buttons, and the API answers 401 to writes. "Visitors can explore; only the owner can change data or spend credits. Secrets never reach the browser."

## Afterwards

Delete demo contacts created in HubSpot during the demo. Clay credits spent are shown in Settings.
