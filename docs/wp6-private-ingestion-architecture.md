# WP6 private ingestion boundary — DEV candidate architecture

Status: proposed, not deployed. ATC-87-520-765-DQ-01. The 70-entry directory is independent of collection eligibility.

## AS-IS
The current user-refresh path signs shared Retrieve scopes and dispatches a shared collection. canonical_jobs and source_postings are shared. Profile state and evaluation reference shared jobs. Tenant context is established by command-api/src/db/tenant-gateway.js. Existing personal-table registry covers lifecycle verification. Private provider data must not be sent to shared collection/import, shared evaluation basis, or global deduplication.

## TO-BE
Reuse existing DEV infrastructure, transport, scheduler orchestration and role/geography normalization where pure. Introduce a private acquisition scope bound server-side to an authenticated ACTIVE profile and explicit owner authorization. No client-supplied tenant identity. Provider-level review must identify permitted acquisition route, retention and scope. No generic fallback to public crawler. No account creation, paid service or bypass. Keep all 70 directory entries, and surface independent readiness status.

Proposed storage: tenant-owned private_source_posting keyed by (tenant_id, provider_id, provider_posting_id), with source URL, title, explicit metadata, provenance, source publication date (nullable), observed time, expiry and status. Separate private_job_state keyed by tenant and private posting identifier if triage required. Do not reference or populate canonical_jobs. No raw HTML, cookies, credentials, or full descriptions by default. Dedup within owner scope only; any later comparison to shared data must not publish the private record. Unknown publication date does not qualify as a verified last-24h posting. Unknown geography is not EU eligibility. Keep explicit expired/closed records out of current feed.

Private results: add a tenant-scoped query and a separate Feed section using authenticated tenant transaction; no global totals, shared cache or shared profile-job model until independently validated. Reuse existing UI primitives. Prefer one bounded execution path, no new always-on service. Proposed retention 30 days for minimal metadata, subject to owner approval and provider-specific shorter limits; explicit expiry/closure suppresses immediately. Deletion/purge must include private tables and lifecycle registry. No migration yet.

## Gates
1. Exact-source route and terms review, robots, low request budget, real representative fixtures and negative fixtures.
2. Owner identity and signed source authorization, no user-supplied tenant. DEV-only, default off. Fail closed on missing policy or provider mismatch.
3. Schema design, migration/readiness/privilege inventory, tenant deletion, cross-tenant negative tests against Nile.
4. Integration of private collection to tenant-only storage and Feed; verify no shared writes, no shared evaluation, no cross-user leakage. Validate freshness, expiry, geographic eligibility, retry/limit behavior, audit redaction, operational cost.
5. Independent review, exact-head CI and explicit approval before merge/deploy or live collection.

## Current increment
Pure admission preflight only. No endpoint, new DB table, write path, network dispatch or activation. Input authority must be supplied by a future server-side policy repository, never request JSON. ITDS and Bulldogjob reference-only adapters added using observed official URL patterns; direct detail HTML unavailable, no live extraction or permission claim.

## Storage/Feed candidate increment
Staged DDL at command-api/migration-candidates/018_private_source_posting.sql (not automatically loaded). Private transaction repository contains bounded insert/update and read-only feed query; tests with mock tenant transactions assert isolation and recent, explicitly open/eligible records. No runtime HTTP endpoint, UI integration, scheduler or DB activation. Before promotion, register table in lifecycle/privilege/readiness inventory, extend purge, verify actual Nile transaction behavior and obtain explicit migration gate. No collector presently proves publication, availability and geography sufficiently for the verified private Feed. SOLCOM and BrainBridge are reference-only additions, official route evidence, synthetic fixtures.

## Private Feed read-path candidate
DEV-only GET /me/private-feed is disabled by default; server-side exact owner user/profile and explicit JSCC_PRIVATE_FEED_ENABLED flag are required before any DB transaction. It uses withTenantTransaction and the existing verified-open/eligible 24h read query. Frontend private section is independent of shared JobTable, counts and job actions, keyed by owner and guarded against stale requests. No write endpoint or collection activation. Staged migration remains outside automatic migration directory; native CI extension exercises the exact DDL and repository in the pinned ephemeral Nile test container only. Runtime schema promotion, lifecycle/retention purge and authorization policy repository still required. ProUnity is reference-only, no permission or data validity claim.

## Lifecycle candidate increment
Prior native CI at d1f09d98 verified staged 018 DDL and two-tenant read/write behavior, including stale, closed and unknown eligibility suppression. New DEV lifecycle flag JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED defaults off; Feed requires this flag as well as its own enable/owner gate. Account deletion residue check and DEV maintenance purge include the staged table only under that flag; schema remains staged. Tenant-only expiry delete primitive is not scheduled; native test extends retention isolation. Static SQL guard restricts staged-table references. Before enabling, promote DDL and register canonical personal-table lifecycle, privilege and schema readiness; ensure expiry scheduling and no shared ingestion, and remove temporary lifecycle flag dependency when canonical table always exists. No migration or deployment authorized.
