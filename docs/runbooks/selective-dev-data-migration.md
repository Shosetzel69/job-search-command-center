# LOT2 — Selective DEV data transfer (Package A)

Source-only operator utility: `command-api/scripts/standalone-data-transfer.mjs`. It is intentionally excluded from the runtime image. The ordinary npm dependencies include pg and Argon2. No new cloud service, DB schema change, third-party storage or automated Retrieve.

## Scope and decisions

Retain stable account/identity/profile IDs, role/status, verified email and Google identities, tenant mapping, candidate and search profiles, preferences, applications, notes and seen/archive/review state. Keep canonical jobs and source postings only where needed by those records, including transitive repost ancestry. Missing references, incomplete provisioning, active deletion, or unverified email identities stop the transfer for reconciliation. Preserve source collection policy, capacity policy and bootstrap markers; keep target scheduler disabled. Exclude old credentials (including hashes), sessions, challenges, throttles, cache/FIT projections, run history, audit history, generation journals and old operational storage. Each EMAIL identity receives a unique random Argon2id placeholder; the random value is discarded and users must use verified email reset. No reset emails are sent by the utility.

## Before execution

1. Verify independently that source and target are different Nile database IDs, both named jobsearch_dev, on distinguishable host/port endpoints. Same shared gateway/port is not supported by this implementation; obtain an independently verifiable target binding before proceeding. Never use TEST/PROD. Target schema must already be initialized by the separately approved fresh bootstrap. Both ledgers and column schemas must match the pinned source code. Runtime and migration identities stay distinct. Provision short-lived scoped source read-only and target transfer credentials via a secure operator mechanism. URLs are environment variables only; never paste credentials into chat or put them in Git. TLS peer verification is required. URL options other than sslmode=verify-full are refused.
2. Quiesce all source writers (API, scheduler, Search, administration), verify no active Retrieve and keep the source frozen until final reconciliation/cutover. Keep target private with no app writers. These are externally enforced prerequisites, not automated locks; the tool checks run state, emptiness and source snapshots, but cannot prove the external freeze. Do not execute unless they are demonstrably true.
3. Review exact schema, account and job closure and the bounded snapshot. Create an operator-owned JSON manifest outside the repository, containing only non-secret fields:

```json
{
  "source": {"provider_database_id":"VERIFIED_SOURCE_ID","host":"SOURCE_HOST","port":5432,"role":"SOURCE_READ_ROLE","database":"jobsearch_dev"},
  "target": {"provider_database_id":"VERIFIED_TARGET_ID","host":"TARGET_HOST","port":5432,"role":"TARGET_TRANSFER_ROLE","database":"jobsearch_dev"},
  "source_sha":"EXACT_REVIEWED_40_CHARACTER_SHA",
  "source_frozen":true,
  "target_private":true,
  "provider_identity_verified":true
}
```

Set JSCC_TRANSFER_SOURCE_URL and JSCC_TRANSFER_TARGET_URL securely in the operator process. From the clean pinned repository checkout, with command-api dependencies installed:

```bash
node command-api/scripts/standalone-data-transfer.mjs review /secure/path/manifest.json
```

Review is read-only on both DBs and emits only aggregate counts, schema ledger digest and snapshot digest. No user payload or password hash is written to disk or logs. Maximum 25,000 materialized rows / 32 MiB (including repeated closure reads); exceedance stops. The utility deliberately refuses unknown schema or orphaned references. Managed Nile compatibility is unproven for these transfer statements until isolated validation and target-specific review.

## Transfer gate (not authorized by source implementation)

After a separate owner approval of the exact review digest and confirmed frozen source/private target:

```bash
node command-api/scripts/standalone-data-transfer.mjs execute /secure/path/manifest.json APPROVED_SHA256
```

Re-reads source, target emptiness and exact digest before writes. Shared data and reset credentials commit first, then each provider tenant is created as first DML in a separate transaction, followed by its personal transaction with explicit Nile tenant context. The source is never modified. The destination is new; no upserts or overwrite of existing account/job rows. Configuration singleton update and aggregate/content readback complete the import. Password hash content is not returned. Successful transfer is not permission to expose the service or run Retrieve.

## Backup, recovery and incremental transition

This tool is a bounded **single frozen-snapshot selective transfer**, not a change-data-capture engine. Preserve the old DEV/database and its provider-approved backup/snapshot before migration; verify restoration capability without storing credentials or personal data in Git, chat or the review journal. Prepare the new service privately in advance and minimize source downtime by finishing install/schema/identity checks before freeze. A changed snapshot invalidates approval; re-review only while target remains empty. No incremental delta replay is implemented; if the source changes, use a fresh approved target or reconcile explicitly. Do not treat repeated execution as incremental migration.

If the process fails after first target commit, stop. Keep the target inaccessible and record the stage; do not retry, truncate, delete, or automatically roll back tenant creation. Resume requires separately reviewed partial-state reconciliation or separately authorized fresh replacement. Before target accepts writes, rollback means keep or restore routing to the unchanged old DEV, and release its freeze only after target isolation is confirmed. After target accepts writes, returning to old DEV requires a separate reverse-delta reconciliation decision; never allow simultaneous writers. Preserve backups and evidence until integrated acceptance.

Acceptance: matching counts and contents, one-to-one tenant mapping, active search profile/preferences integrity, referenced job closure, preserved roles, per-tenant visibility, Google login, old EMAIL password rejected and verified reset successful, UI data and language retained. Run functional acceptance on new target before public cutover; do not run Retrieve without owner authorization. No automatic IAM, secret, DB provisioning, cutover, or destructive operation.
