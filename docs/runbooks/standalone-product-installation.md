# Standalone JSCC DEV installation

The offline installer materializes only the explicit product source paths from a clean Git checkout at the exact reviewed SHA, with per-file hashes. It emits native Cloud Build and Cloud Run commands, seed files and a review-only plan. It never invokes gcloud or reads credentials.

Run from repository root with a target project configuration JSON (keys validated by the installer), an explicitly approved search-config JSON, and a new output directory outside the repository:

```bash
python3 scripts/gcp/standalone_product_installer.py --root . --sha "$(git rev-parse HEAD)" --config /path/to/target.json --search-config /path/to/approved-search-config.json --out /path/to/new-plan
```

Required config keys: project, project_number, region, bucket (project-runtime-project_number), registry_name, service, job, migration_job, build_sa, runtime_sa, migration_sa (distinct account IDs), frontend_origin (canonical HTTPS origin), database_host (verified isolated Nile hostname), email_enabled (boolean), secrets (map env names to local secret-name:numeric-version; never values). Required refs NILE_DATABASE_URL, NILE_MIGRATION_DATABASE_URL, GOOGLE_CLIENT_ID, ALLOWED_GOOGLE_SUB; when email is enabled also EMAIL_SMTP_USER, EMAIL_SMTP_PASSWORD, EMAIL_AUTH_HMAC_KEY. The project and database must be new and isolated; independently verify the actual Nile database identity before any schema operation.

Owner reviews setup, IAM, secrets, costs and DB isolation before executing any rendered commands. Run approved build from the plan directory. After checking both resulting immutable digests and source provenance, re-render into a separate new output directory with --service-digest and --job-digest. The plan creates a Search Job without executing it, a migration job disabled by default, and a private service. Fresh schema initialization is a separately approved command: it checks actual metadata project identity, host, distinct DB principals and empty schema, runs existing migrations and privilege provisioning; no retry on partial bootstrap. Do not copy old database or GCS data by default. Seed writes are create-only. Public ingress/domain configuration and functional acceptance require separate owner approval.

This is not yet a certified live installer: actual target IAM, Nile bootstrap compatibility, resource limits, network ingress, OAuth and SMTP must be validated on the new installation. No TEST/PROD or existing DEV changes, no automatic cutover/deletion. For a failed fresh install, preserve evidence and stop; do not automatically delete resources or reverse database changes. Existing legacy deployment remains available in Git history.


## Isolated build verification (premigration Package B)

The product build context omits frontend tests, OPS, legacy deployment configuration, GitHub workflows and the operator-only selective transfer utility. Frontend Docker build inputs are explicit (package, build configs, src and public). The final image layout and dependencies are unchanged; no measured image byte reduction is claimed. CI on the Package B candidate materializes the exact Git manifest with a synthetic target configuration, verifies per-file hashes and exclusions, and builds both images from that staged context, then runs the existing offline browser/API checks. This uses GitHub CI only, not a GCP release. Base images/dependency resolution and managed Nile compatibility are not certified by an offline smoke; keep the existing protected runtime behavior. The old GitHub runtime backend is retained in source because current PROD may depend on it; the new DEV plan forces GCP.
