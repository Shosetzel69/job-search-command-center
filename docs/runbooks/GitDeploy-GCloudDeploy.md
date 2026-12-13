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

The scheduler remains OFF; the #523 runbook covers later authenticated tick provisioning and live acceptance. Technical deploy is not functional acceptance. If a failure retains the shared lock, do not remove it or re-run before checking the build, Service and Job state. The executor does not manage old staging tags from historical releases.

## Native Service-only route (existing compatible pair only)

Run in owner-authenticated Cloud Shell from clean, current main:

```bash
bash scripts/deploy/GCloudDeploy.sh <40-char-main-SHA> preflight
bash scripts/deploy/GCloudDeploy.sh <40-char-main-SHA> deploy
```

The wrapper validates the source SHA, creates a detached candidate worktree, checks canonical CI, requires interactive confirmation for deploy and uses the existing DEV deployer impersonation. The shared engine only accepts the Cloud Shell channel and rejects GitHub Actions. Existing effective GCP IAM remains the actual authorization boundary.

Scope: jscc-dev, europe-west1, jscc-command-api-dev only. Preserve digest pinning, build provenance, zero-traffic staging, authenticated health and DB checks, traffic cutover and conditional rollback. This route does not update the Search Job, migrate Nile, change IAM or touch TEST/PROD. Paired product releases use the versioned native paired route above.

Historical GitDeploy and M01 source is available in Git history. Do not reactivate old release lanes or change WIF/IAM as part of this source-only retirement. Green CI is not live functional acceptance.
