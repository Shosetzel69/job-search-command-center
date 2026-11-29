# Platform Sanity — PS4 integrated validation and handover

Status: PS4_TECHNICAL_VALIDATION_PASS_WITH_LIMITATIONS / SHADOW_ONLY / NOT_ACTIVATED
Validated code commit: 378d6e08be1bc94873085212a8b0e0c6a21f885c
Main baseline: 1fbbc48a50443dfc743b4db7830d63b3c9d30847
Evaluation: 2026-11-29T02:28:39Z; Node.js v22.16.0. Root: private Discovery #49. Implementation and validation DEV only.

## Delivered
- PS1: 32-control registry, contract, CLI, schema and shadow verdict engine.
- PS2: offline GitHub adapter for existing CI/scanner/review/snapshot evidence; structured authorized operator attestations for other evidence. Exact operation identity, freshness, failure and incompleteness handling.
- PS3: 17 periodic controls in four UTC cadence windows; on-demand aggregation from existing normalized exports, no autonomous collection or scheduler. Historical context is separate from current evidence.
- PS4: integrated technical validation; corrected stale/future snapshot source diagnostics to UNAVAILABLE (verdict remains UNKNOWN), added regression. No change to Chat Sanity or delivery paths.

## Verification evidence
| Check | Result |
|---|---|
| Node test.mjs + periodic.test.mjs | 9/9 suites/tests; PS1/PS2 59 assertions plus 8 PS3/PS4 test cases |
| Source integrity | Executable/fixture Git blobs matched locally; patched periodic.mjs ef63572cee7c71c2047ae4cb57241643f991794e and periodic.test.mjs 252ded248eff9102d28fe2534448735e52f8d52c matched tested bytes |
| Existing snapshot | Run 46197527339, artifact 15283214780, SHA256 f0c86c983c9eddde6973771da6a20a7955754f8b5492a7306e2514fa0fade9ae verified against ZIP |
| Existing Gitleaks | Run 46197527356, attempt 1, job 141142001476; required three steps successful; S03 PASS on baseline SHA only; S01 UNKNOWN (not full CI policy) |
| Periodic report | S16 PASS, 16 periodic UNKNOWN; platform envelope 1 PASS, 31 UNKNOWN; 16 historical findings retained separately |
| Pilot without D16 evidence | BLOCKED (S30) |
| Pre-deploy without evidence | BLOCKED (including S11 lock/quiescence) |
| Chat Sanity preservation | Four original blobs unchanged; existing regression suite not separately executed in this validation |
| Scope | All candidate changes under platform-sanity/; main unchanged; no extra CI dispatch, provider API calls, Retrieve, deployment, DB, IAM, deletion or new infrastructure |

Sources:
- https://github.com/Shosetzel69/job-search-command-center/actions/runs/46197527339/artifacts/15283214780
- https://github.com/Shosetzel69/job-search-command-center/actions/runs/46197527356
- https://github.com/Shosetzel69/job-search-discovery/issues/49#issuecomment-7205251878
- https://github.com/Shosetzel69/job-search-discovery/issues/49#issuecomment-7205272693

## Operator handover
Use the dedicated branch dev/platform-sanity-ps1-ps2. Clone or fetch with the existing authorized GitHub session; run only locally with Node 22+ and pre-existing redacted evidence.

```sh
node --test platform-sanity/test.mjs platform-sanity/periodic.test.mjs
node platform-sanity/cli.mjs platform-sanity/fixtures/empty.json > platform-report.json
node platform-sanity/render.mjs platform-report.json > platform-report.md
node platform-sanity/periodic-cli.mjs existing-evidence.json > periodic-report.json
```

Input contracts and source requirements are in README.md and PERIODIC.md. Only normalized DEV evidence with verifiable references, exact target, actual observation timestamp and completeness is admissible. Operator/exporter verifies provenance and exact policy completeness; local evaluator does not authenticate arbitrary supplied assertions. Do not commit sensitive runtime input/output. CLI exit 0 means evaluation executed, not operational PASS. No report constitutes owner approval.

## Remaining gates / decision
- Independent formal review was deferred by the owner discussion in favor of technical validation for this offline shadow implementation; it is not claimed passed. Required before mandatory blocking integration.
- No PR/merge yet; repository CI and branch-protection requirements/cost-neutrality of PR/main-triggered workflows have not been proven. Approve PR/merge separately under cost constraint, never bypass protected main.
- No production use, pilot authorization or live platform acceptance. Actual GCP/Nile/provider quotas, FinOps D15, security D16, operational readiness, restore and capacity remain unresolved. S30 pilot gate must fail closed if insufficient. D15 deferred.
- PS3 is on-demand ingestion and aggregation of existing evidence, not autonomous scheduled polling; actual periodic collection/export coverage and recurring cost remain unverified. No new scheduling or enforcement without separate approval and verified incremental cost.
- Performance remains #659 only; #699 compatibility and P3 work unchanged. No new issue, cleanup, spending or release authority.

Recommended owner decision: retain on-demand shadow mode; authorize PR only if existing CI can run with zero incremental cost. Do not activate mandatory gates or new periodic automation in this handover.
