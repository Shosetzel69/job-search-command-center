# JSCC DEV — Canonical operational execution routes (OERR)

Owner approval: APPROVE_OERR_INCREMENTAL_IMPLEMENTATION_DEV, #589 comment 7278199072.
Discovery baseline: 3e4c566126700cf8779325bf6e4adb5f981af78c; report #589 comment 7277907874.
Status: owner-approved target; source documentation candidate. A target route is not an implemented or live-verified route. DEV only.

## Contract

The owner decides and approves; ChatGPT performs routine execution and collects evidence. Zero owner-run scripts, zero manual artifact/log transfer, zero implicit route switching. Before execution select the route ID, release class, environment, exact scope and authorization. Keep mutation authority fixed for the entire operation, including failure recovery. A predefined read-only evidence channel is not a switch of mutation authority. On an unavailable route stop that operation, diagnose and repair the route; continue unrelated work on its own route. Unknown mutation outcome requires reconciliation before retry; never blindly repeat a mutation. A permanent route change requires explicit architecture decision. Cloud Shell is not a routine fallback. Preserve independent review and existing strict gates for PROD, TEST/PROD DB, IAM, executor exposure, secrets, uncontrolled cost and deletions. No implicit cross-environment authorization.

## Route register

| ID | Operation / scope | Trigger and executor | Evidence / recovery | Readiness |
|---|---|---|---|---|
| R01 | Git source, branches, PR, issue evidence | Standard GitHub connector, dedicated branch | commit/PR ID, exact head; correct branch on same route | Existing |
| R02 | Mandatory PR/push checks, including native Nile CI | Approved GitHub Actions; Cloud Build checks where specified | CI run/job/log/artifact; authorized rerun of existing failed job | Existing; generic new dispatch unavailable |
| R03 | Compatible Service-only DEV release | Protected GitDeploy workflow_run on successful Validate Command API push/main; WIF; scripts/deploy/GitDeploy.sh -> jscc-dev-service.sh -> cloudbuild.531.dev-service.yaml -> Cloud Run | exact SHA/build/digest, staged health, effective traffic; conditional rollback on same engine | Existing; effective settings and standalone recovery still to verify |
| R04 | Ad-hoc Python/Bash and exploratory tests | Remote Executor bounded workspace/sandbox, approved commands | file generation, snapshot hash, exit code, bounded output; repair workspace binding | Blocked: workspace_not_configured (#718) |
| R05 | GCP runtime/log/performance observations | Remote Executor diagnostic Job via typed catalog | operation ID, sanitized evidence, terminal status | Partial; catalog convergence pending |
| R06 | Bounded Nile read-only diagnostics | Remote Executor via mediated Command API, exact approved task | operation ID and sanitized metrics; verify transaction/read-only boundary | Partial; chat task unavailable |
| R07 | Paired DEV Service/Search release, no managed schema change | Target: one controlled GCP release orchestrator; reuse cloudbuild.yaml and cloudbuild.service.yaml and guarded exact-digest Search align/stage adapters | paired provenance, protected Retrieve exclusion, health and previous pair recovery | Target; integration pending |
| R08 | Migration-required DEV release | Same target release orchestrator; existing jscc-db-migrate-dev and exact migration-specific approved adapter, inspect/apply/readback before cutover | ledger/schema evidence, prior image pair and migration compatibility; never blind replay | Target; generic migrate denied |
| R09 | Retrieve | Product API admission -> canonical jscc-search-dev Cloud Run Job | run ID, source/tenant evidence, existing protected cancellation | Existing path; functional acceptance pending (#520) |
| R10 | Ops artifact build | Target external protected CI/GCP pipeline -> cloudbuild.ops.yaml / cloudbuild.workspace-manager-r2.yaml with existing isolated build identity | source SHA, build ID, immutable digest; reconcile uncertain submission | Recipes existing; external autonomous entrypoint pending |
| R11 | Ops deployment and recovery | Same external pipeline, independent of gateway availability; reuse reviewed pair and workspace adapters | effective pair/traffic, prior digest compensation, protected state and lease evidence | Target; #719 candidate not live |
| R12 | IAM and destructive cleanup | Target dedicated bounded admin route through existing approved execution boundary; exact action authorization | before/after, effective permission or deletion proof, no blind retry | Not established; separate owner gate |
| R13 | Scheduled Retrieve | Optional Cloud Scheduler -> same R09 admission, never separate Search engine | scheduled origin and shared run/coalescing evidence | Deferred #523 |
| R14 | Independent review and UI acceptance | Existing independent reviewer and browser QA channels, explicit capability/auth preflight | review identity, exact candidate, PASS/FAIL/BLOCKED | Partial; session capability dependent |

## Release classification and admission

Before any release-triggering merge or dispatch classify the candidate SERVICE_ONLY_COMPATIBLE, PAIRED_NO_SCHEMA, or MIGRATION_REQUIRED. R03 applies only to SERVICE_ONLY_COMPATIBLE. R07/R08 must use one mutually exclusive release orchestration contract and reuse the product artifact lineage; a Service-only automatic workflow must not race or mutate a candidate requiring the paired route. Until this admission and integrated execution are implemented, do not claim R07/R08 autonomy. Preserve protected Retrieve, exact immutable source, digest, candidate schema compatibility, owner/review gates and isolated identities. The old cloudbuild.promotion.yaml and scripts/gcp/promote.sh hard-stop with exit 86; never reactivate them as a workaround. Keep GCloudDeploy as historical/emergency documentation only, not routine fallback. No automatic route change in incidents.

## Package sequence and ownership

- E0: this register and route contract; documentation-only PR, no runtime changes.
- E1: #589 / #718 — restore workspace, align MCP catalog, prove bounded execution and diagnostic evidence, including Nile.
- E2: #589 / #699 / #520 — release classification and admission, paired release/migration/recovery integration; avoid duplicate product controller. No heavy Retrieve for route acceptance.
- E3: #589 / #719 — independent ops pipeline, reuse existing build recipes and guarded recovery; no self-dependency.
- E4: #589 / #501 / #626 — retain only necessary Operator/Publisher actions, compare protected pipeline admission; effective IAM proof and explicit risk approval before changes.
- E5: #478 / #492 / #145 / #589 — reconcile docs and retire redundant routine entrypoints only after replacement proof; retain independent reviewer identity, no deletion by this document.
- E6: integrated live acceptance on selected DEV routes. TEST/PROD follow separate approvals.

## Acceptance and evidence

For every selected route record route_id, environment, operation scope, exact candidate SHA/digest when applicable, approval reference, executor identity, operation/run ID, terminal state and readback/evidence. Demonstrate initiation from chat, evidence retrieval without owner transport, successful execution and same-route failure handling. Report PASS/FAIL/BLOCKED/N/A separately; source tests are not live proof. Record blockers with missing capability and remediation owner; never substitute manual scripts. No increase to approved cost scope; no new infrastructure assumed. Verify effective WIF/IAM, trigger configuration and approval settings before claiming autonomous mutation. Routine owner scripts and unauthorized switches must remain zero in acceptance.

## References

- #589 OERR-01 through OERR-04 and owner approval above.
- docs/runbooks/GitDeploy-GCloudDeploy.md
- docs/runbooks/retrieve-dev-release-520.md
- docs/runbooks/remote-executor-dev.md
- docs/runbooks/589-dev-operator.md
- docs/adr/ADR-006-google-cloud-runtime.md
