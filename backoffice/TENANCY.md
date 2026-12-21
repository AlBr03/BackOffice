# Intertex tenant rollout

This branch is for isolated development. Do not promote its previews or point it at either existing database. Both existing Vercel projects deploy main and had production secrets targeted at preview too. The build rejects unconfigured previews. The application rejects unapproved production environments. The duplicated staging URL and key checks catch missing overrides, but cannot independently establish provenance. Check the Supabase project reference and credential source before configuring them.

## Repeatable local checks

From backoffice with Node 24 and installed dependencies:

```powershell
node --test tests/*.test.mjs tests/*.test.cjs
node node_modules/eslint/bin/eslint.js .
node node_modules/typescript/bin/tsc --noEmit
```

For the loopback HTTP smoke test use a fresh shell with no production environment or credentials. The test owns ports 54321 and 35479. Stop local Supabase first if it occupies that port. The mock supplies two synthetic organizations and exercises the built proxy, anonymous login branding and access denial. It does not emulate signed-in Supabase sessions.

```powershell
$env:NEXT_PUBLIC_SUPABASE_URL='http://127.0.0.1:54321'
$env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='mock'
$env:SUPABASE_SERVICE_ROLE_KEY='mock'
$env:NEXT_PUBLIC_INTERTEX_ROOT='localhost'
node node_modules/next/dist/bin/next build --webpack
node tests/tenant-http.mjs
```

Use a new local PostgreSQL 19 cluster on loopback with a password and an isolated superuser named dev_admin. Point PGHOST at 127.0.0.1 and PGPORT at the new port. Check the server address, data directory and user in psql. Never run these fixtures on hosted Supabase. The baseline uses the repository's schema-only export and minimal Auth and Storage stand-ins. It assumes the roles below do not exist. Use fresh database names each run.

```powershell
psql -X -v ON_ERROR_STOP=1 -d postgres -c "create role postgres; create role authenticated; create role anon; create role service_role bypassrls"
createdb it_test_base
psql -X -v ON_ERROR_STOP=1 -d it_test_base -f tests/tenant-baseline.sql
createdb -T it_test_base it_test_two
psql -X -v ON_ERROR_STOP=1 -d it_test_two -f supabase/migrations/20261221130000_tenants.sql -f supabase/migrations/20261221140000_delivery.sql -f tests/tenant-security.sql
createdb -T it_test_base it_test_legacy
psql -X -v ON_ERROR_STOP=1 -d it_test_legacy -f tests/legacy-ownership.sql
```

## Isolated Supabase staging

1. Create a fresh empty project using an approved plan. Record its project reference separately from the two existing projects. Keep signup, external mail delivery, database webhooks and production integrations disabled. Create a **private** print-files bucket. Use synthetic identities and content only.
2. With a reviewed staging connection and psql 19, restore the schema-only backoffice-demo-import-20261209.sql from the repository root and apply backoffice-demo-storage-policies.sql. Inspect the scripts again if their revisions change. Apply the 20261209180000 administrator protection and 20261221120000 suggestions migrations if absent. Verify pg_trgm, app_private helpers, grants, existing functions, role policies, order numbering and storage rules. The repository history is incremental and includes duplicate business settings migrations. Do not replay all older migrations over this baseline.
3. On this empty schema run 20261221130000_tenants.sql then 20261221140000_delivery.sql with ON_ERROR_STOP. The first migration requires an explicit legacy mapping if any business rows exist. Do not use the test bootstrap against Supabase. Check that the auth.users table has no pre-existing auto-profile trigger that inserts a profile without a partner. Keep public signup disabled.
4. Create separate synthetic, confirmed Auth identities for the operator and both administrators via the Auth console with no invitation emails. For the operator only, a database owner inserts one platform_admins row with the operator's Auth user_id. Never derive platform permissions from user metadata. Record this grant in platform_audit and require MFA in the operator access environment. Platform accounts manage organizations in /platform. They receive no implicit access to tenant orders.
5. On a clean checkout configure the variables below. Use only this new project's keys. For a hosted preview prefer a dedicated staging Vercel project with no inherited production integrations. If using branch overrides, apply them in **both** projects for feature/multi-tenant-intertex and ensure unrelated production secrets are unavailable, including Graph, SMTP, cron and registration. Never copy production secrets into a preview. Remove or isolate the shared defaults before relying on hosted previews. No automatic live mail.
6. Start Next.js from backoffice with npm run dev. Visit admin.localhost:3000/login and use Partnerbeheer. Create demo and testpartner, add stores, link each confirmed administrator by UUID, configure an example.test mailbox, then activate the synthetic partners. Sign in at demo.localhost:3000 and testpartner.localhost:3000. Existing business settings control the 17 workflow templates. The mail page controls the additional new-order mailbox. Account removal deactivates membership and preserves Auth history. An ordinary identity has one membership even after deactivation.
7. Test a real authenticated session at both hosts, tampered order and file IDs, direct Supabase REST, autocomplete, role changes, private Storage, signed URLs, logout, disabled memberships, tracking, approvals, conversations and password recovery. Confirm browser CORS permits the x-intertex-partner header. RLS uses that label only in combination with auth.uid(), active membership and an active partner. Verify the service API sees the expected partner filters. No Storage bucket may be public.
8. Vercel Cron is for production. In staging call GET /api/mail/process repeatedly using a staging-only Authorization bearer matching CRON_SECRET. Call /api/reminders/orders separately. Check email_outbox and email_delivery_log by partner. Mock outcomes wipe message bodies. Inspect pending synthetic payloads before processing to check links. Never test with real customer data.

### Environment names

| Variable | Development value or purpose |
| --- | --- |
| NEXT_PUBLIC_INTERTEX_ROOT | localhost locally, otherwise the approved wildcard staging suffix without protocol |
| NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY | New isolated Supabase project |
| SUPABASE_SERVICE_ROLE_KEY | Server-only staging service key |
| INTERTEX_STAGING_URL, INTERTEX_STAGING_SERVICE_KEY | Independently confirm the same staging URL and service key |
| CRON_SECRET | Independent high-entropy secret, also used by Vercel Cron |
| ENABLE_PUBLIC_REGISTRATION, INTERTEX_LIVE_MAIL, INTERTEX_AUTH_MAIL, INTERTEX_PRODUCTION_APPROVED | Keep false |
| INTERTEX_LEGACY_PARTNER_ID | Optional approved legacy organization UUID for old apex tracking links |
| RESEND_DOMAIN_KEY, RESEND_API_KEY, RESEND_WEBHOOK_SECRET | Server-only domain management, sending, and webhook secrets. Omit for local tests |
| INTERTEX_FROM, INTERTEX_DOMAIN_ID | Explicit central sender and its Resend domain ID if central mode is selected |

## Mail setup after approval

- Verify consent for the exact sender mailbox, display name, recipients and reply-to. Check the organization owns the domain. Only the operator can authorize the sender. A partner administrator can change their own notification destinations. The central sender is an explicit choice. An unverified identity never silently falls back.
- In Resend add the exact From domain with sending enabled. Publish only the [Resend verification records](https://resend.com/docs/dashboard/domains/introduction) for DKIM and the return path, including any required MX on that dedicated subdomain. Preserve root MX, existing mailbox routing and SPF. Review DMARC alignment and existing DNS with the owner. Do not enable inbound receiving or replace the partner's Outlook or Google mailbox. Resend sending requires no mailbox password. No Gmail OAuth is involved.
- Enter the Resend domain ID, approved From and Reply-To in Partnerbeheer. Verification uses [domain retrieval](https://resend.com/docs/api-reference/domains/get-domain) and can [request re-verification](https://resend.com/docs/api-reference/domains/verify-domain). Retry after DNS propagation. An unsuccessful save leaves the previous approved configuration intact. Check exact domain and sending status before each live submission. Configure the central domain and sender separately. Each noncentral verified domain is unique to one partner.
- For existing Graph or SMTP compatibility, pin one authorized legacy tenant via INTERTEX_LEGACY_PARTNER_ID, MAIL_PROVIDER, MAIL_SENDER_ADDRESS and INTERTEX_LEGACY_VERIFIED only after manual verification. Graph requires the existing tenant/client credentials, consented [Mail.Send](https://learn.microsoft.com/en-us/graph/api/user-sendmail) and Exchange mailbox scoping. SMTP uses the existing credentials and TLS. These transports cannot provide Resend-style deduplication or webhooks. Ambiguous submissions require review.
- Configure [signed Resend events](https://resend.com/docs/webhooks/verify-webhooks-requests) at /api/mail/webhook for delivered, failed, bounced, complained, delayed and suppressed events. Signature and timestamp precede parsing. Match the accepted provider ID to the original tenant. Events are logged separately from acceptance. Monitor bounce/complaint logs and remove invalid recipients. Establish retention and purge rules for failed bodies, logs and provider data before live use.
- The worker claims a single event per lease and processes bounded batches. Retry delays are 1, 5, 15, 60 and 360 minutes. Investigate blocked, failed, expired leases and delayed queues. Reconcile ambiguous provider outcomes before any manual replay. The 23 hour replay cutoff stays inside [Resend's 24 hour window](https://resend.com/docs/dashboard/emails/idempotency-keys). Order creation uses a transactional expansion event. Other workflows enqueue at their existing notification call sites after writes. A crash between those writes and enqueue remains possible.

## Cutover and rollback gates

Keep intersport-backoffice, backoffice-demo, main, DNS, authentication and the current databases unchanged. Verify the live schema, applied migrations, private bucket and actual project references separately. Rehearse a schema-only clone with synthetic history first. The legacy migration supports **one** reviewed owner per source database. Set intertex.legacy_slug and intertex.legacy_name in the same migration session only after validating the mapping. It locks and backfills business tables under a transaction and temporarily suspends user triggers for the backfill. Inspect any previously disabled triggers first. Existing foreign key inconsistencies or nonstandard paths must be resolved explicitly. Confirm counts, timestamps, order numbers, file objects, Auth links, settings and tracking tokens before activation. Distinct databases require a separate reviewed reconciliation of identities, UUIDs, order numbers, token conflicts and objects. No automatic production merge.

Prefer a separate target with verified backup and point-in-time recovery. Rehearse a write freeze, final delta transfer and restoration. Keep old deployments and databases available. Do not enable both workers. If verification fails before opening writes, discard the isolated candidate and retain the original traffic routing. After writes start, freeze, reconcile new writes and delivery IDs, then restore or switch back under an approved recovery plan. Do not run the old build against the changed schema.

Only after approval, verify [wildcard routing and TLS](https://vercel.com/docs/multi-tenant/domain-management), reserve admin, keep all current DNS records and migrate the exact demo alias separately. Configure [Auth callbacks](https://supabase.com/docs/guides/auth/redirect-urls) per approved host. Verify per-minute cron plan support, independent secrets, alerting, an approved processor agreement and retention policy. The apex serves a minimal entry message and optional legacy tracking redirect. The shared deployment needs INTERTEX_PRODUCTION_APPROVED=true. Live transactional sending and Auth recovery each have an independent opt-in. Do not activate production tenants or sending based only on the synthetic suite.
