# #659 catalog writer boundary

The journal is application-managed because Nile does not support database triggers.
The candidate may be certified only after the paired DEV worker/API rollout,
complete schema migration, native contract evidence, and exclusive writer admission.
Do not enable either feature flag before that cutover. No direct SQL updates,
old worker versions, restore, or external catalog writers may run concurrently.

| Path | Contract |
|---|---|
| scripts/shared_corpus_repository.py | Upsert, lifecycle, preferred posting, identity promotion, workload correction; generation lock before mutation, changed IDs in same transaction |
| scripts/source_orchestration.py | Retrieve delegates catalog DML to persist_collection |
| scripts/shared_corpus_import.py / scripts/qa_seed_dev.py | Same persist_collection entry |
| command-api/src/db/atc-489-02-backfill.js | Classification, fresh locked row check; same transaction journal |
| command-api/src/admin-db-purge.js | DEV maintenance lock + generation lock, DELETE journal or baseline invalidation |
| command-api/migrations/010_role_family_v1.sql | Historical migration before journal; no rerun after 014 |
| scripts/multiuser-db-restore-verify.sh | Refuses journal-managed target |

With 014 present, DEV writers lock even when capture is off. Any uncaptured
mutation invalidates the baseline and model. Captured mutations advance generation
without invalidating the coverage epoch. A complete baseline requires an exact
authoritative identity/input/digest comparison inside the same locked transaction.
Delta requires a certified baseline, contiguous generation range and exact proof.
Native CI covers the candidate; managed DEV acceptance and paired release are separate.
Privileged arbitrary SQL cannot be automatically captured on Nile; it remains
outside the certified operational boundary.
