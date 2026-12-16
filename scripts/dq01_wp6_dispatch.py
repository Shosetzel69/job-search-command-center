"""WP6 bounded collector dispatch candidate; no automatic registration or writes."""
from dq01_wp6_adapters import collect_public_candidate, collect_jobgether_private_candidate

ROUTES = {12: ("Jobgether", "PUBLIC_API"), 24: ("Mund Consulting", "PUBLIC_HTML"),
          31: ("Insitoo Freelances", "PUBLIC_HTML"), 43: ("Staff-IT", "PUBLIC_HTML"),
          51: ("Right People Group", "PUBLIC_HTML")}

def dispatch_private_candidate(source_id, *, environment, owner_scope, permission_review,
                               keyword=None, location=None, client_factory=None):
    """Call only from an authorized server-side boundary; returns ephemeral metadata.
    No source activation, no generic fallback, no inferred eligibility or publication.
    """
    if environment != "dev" or owner_scope != "PRIVATE_OWNER_ONLY":
        raise PermissionError("DEV private scope required")
    if type(source_id) is not int or source_id not in ROUTES:
        raise ValueError("No bounded collector for source")
    provider, method = ROUTES[source_id]
    if (not isinstance(permission_review, dict)
            or permission_review.get("source_id") != source_id
            or permission_review.get("provider") != provider
            or permission_review.get("method") != method
            or permission_review.get("status") != "APPROVED"
            or not isinstance(permission_review.get("evidence"), str)
            or not permission_review["evidence"].strip()):
        raise PermissionError("Exact source permission required")
    if method == "PUBLIC_API":
        batch = collect_jobgether_private_candidate(keyword, location, owner_scope=owner_scope,
            permission_review=permission_review, client_factory=client_factory)
        if batch.get("source_id") != source_id or batch.get("storage") != owner_scope:
            raise ValueError("Unexpected provider batch")
        return batch
    batch = collect_public_candidate(provider, owner_scope=owner_scope,
        permission_review=permission_review, client_factory=client_factory)
    if batch.get("storage") != "EPHEMERAL_OWNER_ONLY":
        raise ValueError("Unexpected provider scope")
    records = [{"provider_posting_id": row["id"], "title": row["job_title"],
                "source_url": row["source_url"], "publication_at": None,
                "posting_status": "UNKNOWN", "eligibility_state": "UNKNOWN", "evidence": {}}
               for row in batch["records"]]
    return {**batch, "source_id": source_id, "storage": owner_scope, "records": records, "coverage_verified": False}

def main():
    """Private subprocess protocol; no credentials, tenant IDs or payload logging."""
    import json
    import sys
    try:
        raw = sys.stdin.buffer.read(16385)
        if len(raw) > 16384:
            raise ValueError("Request too large")
        request = json.loads(raw)
        if not isinstance(request, dict) or set(request) != {"source_id","permission_review","keyword","location"}:
            raise ValueError("Invalid request")
        batch = dispatch_private_candidate(**request, environment="dev", owner_scope="PRIVATE_OWNER_ONLY")
        sys.stdout.write(json.dumps(batch, ensure_ascii=True))
        return 0
    except Exception:
        return 2

if __name__ == "__main__":
    raise SystemExit(main())
