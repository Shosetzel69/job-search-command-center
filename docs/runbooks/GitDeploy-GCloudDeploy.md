# JSCC DEV — Native Cloud Shell deployment

GitDeploy's automatic GitHub deployment lane is retired under LOT1 LEG03. GitHub remains the source and CI validation system; successful CI does not authorize or initiate a DEV release.

## Native paired product release (default when source SHA changes)

GitHub owns the deployment control and product source. Do not generate or transfer a release-specific executor ZIP. Use a clean, current main checkout in the existing authenticated Cloud Shell:

```bash
git pull --ff-only
python3 -m scripts.deploy.paired_dev --sha <merged-product-SHA> --pr <PR-number> --review-comment-id <independent-review-comment>
```

Append `--execute` for the one interactive owner confirmation and native paired deployment. No GitHub Actions deployment. The same code supports future product SHAs; the review record is evidence, not authorization. Accepted review format: standalone `REVIEW_PASS`, `HEAD_SHA=...`, `TREE_SHA=...` (or existing exact positive review table). A shared GitHub account does not prove reviewer independence; owner verifies the report.

The control checkout must match GitHub main. A previously approved product SHA may be deployed only when the diff to current main consists exclusively of the explicit deployment-control/test/runbook paths. All product changes must otherwise be included in the selected reviewed candidate. Verify exact PR/merged tree, canonical PR and push CI, baseline Service/Search pair, source epoch, existing project/identity and immutable registry. One Cloud Build produces both images with actual-image offline smoke and provenance. The generation-guarded Retrieve lock protects no-traffic Service staging, Job alignment, traffic cutover and conditional rollback. New evidence is written to `~/.jscc/releases/<sha>`; a preexisting image/evidence/lock or ambiguous failure requires reconciliation, never blind retry. Source-date metadata is checked in the actual Service image. No migration, source-catalog change, IAM, scheduler enablement, Retrieve or TEST/PROD.

For #760, after the control PR is independently accepted and merged:
```bash
python3 -m scripts.deploy.paired_dev --sha 708bae5bb771a92fceed937c4a225a95919c1fab --pr 760 --review-comment-id 7669872066 --execute
```

The scheduler remains OFF; the #523 runbook covers later authenticated tick provisioning and live acceptance. Technical deploy is not functional acceptance. If a failure retains the shared lock, do not remove it or re-run before checking the build, Service and Job state. Normal release requires zero tags in desired and observed traffic, a stable canonical URL and a read-only Scheduler inventory. Historical/unknown tags block; never delete them by prefix or zero traffic. Their exact disposition and allowlist need separate owner authorization (#762/#618).

## Native configuration-only Service operation

For the reviewed #523 scheduler opt-in (only the two approved literal environment variables), use the same paired executor, with the **already serving** product SHA, PR and independent review comment:

```bash
python3 -m scripts.deploy.paired_dev --sha <serving-product-SHA> --pr <PR-number> --review-comment-id <independent-review-comment> --scheduler-caller-sub <dedicated-SA-uniqueId>
```

Append `--execute` only under the separate interactive owner gate. The preview binds the exact delta hash. No image build, Search Job update, Scheduler creation/enablement, IAM or calendar mutation. The dedicated caller subject is read back from IAM before use; existing Cloud Scheduler config and state are inventoried read-only, before confirmation and under the release lock. The app calendar is not modified by the executor; verify its persisted OFF state separately before enabling the #523 integration. The release does not independently attest application calendar state. App integrations and Scheduler must use the stable canonical service URL, not a candidate tag. The legacy shell Service-only mutation lane is retired (read-only diagnostics only, not a canonical release preflight).

## Tag lifecycle and recovery

- Under the existing generation-guarded Retrieve lock, preflight requires zero tags; an operation owns one tag and a unique revision suffix recorded in `operation.json` before staging. Paired release uses `gd<sha-prefix>`; config-only uses an operation-specific `gc…`. Only that tag can be removed, following fresh readback of exact revision, traffic, digest, pair and lock.
- Successful cutover requires canonical authenticated health/DB, exact pair/protected configuration, unchanged Scheduler inventory, zero tags and retained rollback revision/digest. Technical PASS follows final readback and lock release.
- Failed or partial staging/cutover: reconcile observed traffic and exact owned revision before rollback or cleanup. A failed stage command that leaves a desired-only zero-percent owned tag may remove that tag only if both traffic views pin the old serving revision at 100%, latest-created is the exact candidate, latest-ready is the old revision, the old Search task and canonical health are proven, and candidate template/revision ownership matches. An absent observed candidate image digest is acceptable only in this unready-abort lane with exact immutable spec image; conflicting digest or any ownership ambiguity blocks cleanup. Normal staging and cutover still require settled desired/observed tags and strict digest proof. Verify restored pair and canonical health; a newer template may remain after traffic rollback. Retain the lock for recovery even after verified rollback; no blind retry or force unlock.
- Healthy cutover with cleanup/readback failure: retain the new pair and recovery lock, emit CLEANUP_UNVERIFIED, do not report PASS or roll back merely for tag removal.
- Recovery is a separate owner gate. Use the generation, baseline, operation and cutover/rollback evidence in the release directory; verify current traffic, tag ownership, immutable revision digests, exact pair, protected config, Scheduler and authenticated health before any targeted action. If evidence is missing or drifted, stop. Do not remove historical tags or revisions, images, IAM, data, or redistribute traffic under this contract. Do not clear the lock or start another release until reconciliation is separately approved.

