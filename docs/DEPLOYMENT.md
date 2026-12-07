# Deployment

**Status:** planned for Phase 7.

## Local

```bash
npm install
cp .env.example .env.local   # set DATABASE_URL
npm run db:migrate
npm run db:seed
npm run dev
```

## Vercel (planned)

1. Import the GitHub repository into Vercel (framework preset: Next.js).
2. Add the variables from `.env.example` under Project → Settings → Environment Variables.
3. Use Neon's pooled connection string for `DATABASE_URL`.
4. Run Drizzle migrations against production before the first deploy.

## Pre-deploy checklist

- `npm run build`, `npm test` and `npm run lint` all pass
- No `.env*` files committed (only `.env.example`)
- All required env vars set in Vercel
