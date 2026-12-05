# JSCC DEV — Native Cloud Shell deployment

GitDeploy's automatic GitHub deployment lane is retired under LOT1 LEG03. GitHub remains the source and CI validation system; successful CI does not authorize or initiate a DEV release.

## Native Service-only route

Run in owner-authenticated Cloud Shell from clean, current main:

```bash
bash scripts/deploy/GCloudDeploy.sh <40-char-main-SHA> preflight
bash scripts/deploy/GCloudDeploy.sh <40-char-main-SHA> deploy
```

The wrapper validates the source SHA, creates a detached candidate worktree, checks canonical CI, requires interactive confirmation for deploy and uses the existing DEV deployer impersonation. The shared engine only accepts the Cloud Shell channel and rejects GitHub Actions. Existing effective GCP IAM remains the actual authorization boundary.

Scope: jscc-dev, europe-west1, jscc-command-api-dev only. Preserve digest pinning, build provenance, zero-traffic staging, authenticated health and DB checks, traffic cutover and conditional rollback. This route does not update the Search Job, migrate Nile, change IAM or touch TEST/PROD. Paired product releases use the separately reviewed native installation route.

Historical GitDeploy and M01 source is available in Git history. Do not reactivate old release lanes or change WIF/IAM as part of this source-only retirement. Green CI is not live functional acceptance.
