# #523 — Automatic Retrieve (DEV)
 
**Deployment prerequisite, not executed by this change.** Use native Cloud Scheduler, one job, one dedicated caller SA, and the existing paired Service/Search release. This is not a heavy Search Job schedule. Do not copy to TEST/PROD.
 
## Installation
1. Confirm actual DEV runtime/source, existing job/lock state and bounded Retrieve/Coverage evidence (#520/#531/#521). Keep calendar OFF during setup. Read back IAM and cost/billing before provisioning. Verify Cloud Scheduler API/service agent; no broad IAM grants.
2. Dedicated caller: jscc-retrieve-scheduler-dev@jscc-dev.iam.gserviceaccount.com (no Search/DB/GCS roles). Obtain its uniqueId from service-account describe. Configure **only DEV Service** via the canonical configuration-only route documented in [GitDeploy-GCloudDeploy.md](GitDeploy-GCloudDeploy.md): JSCC_DEV_SCHEDULER_ENABLED=true, JSCC_DEV_SCHEDULER_CALLER_SUB=<uniqueId>. Preserve all existing env/secrets and paired image identity. No credentials in source. Default when absent is fail-closed. Confirm exact project, bucket, job, region and SEARCH_MODE=disabled (legacy manual/coverage policy control; do not switch to live).
3. Create exactly one Scheduler HTTP POST target at actual canonical DEV Service URL plus /admin/dev/scheduler/tick. OIDC audience urn:jscc:dev:retrieve-scheduler, dedicated SA, UTC cron '* * * * *', no retry, attempt deadline 60s. Application checks Google signature, issuer, expiration and subject; no reliance on public service access or forgeable headers. If Cloud Run ingress/IAM requires additional invoker permission, review the service-scoped binding and actual token audience before provisioning; never make a private service public. Do not grant the caller heavy-job permissions.
4. Illustrative native command, after verifying the URL, SA, absence of duplicate scheduler and environment:
```bash
gcloud scheduler jobs create http jscc-retrieve-tick-dev --project=jscc-dev --location=europe-west1 \
 --schedule='* * * * *' --time-zone=Etc/UTC --uri="$DEV_SERVICE_URL/admin/dev/scheduler/tick" \
 --http-method=POST --oidc-service-account-email=jscc-retrieve-scheduler-dev@jscc-dev.iam.gserviceaccount.com \
 --oidc-token-audience=urn:jscc:dev:retrieve-scheduler --max-retry-attempts=0 --attempt-deadline=60s
```
If a job already exists inspect it rather than creating a second. Calendar timezone remains Europe/Bucharest inside app. Creation may generate OFF ticks; keep configuration OFF until validated.
 
## Acceptance
- Anonymous/wrong OIDC -> denied, no DB/dispatch; valid scheduled tick with OFF -> NO_OP/OFF, no provider calls.
- Set one future slot in Administration, enable and save; verify state after reload. Saving alone never starts Retrieve. Outside due slot -> NO_OP/NOT_DUE.
- Observe actual Cloud Scheduler tick, run outcome and logs. SUFFICIENT -> REUSED_CORPUS with zero provider calls; stale/insufficient eligible scope -> one STARTED_RUN with run_id and history origin scheduled, or correct policy/join outcome. Validate exact scope and lock; do not force a full search to manufacture evidence. Repeat same slot -> no new run. Confirm USER cannot change config. Restore chosen calendar/enable state after controlled acceptance.
- A claim already committed may finish after OFF; OFF stops future claims, not an already-admitted Retrieve. Unknown dispatch consumes slot and requires reconciliation, never blind retry. F06/F07 and live dependency evidence remain applicable. No PROD/TEST activation.
 
## Rollback
Disable via Administration first (or pause Scheduler); verify OFF. If a heavy run is active, wait for terminal/lock evidence before paired rollback. Remove opt-in env only from DEV Service after safe pause; retain DB configuration. No DB reset. Native paired rollback to verified prior revision under the canonical lifecycle and separate recovery gate. Do not perform ad hoc tag or traffic mutations. Scheduler invocation costs and Cloud Run/DB tick usage must be observed; no cost-free guarantee.
