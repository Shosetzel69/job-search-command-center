"""Catalog-driven collection using the existing CollectionResult contract."""

import hashlib
import os
import json
import socket
import ssl
import subprocess
import http.client
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit

from dev_installation import dev_product_runtime

import diagnostics
import job_search as engine
import job_search_apify as apify
import job_search_ashby as ashby
import job_search_zoho_recruit as zoho_recruit
import job_search_bamboohr as bamboohr
import job_search_breezyhr as breezyhr
import job_search_eightfold_public as eightfold_public
import job_search_greenhouse as greenhouse
import job_search_jobicy as jobicy
import job_search_lever as lever
import job_search_pinpoint as pinpoint
import job_search_recruitee as recruitee
import job_search_smartrecruiters as smartrecruiters
import job_search_softgarden as softgarden
import job_search_traefik as traefik
import job_search_web as web
import job_search_workday as workday
import job_search_workable as workable
import job_search_optimized as optimized
import shared_corpus_repository as shared_corpus
import job_search_public_boards as public_boards

REGISTRY = json.loads((engine.ROOT / "shared/source-connectors.json").read_text())
ATS_ROUTES = json.loads((engine.ROOT / "shared/validated-ats-routes.json").read_text()).get("routes", {})
# Only DEV GCP collection consumes the operator-owned per-run source snapshot.
# Local, TEST and PROD retain the existing candidate-managed catalog boundary.
_DEV_RUNTIME_SOURCE_SNAPSHOT = (
    str(os.environ.get("APP_ENV") or "").strip().lower() == "dev"
    and (bool(os.environ.get("CLOUD_RUN_JOB") or os.environ.get("CLOUD_RUN_EXECUTION"))
         or str(os.environ.get("JSCC_RUNTIME_MODE") or "").strip().lower()
            in {"container", "gcp", "cloud-run"})
)
SOURCES_PATH = (engine.RUNTIME_DATA if _DEV_RUNTIME_SOURCE_SNAPSHOT
                else engine.CANDIDATE_DATA) / "sources.json"
COUNTERS = ("sources_configured", "sources_active", "sources_attempted", "sources_succeeded",
            "sources_failed", "sources_unsupported", "sources_skipped", "sources_inactive", "sources_with_records", "sources_partial",
            "sources_blocked", "sources_no_extractable_jobs")
POLICY_EXCLUDED_SOURCE_NAMES = {"monster", "head hunting it", "malt", "arc.dev", "welcome to the jungle", "cgi"}
PROVIDER_ALIASES = {"RemoteHunt": "We Work Remotely", "Remote in Europe": "We Work Remotely"}

DEFERRED_PROVIDER_ROOTS = {
    "linkedin.com": ("LinkedIn", "jobs"),
    "www.linkedin.com": ("LinkedIn", "jobs"),
    "indeed.com": ("Indeed", "root"),
    "www.indeed.com": ("Indeed", "root"),
    "www.workday.com": ("Workday", "root"),
    "workday.com": ("Workday", "root"),
    "www.greenhouse.com": ("Greenhouse", "root"),
    "greenhouse.com": ("Greenhouse", "root"),
    "jobs.workable.com": ("Workable", "root"),
    "www.smartrecruiters.com": ("SmartRecruiters", "root"),
    "smartrecruiters.com": ("SmartRecruiters", "root"),
    "jobs.ashbyhq.com": ("Ashby", "root"),
    "www.lever.co": ("Lever", "root"),
    "lever.co": ("Lever", "root"),
    "recruitee.com": ("Recruitee", "root"),
    "www.recruitee.com": ("Recruitee", "root"),
    "bamboohr.com": ("BambooHR", "root"),
    "www.bamboohr.com": ("BambooHR", "root"),
    "eightfold.ai": ("Eightfold", "root"),
    "www.eightfold.ai": ("Eightfold", "root"),
}


def policy_excluded(source):
    return str(source.get("name") or "").strip().casefold() in POLICY_EXCLUDED_SOURCE_NAMES


# DQ01 reviewed stop dispositions, not a catalog mutation or permanent exclusion.
# Release or revision of a hold requires separate reviewed provider evidence.
DEV_SOURCE_REVIEW_HOLDS = {
    "src-c449712a": "Jobgether: ACCESS_DENIED; explicit source permission required; run 49658609221",
    "src-0d30c544": "Mantu: ACCESS_DENIED robots HTTP 403; run 49661215390",
    "src-60eb92d7": "EU Careers / EPSO: RATE_LIMITED HTTP 429; run 49661618478",
    "src-01389b06": "eFinancialCareers: ACCESS_DENIED; historical run fdf06dba",
    "src-ab8eef5d": "SoftServe: ACCESS_DENIED; historical run fdf06dba",
    "src-63ad859c": "W Talent: ACCESS_DENIED; historical run fdf06dba",
    "src-cd35311d": "ING Careers: RATE_LIMITED; historical run fdf06dba",
    "src-db53eef5d": "Deutsche Bank: RATE_LIMITED; historical run fdf06dba",
    "src-06a35de2": "Accenture: RATE_LIMITED; historical run fdf06dba",
    "src-151ed5ae": "eJobs: Written permission for external storage/reuse not established; issue 87 comment 7751773448",
    "src-051631b2": "PowerToFly: Automated access restricted; issue 87 comment 7751773448",
    "src-6f69f067": "Remote.co: Automated access restricted; issue 87 comment 7751773448",
    "src-5ba28ea2": "FlexJobs: Automated access restricted; issue 87 comment 7751773448",
}


def source_review_hold(source):
    return DEV_SOURCE_REVIEW_HOLDS.get(str(source.get("id") or "").strip())


def _source_route(source):
    """Resolve the public provider route without broadening any non-Zoho gate."""
    static = ATS_ROUTES.get(source.get("name"))
    if static and static.get("connector") != "zoho_recruit":
        return static
    try:
        parsed = urlsplit(str(source.get("url") or ""))
        zoho_host = (parsed.hostname or "").endswith(".zohorecruit.com")
    except ValueError:
        zoho_host = False
    if not zoho_host and not (static and static.get("connector") == "zoho_recruit"):
        return static
    try:
        board = zoho_recruit.validate_board(source.get("url"))
    except (ValueError, TypeError):
        return {"connector": "zoho_recruit", "enabled": False,
                "disabled_reason": "invalid_public_zoho_board"}
    if static and static.get("career_url") != board:
        return {"connector": "zoho_recruit", "enabled": False,
                "disabled_reason": "zoho_route_url_mismatch"}
    if static:
        return static
    # No per-tenant source-code change: new public Zoho boards are eligible
    # through ADMIN governance, exclusively in DEV and never on private APIs.
    return {"connector": "zoho_recruit", "career_url": board, "enabled": False,
            "disabled_reason": "admin_approval_required"}


def _dev_zoho_admin_enabled(source, route):
    if (str(os.environ.get("APP_ENV") or "").lower() != "dev"
            or route is None or route.get("connector") != "zoho_recruit"
            or route.get("disabled_reason") in {
                "connector_requires_credentials", "invalid_public_zoho_board",
                "zoho_route_url_mismatch",
            }):
        return False
    if (source.get("active") is not True
            or source.get("validation_status") != "validated"
            or source.get("approval_status") != "approved"
            or policy_excluded(source)):
        return False
    try:
        return (route.get("career_url") ==
                zoho_recruit.validate_board(source.get("url")))
    except (ValueError, TypeError):
        return False


def connector_for(source):
    route = _source_route(source)
    if route:
        return route.get("connector")
    if public_boards.source_supported(source.get("name")):
        return "public_board"
    try:
        parsed = urlsplit(source.get("url") or "")
        if parsed.scheme != "https" or parsed.username or parsed.password or parsed.port:
            return None
        return next((key for key, spec in REGISTRY.items() if parsed.hostname in spec["hosts"]), None)
    except ValueError:
        return None


def deferred_provider(source):
    if source.get("name") in ATS_ROUTES:
        return None
    try:
        parsed = urlsplit(source.get("url") or "")
        spec = DEFERRED_PROVIDER_ROOTS.get((parsed.hostname or "").lower())
        if not spec:
            return None
        provider, scope = spec
        path = (parsed.path or "/").rstrip("/") or "/"
        if scope == "root" and path == "/":
            return provider
        if scope == "jobs" and (path == "/jobs" or path.startswith("/jobs/")):
            return provider
        return None
    except ValueError:
        return None


class ClassifiedSourceError(Exception):
    def __init__(self, message, error_code, failure_stage, http_status=None):
        super().__init__(message)
        self.error_code = error_code
        self.failure_stage = failure_stage
        self.http_status = http_status


CANONICAL_OUTCOMES = {
    "success",
    "success_empty",
    "partial",
    "blocked",
    "no_extractable_jobs",
    "failed",
    "deferred_provider",
    "blocked_credentials",
    "validation_pending",
    "disabled_config",
    "excluded_policy",
    "skipped",
}


def error_code_for_http_status(status):
    if not isinstance(status, int):
        return None
    if status == 401:
        return "AUTH_REQUIRED"
    if status == 403:
        return "ACCESS_DENIED"
    if status == 429:
        return "RATE_LIMITED"
    if 400 <= status < 500:
        return "HTTP_CLIENT_ERROR"
    if status >= 500:
        return "HTTP_SERVER_ERROR"
    return None


def classify_exception(exc):
    if isinstance(exc, ClassifiedSourceError):
        return exc.error_code, exc.failure_stage, exc.http_status
    if isinstance(exc, web.FetchError):
        status = exc.status_code
        if exc.kind == "blocked":
            return error_code_for_http_status(status) or "ACCESS_DENIED", "fetch", status
        if status:
            return error_code_for_http_status(status) or "CONNECTOR_ERROR", "fetch", status
        return "CONNECTOR_ERROR", "fetch", None
    if isinstance(exc, (ssl.SSLError, http.client.RemoteDisconnected)):
        return "NETWORK_ERROR", "fetch", None
    if isinstance(exc, HTTPError):
        code = error_code_for_http_status(exc.code) or "HTTP_CLIENT_ERROR"
        stage = "authentication" if exc.code in {401, 403} else "fetch"
        return code, stage, exc.code
    if isinstance(exc, json.JSONDecodeError):
        return "PARSE_ERROR", "parse", None
    if isinstance(exc, socket.gaierror):
        return "DNS_ERROR", "fetch", None
    if isinstance(exc, (TimeoutError, socket.timeout)):
        return "TIMEOUT", "fetch", None
    if isinstance(exc, URLError):
        reason = exc.reason
        if isinstance(reason, socket.gaierror):
            return "DNS_ERROR", "fetch", None
        if isinstance(reason, (TimeoutError, socket.timeout)):
            return "TIMEOUT", "fetch", None
        return "NETWORK_ERROR", "fetch", None
    if isinstance(exc, ConnectionError):
        return "NETWORK_ERROR", "fetch", None
    if isinstance(exc, ValueError):
        return "SCHEMA_ERROR", "parse", None
    if isinstance(exc, RuntimeError):
        return "CONNECTOR_ERROR", "fetch", None
    return "UNEXPECTED_ERROR", "fetch", None


def failure_result(connector, query, exc):
    error_code, failure_stage, http_status = classify_exception(exc)
    return engine.CollectionResult(
        connector,
        query,
        False,
        [],
        0,
        diagnostics.sanitize_text(exc),
        error_code=error_code,
        failure_stage=failure_stage,
        http_status=http_status,
        provider_request_attempts=getattr(exc, "provider_request_attempts", None),
        provider_request_measurement=getattr(exc, "provider_request_measurement", None),
        provider_scope_details=getattr(exc, "provider_scope_details", None),
    )


def disabled_route_outcome(reason):
    if reason == "connector_requires_credentials":
        return "blocked_credentials"
    if reason == "live_api_route_not_validated":
        return "validation_pending"
    return "disabled_config"


def prepare_source_execution_ids(plan, run_id):
    for index, item in enumerate(plan):
        if item.get("source_execution_id"):
            continue
        raw_identity = f"{run_id}\0{item.get('source_id')}\0{index}".encode("utf-8")
        item["source_execution_id"] = hashlib.sha256(raw_identity).hexdigest()[:24]


def finalize_source_outcomes(plan, run_id):
    prepare_source_execution_ids(plan, run_id)
    for item in plan:
        if not item.get("outcome"):
            if item.get("status") == "completed":
                item["outcome"] = "success" if item.get("records", 0) else "success_empty"
            elif item.get("status") == "failed":
                item["outcome"] = "failed"
                item["error_code"] = item.get("error_code") or "UNEXPECTED_ERROR"
                item["failure_stage"] = item.get("failure_stage") or "postprocess"
            else:
                item["outcome"] = "skipped"
        if item["outcome"] not in CANONICAL_OUTCOMES:
            raise ValueError(f"Unsupported source outcome: {item['outcome']}")
        if item["outcome"] != "failed":
            item["error_code"] = None
            item["failure_stage"] = None


def emit_source_started(run_id, item):
    diagnostics.emit_event(
        "source.collection.started",
        "INFO",
        run_id=run_id,
        **diagnostics.source_fields(item),
        attempt=1,
    )


def emit_source_final(run_id, item):
    outcome = item.get("outcome")
    if outcome in {"success", "success_empty", "partial"}:
        event_name = "source.collection.completed"
    elif outcome == "failed":
        event_name = "source.collection.failed"
    else:
        event_name = "source.collection.skipped"
    diagnostics.emit_event(
        event_name,
        diagnostics.source_level(item),
        run_id=run_id,
        **diagnostics.source_fields(item),
        outcome=outcome,
        legacy_status=item.get("status"),
        records=item.get("records", 0),
        records_collected_raw=item.get("records_collected_raw", 0),
        records_scope_excluded=item.get("records_scope_excluded", 0),
        records_role_matched=item.get("records_role_matched",0),
        provider_scope_verification=item.get("provider_scope_verification"),
        provider_scope_applied_dimensions=item.get("provider_scope_applied_dimensions"),
        records_role_unresolved=item.get("records_role_unresolved",0),
        records_scope_matched=item.get("records_scope_matched",0),
        records_scope_unresolved=item.get("records_scope_unresolved",0),
        provider_scope_details=item.get("provider_scope_details"),
        records_quality_excluded=item.get("records_quality_excluded", 0),
        records_malformed=item.get("records_malformed", 0),
        provider_request_attempts=item.get("provider_request_attempts"),
        provider_request_measurement=item.get("provider_request_measurement"),
        provider_scope_mode=item.get("provider_scope_mode"),
        provider_scope_evidence=item.get("provider_scope_evidence"),
        quality_disposition=item.get("quality_disposition"),
        quality_counts=item.get("quality_counts"),
        quality_issues=item.get("quality_issues"),
        subresult_failure_counts=item.get("subresult_failure_counts"),
        error_code=item.get("error_code"),
        failure_stage=item.get("failure_stage"),
        http_status=item.get("http_status"),
        message=item.get("error") or item.get("failure_reason"),
        attempt=1,
    )


def aggregate_source_results(plan):
    outcome_counts = {}
    record_totals = {key: 0 for key in ("records_collected_raw", "records_malformed", "records_quality_excluded", "records_scope_excluded", "records_after_scope", "records_role_matched", "records_role_unresolved", "records_scope_matched", "records_scope_unresolved", "records_scope_unprojectable")}
    error_code_counts = {}
    failure_stage_counts = {}
    for item in plan:
        for key in record_totals:
            record_totals[key] += int(item.get(key) or 0)
        outcome = item.get("outcome") or "unknown"
        outcome_counts[outcome] = outcome_counts.get(outcome, 0) + 1
        if outcome != "failed":
            continue
        error_code = item.get("error_code") or "UNEXPECTED_ERROR"
        failure_stage = item.get("failure_stage") or "postprocess"
        error_code_counts[error_code] = error_code_counts.get(error_code, 0) + 1
        failure_stage_counts[failure_stage] = failure_stage_counts.get(failure_stage, 0) + 1
    return {
        "source_record_totals": record_totals,
        "source_outcome_counts": dict(sorted(outcome_counts.items())),
        "source_failure_codes": dict(sorted(error_code_counts.items())),
        "source_failure_stages": dict(sorted(failure_stage_counts.items())),
    }


def _dev_osf_override(source, route):
    """Option A: one exact OSF source; broad Zoho DEV flag is deliberately inert."""
    import os
    return (os.environ.get("APP_ENV", "").strip().lower() == "dev"
            and os.environ.get("JSCC_DEV_OSF_ENABLED") == "1"
            and source.get("name") == "OSF Digital"
            and source.get("id") == "src-zoho-osf-digital"
            and source.get("url") == "https://osf-global.zohorecruit.com/careers"
            and route is not None
            and route.get("connector") == "zoho_recruit"
            and route.get("career_url") == "https://osf-global.zohorecruit.com/careers")


def provider_scope_capability(item, config):
    """Report actual execution behavior, not speculative provider capabilities."""
    connector = item.get("connector")
    if not (config or {}).get("_jscc_targeted_collection"):
        return "ENUMERATION_ONLY", "NO_BOUNDED_SCOPE"
    if connector == "jobspipe" and (config or {}).get("jobspipe_mode", "direct") in {"direct", "apify"}:
        return "QUERY_BOUNDED", "JOBSPIPE_EXISTING_ROLE_GEO_QUERY"
    if connector == "workday" and workday.scope_search_terms(config):
        return "QUERY_BOUNDED", "WORKDAY_CXS_SEARCH_TEXT_ROLE_TERMS"
    if connector == "eightfold_public" and eightfold_public.bounded_terms(config):
        return "QUERY_BOUNDED", "EIGHTFOLD_EXISTING_PCSX_QUERY_TERMS"
    if connector == "smartrecruiters":
        specs,reason=smartrecruiters.native_query_plan(config)
        if specs:
            return "QUERY_BOUNDED", "SMARTRECRUITERS_PUBLIC_"+reason
        return "ENUMERATION_ONLY", reason
    if connector == "public_board" and item.get("source")=="Himalayas":
        params=public_boards.himalayas_native_query(config)
        if params:
            return "QUERY_BOUNDED", "HIMALAYAS_PUBLIC_"+("REMOTE_ELIGIBILITY_COUNTRY" if params.get("country") else "ROLE_TERM")
        return "ENUMERATION_ONLY", "SINGLE_REQUEST_SCOPE_CANNOT_BE_REPRESENTED"
    if connector == "public_board" and public_boards.scoped_public_query(item.get("source"), config):
        return "QUERY_BOUNDED", "PUBLIC_KEYWORD_SINGLE_COMMON_ROLE_TERM"
    if connector == "public_board" and item.get("source") == "Freelancer.com" and engine.configured_titles(config):
        return "QUERY_BOUNDED", "FREELANCER_OR_SEARCH_QUERY_ROLE_TERMS"
    if connector == "public_board":
        spec = public_boards.PUBLIC_BOARD_SOURCES.get(item.get("source"), {})
        url = str(spec.get("url", "")).lower()
        if any(token in url for token in ("project-manager", "project_manager", "project%20manager", "project-management", "project%20management", "/pm?", "it-project-manager")):
            return "STATIC_PRESELECTED", "LEGACY_ROLE_ROUTE_NOT_DYNAMIC"
    return "ENUMERATION_ONLY", "NO_VERIFIED_DYNAMIC_QUERY_IN_ADAPTER"


def provider_scope_dimensions(item):
    """Adapter-level verified capabilities, not the provider's entire API.
    Unsupported/untested dimensions are never advertised as applied.
    """
    connector=item.get("connector")
    if connector=="smartrecruiters":
        return {"role":"q","geography":"country_job_location","work_mode":"locationType","contract":None}
    if connector=="public_board" and item.get("source")=="Himalayas":
        return {"role":"q","geography":"country_remote_eligibility","work_mode":None,"contract":None}
    if connector=="jobspipe":
        return {"role":"job_title_or","geography":"job_country_code_or","work_mode":"remote","contract":None}
    if connector=="workday":
        return {"role":"searchText","geography":None,"work_mode":None,"contract":None}
    if connector=="eightfold_public":
        return {"role":"query","geography":None,"work_mode":None,"contract":None}
    if connector=="public_board" and item.get("source") in {"Remotive","EURES","Freelancer.com"}:
        return {"role":{"Remotive":"search","EURES":"keywords","Freelancer.com":"or_search_query"}[item["source"]],"geography":None,"work_mode":None,"contract":None}
    return {"role":None,"geography":None,"work_mode":None,"contract":None}


def build_plan(catalog):
    if not isinstance(catalog, dict) or not isinstance(catalog.get("sources"), list):
        raise ValueError("Source catalog must contain a sources array")
    plan = []
    seen = set()
    catalog_names = {str(source.get("name") or "") for source in catalog["sources"]}
    for source in catalog["sources"]:
        route = _source_route(source)
        dev_osf_enabled = _dev_osf_override(source, route)
        dev_zoho_admin_enabled = _dev_zoho_admin_enabled(source, route)
        alias_target = PROVIDER_ALIASES.get(source.get("name"))
        connector = connector_for(source)
        deferred = None if connector else deferred_provider(source)
        if not connector and not deferred:
            try:
                web.public_url(source.get("url") or "")
                connector = "web"
            except web.FetchError:
                connector = None
        if route:
            route_key = "ats:" + source.get("name", "")
        elif connector == "public_board":
            route_key = "public_board:" + str(source.get("id") or source.get("name") or source.get("url"))
        else:
            route_key = source.get("url") if connector == "web" else connector or ("deferred:" + deferred if deferred else None)
        excluded_by_policy = policy_excluded(source)
        item = {"source": source.get("name") or source.get("url") or "Unknown",
                "source_id": source.get("id") or source.get("url"), "url": source.get("url"),
                "connector": "deferred" if deferred else connector,
                "collection_method": "deferred" if deferred else connector,
                "active": (source.get("active") is not False or dev_osf_enabled) and not excluded_by_policy, "status": "pending",
                "outcome": None, "source_execution_id": None,
                "records": 0, "error": None, "failure_reason": None,
                "error_code": None, "failure_stage": None, "http_status": None,
                "policy_excluded": excluded_by_policy}
        hold = source_review_hold(source) if str(os.environ.get("APP_ENV") or "").strip().lower() == "dev" else None
        if hold:
            # Stop before any route override or collector; retain the catalog row.
            if route:
                item["connector_config"] = route
            item.update(active=False, status="inactive", outcome="validation_pending",
                        error=hold, failure_reason=hold)
            plan.append(item)
            continue
        if excluded_by_policy:
            reason = "Excluded operationally by project source policy"
            item.update(status="inactive", outcome="excluded_policy", error=reason, failure_reason=reason)
        elif alias_target and alias_target in catalog_names:
            reason = f"Provider alias of {alias_target}; canonical provider already planned"
            item.update(status="skipped", outcome="skipped", error=reason,
                        failure_reason=reason, provider_alias=alias_target)
        if route:
            item["connector_config"] = route
            if route.get("enabled") is False and not (dev_osf_enabled or dev_zoho_admin_enabled):
                item["active"] = False
                reason = route.get("disabled_reason") or "ATS route disabled"
                item.update(status="inactive", outcome=disabled_route_outcome(reason),
                            error=reason, failure_reason=reason)
        if (item["status"] == "pending" and connector == "zoho_recruit"
                and not (dev_osf_enabled or dev_zoho_admin_enabled)):
            item["active"] = False
            item.update(status="inactive", outcome="disabled_config",
                        error="Zoho requires explicit DEV ADMIN approval and valid public board",
                        failure_reason="Zoho requires explicit DEV ADMIN approval and valid public board")
        if item["status"] == "pending" and not item["active"]:
            item.update(status="inactive", outcome="disabled_config",
                        error="Disabled in source catalog", failure_reason="Disabled in source catalog")
        elif item["status"] == "pending" and deferred:
            reason = f"{deferred} provider root deferred; generic web crawling disabled while dedicated provider route is postponed"
            item.update(status="skipped", outcome="deferred_provider",
                        error=reason, failure_reason=reason, deferred_provider=deferred)
        elif item["status"] == "pending" and not connector:
            item.update(status="unsupported", outcome="failed", error="Invalid or unsafe source URL",
                        failure_reason="Invalid or unsafe source URL", error_code="CONFIG_ERROR",
                        failure_stage="preflight")
        elif item["status"] == "pending" and route_key in seen:
            item.update(status="skipped", outcome="skipped",
                        error="Duplicate provider endpoint already planned",
                        failure_reason="Duplicate provider endpoint already planned")
        elif item["status"] == "pending":
            seen.add(route_key)
        plan.append(item)
    return plan


def tag_collection_records(item, results, run_id=None):
    """Attach source identity, validate fields and isolate provably invalid jobs."""
    quality_counts = {"VALID": 0, "INCOMPLETE": 0, "INVALID": 0}
    issue_counts = {}
    rejected_evidence = []
    collected = 0
    malformed = 0
    for result in results:
        if not result.ok:
            continue
        accepted = []
        for record in result.records or []:
            collected += 1
            if not isinstance(record, dict):
                malformed += 1
                accepted.append(record)
                continue
            record.setdefault("_jscc_source_id", item.get("source_id"))
            record.setdefault("_jscc_source_name", item.get("source"))
            if run_id:
                record["_jscc_run_id"] = run_id
            # Missing individual links may use the configured public source only
            # with independent posting identity. Never replace an unsafe supplied URL.
            if not any(record.get(key) for key in ("final_url", "source_url", "url")) and shared_corpus._external_job_id(record):
                try:
                    fallback = web.public_url(item.get("url") or "")
                    if isinstance(fallback, str) and urlsplit(fallback).scheme == "https":
                        record["source_url"] = fallback
                        record["source_url_kind"] = "careers_board_fallback"
                        record["source_url_label"] = "Source page (not a direct job link)"
                except (web.FetchError, ValueError, TypeError):
                    pass
            shared_corpus.apply_explicit_remote(record)
            quality = shared_corpus.assess_record_quality(
                record, source_hint=item.get("source"), run_id=run_id,
            )
            quality_counts[quality["verdict"]] += 1
            for code in quality["issues"]:
                issue_counts[code] = issue_counts.get(code, 0) + 1
            if quality["verdict"] != "INVALID":
                accepted.append(record)
            else:
                # Sanitized evidence only; never persist raw rejected posting content.
                rejected_evidence.append(quality)
        result.records = accepted
    item["records_collected_raw"] = collected
    item["records_malformed"] = malformed
    item["records_quality_excluded"] = quality_counts["INVALID"]
    item["records_scope_excluded"] = 0
    item["rejected_quality_evidence"] = rejected_evidence
    item["quality_counts"] = quality_counts
    item["quality_issues"] = dict(sorted(issue_counts.items()))
    item["_jscc_quality_rejected"] = quality_counts["INVALID"]
    item["_jscc_quality_accepted"] = quality_counts["VALID"] + quality_counts["INCOMPLETE"]


def _posting_scope_decision(posting, scope):
    """Per-tuple three-way scope membership; do not combine different tuples."""
    unknown = posting.role_family == "UNKNOWN"
    if not unknown and posting.role_family != str(scope.get("role_family") or "").strip().upper():
        return "EXCLUDED"
    # Exclusions are evaluated per signed tuple, not as a global ADMIN union.
    import re
    title = str(getattr(posting, "title", "") or "")
    description = str((getattr(posting, "payload", {}) or {}).get("description") or "")
    for key, evidence in (("excluded_role_keywords", title), ("deep_erp_terms", title + " " + description)):
        terms = [re.escape(str(value)) for value in scope.get(key) or [] if str(value).strip()]
        matched = terms and re.search(r"\b(?:" + "|".join(terms) + r")\b", evidence, re.I)
        if matched and (key == "excluded_role_keywords" or re.search(r"implement|consultant|specialist|functional", evidence, re.I)):
            return "EXCLUDED"
        if key == "deep_erp_terms" and terms and not description:
            unknown = True
    members=set(posting.role_subfamily or [])
    wanted=set(scope.get("role_subfamilies") or [])
    if not unknown and wanted:
        if members and not members.intersection(wanted):
            return "EXCLUDED"
        if not members:
            unknown=True
    for key,actual in (("work_modes",posting.work_mode),("contract_types",posting.contract_type)):
        allowed=set(scope.get(key) or [])
        if allowed:
            if actual=="unknown":
                unknown=True
            elif actual not in allowed:
                return "EXCLUDED"

    allowed_countries=set(scope.get("target_country_codes") or [])
    target_regions=set(scope.get("target_regions") or [])
    for region in target_regions:
        allowed_countries.update(engine.REGION_COUNTRIES.get(region,set()))
    excluded=set(scope.get("excluded_country_codes") or [])
    excluded_regions=set(scope.get("excluded_regions") or [])
    for region in excluded_regions:
        excluded.update(engine.REGION_COUNTRIES.get(region,set()))
    countries=set(posting.country_codes or [])
    remote=posting.work_mode=="remote"
    authorized=set(scope.get("remote_eligible_country_codes") or [])
    if remote:
        from geography_reference import remote_geography_decision
        decision=remote_geography_decision(posting.remote_scope, countries, allowed_countries,
            excluded, authorized, bool(allowed_countries or target_regions), excluded_regions)
        if decision["state"]=="INELIGIBLE":
            return "EXCLUDED"
        if decision["state"]=="UNKNOWN" and (allowed_countries or target_regions or excluded or excluded_regions or authorized):
            unknown=True
    elif countries:
        if countries & excluded or (allowed_countries and not (countries & allowed_countries)):
            return "EXCLUDED"
    elif allowed_countries or target_regions or excluded or excluded_regions:
        unknown=True
    return "UNRESOLVED" if unknown else "MATCHED"


def _posting_matches_scope(posting, scope):
    return _posting_scope_decision(posting,scope)!="EXCLUDED"


def apply_retrieve_scope(item, results, config):
    retrieve_scope = config.get("_jscc_retrieve_scope")
    scopes = retrieve_scope.get("scopes") if isinstance(retrieve_scope, dict) else None
    if not scopes:
        return results

    scoped_results = []
    excluded = 0
    unprojectable = 0
    unresolved_roles = 0
    matched_roles = 0
    matched_scope = 0
    unresolved_scope = 0
    for result in results:
        if not result.ok:
            scoped_results.append(result)
            continue
        records = []
        for record in result.records or []:
            if not isinstance(record, dict):
                continue
            posting = shared_corpus.prepare_posting(record, source_hint=item.get("source"))
            if posting is None:
                unprojectable += 1
                continue
            decisions = {_posting_scope_decision(posting, scope) for scope in scopes if isinstance(scope, dict)}
            if decisions.intersection({'MATCHED','UNRESOLVED'}):
                if 'MATCHED' in decisions:
                    matched_scope += 1
                else:
                    unresolved_scope += 1
                if posting.role_family == "UNKNOWN":
                    unresolved_roles += 1
                else:
                    matched_roles += 1
                records.append(record)
            else:
                excluded += 1
        scoped_results.append(engine.CollectionResult(
            result.connector,
            result.query,
            True,
            records,
            result.total_available,
            result.error,
            result.error_code,
            result.failure_stage,
            result.http_status,
            result.provider_request_attempts,
            result.provider_request_measurement,
            result.provider_scope_details,
        ))
    item["records_scope_excluded"] = excluded
    item["records_scope_unprojectable"] = unprojectable
    item["scope_accounted"] = True
    item["records_role_unresolved"] = unresolved_roles
    item["records_role_matched"] = matched_roles
    item["records_scope_matched"] = matched_scope
    item["records_scope_unresolved"] = unresolved_scope
    return scoped_results


SUCCESSFUL_SOURCE_OUTCOMES = frozenset({"success", "success_empty", "partial"})


def exclude_preflight_disabled_sources(plan, config):
    """Keep config-disabled JobsPipe visible in diagnostics, but not in the executable X/Y."""
    mode = str(config.get("jobspipe_mode") or
               ("direct" if config.get("jobspipe_enabled", True) else "disabled")).lower()
    if mode != "disabled":
        return
    for item in plan:
        if item.get("status") == "pending" and item.get("connector") == "jobspipe":
            reason = "JobsPipe disabled by configuration"
            item.update(status="skipped", outcome="disabled_config",
                        error=reason, failure_reason=reason)


def source_progress(plan, planned_source_ids):
    planned = [item for item in plan if item.get("source_id") in planned_source_ids]
    terminal = [item for item in planned if item.get("status") != "pending"]
    total = len(planned)
    processed = len(terminal)
    completed = sum(item.get("status") == "completed"
                    and item.get("outcome") in SUCCESSFUL_SOURCE_OUTCOMES for item in terminal)
    failed = sum(item.get("status") == "failed" for item in terminal)
    skipped = sum(item.get("status") == "skipped" for item in terminal)
    partial = sum(item.get("outcome") == "partial" for item in terminal)
    blocked = sum(item.get("outcome") == "blocked" for item in terminal)
    no_extractable = sum(item.get("outcome") == "no_extractable_jobs" for item in terminal)
    # Top-level sources_skipped counts ALL catalog skips; this progress field
    # explicitly accounts for the subset not admitted to executable X/Y.
    preflight_skipped = sum(item.get("status") == "skipped"
                           and item.get("source_id") not in planned_source_ids for item in plan)
    percent = 100 if total == 0 else min(100, (processed * 100) // total)
    return {
        "sources_total": total,
        "sources_processed": processed,
        "sources_good": completed,
        "sources_failed": failed,
        "sources_skipped": skipped,
        "sources_skipped_preflight": preflight_skipped,
        "sources_partial": partial,
        "sources_blocked": blocked,
        "sources_no_extractable_jobs": no_extractable,
        "percent": percent,
    }


def write_progress_status(now, run_id, plan, planned_source_ids, retrieve_scope=None, request_signature=None):
    progress = source_progress(plan, planned_source_ids)
    processed = [
        item for item in plan
        if item.get("source_id") in planned_source_ids and item.get("status") != "pending"
    ]
    payload = {
        "schema_version": engine.SCHEMA_VERSION,
        "run_id": run_id,
        "status": "in_progress",
        "started_at": now.isoformat(),
        "completed_at": None,
        "sources_configured": len(plan),
        "sources_active": sum(bool(item.get("active")) for item in plan),
        "sources_attempted": sum(item.get("status") in {"completed", "failed"} for item in processed),
        "sources_processed": sum(item.get("status") in {"completed", "failed"} for item in processed),
        "sources_succeeded": progress["sources_good"],
        "sources_failed": progress["sources_failed"],
        "sources_skipped": progress["sources_skipped"],
        "sources_partial": progress["sources_partial"],
        "sources": [item.get("source") for item in processed],
        "failed_sources": [item.get("source") for item in processed if item.get("status") == "failed"],
        "source_results": plan,
        "source_outcome_schema_version": "1.0",
        "progress": progress,
        "records_inspected": sum(int(item.get("records") or 0) for item in processed),
        "jobs_published": 0,
        "excluded": 0,
        "limitations": [],
        "request_signature": request_signature,
        "retrieve_scope": retrieve_scope,
    }
    if nile_only_dev_retrieve():
        shared_corpus.persist_run_progress(payload)
    engine.STATUS_PATH.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def collect_sources(config, state, now, plan, run_id=None, progress_callback=None):
    run_id = run_id or ("github-" + now.strftime("%Y%m%dT%H%M%SZ"))
    prepare_source_execution_ids(plan, run_id)
    with ThreadPoolExecutor(max_workers=12) as pool:
        futures = {}
        for item in plan:
            if item["connector"] != "web" or item["status"] != "pending":
                continue
            emit_source_started(run_id, item)
            futures[item["source_id"]] = pool.submit(
                web.collect,
                {"id": item["source_id"], "name": item["source"], "url": item["url"]},
                config,
                now,
            )
        collection, metadata, mode = collect_api_sources(config, state, now, plan, run_id, progress_callback)
        for item in plan:
            if item["connector"] != "web" or item["status"] != "pending":
                continue
            try:
                results, details = futures[item["source_id"]].result()
                item.update(details)
            except Exception as exc:
                results = [failure_result("web:" + str(item["source_id"]), "collect", exc)]
                item["web_outcome"] = "error"
                item["failure_reason"] = diagnostics.sanitize_text(exc)
            tag_collection_records(item, results, run_id=run_id)
            results = apply_retrieve_scope(item, results, config)
            record_results(item, results)
            collection.extend(results)
            if progress_callback:
                progress_callback()
    return collection, metadata, mode


def record_results(item, results):
    ok = [result for result in results if result.ok]
    failed = [result for result in results if not result.ok]
    measured = [r for r in results if isinstance(getattr(r, "provider_request_attempts", None), int)]
    if measured:
        item["provider_request_attempts"] = sum(r.provider_request_attempts for r in measured)
        item["provider_request_measurement"] = "+".join(sorted({r.provider_request_measurement or "unspecified" for r in measured}))
    else:
        item.setdefault("provider_request_attempts", None)
        item.setdefault("provider_request_measurement", "not_measured")
    item["records"] = sum(len(result.records) for result in ok)
    item["records_after_scope"] = item["records"]
    evidence=[r.provider_scope_details for r in results if r.provider_scope_details]
    if evidence:item['provider_scope_details']=evidence
    item['provider_scope_requests_observed']=bool(item.get('provider_request_attempts')) if item.get('provider_request_attempts') is not None else None
    # Counts of requests are not proof of their query parameters. Only allowlisted
    # adapter evidence supports observed native scope; other routes stay unverified.
    item["provider_scope_verification"]="PARAMETERS_OBSERVED" if any(d.get("requests") for d in evidence) else "ATTEMPTS_ONLY" if item["provider_scope_requests_observed"] else "NOT_VERIFIED"
    item["provider_scope_applied_dimensions"]=sorted({dim for d in evidence if d.get("requests") for dim in d.get("applied_dimensions",[])})
    planned = item.get("provider_scope_mode")
    item["provider_scope_observed_mode"] = (
        "NATIVE_FILTER_OBSERVED" if item["provider_scope_applied_dimensions"] else
        "ENUMERATION_ONLY" if planned == "ENUMERATION_ONLY" and item["provider_scope_requests_observed"] else
        "STATIC_PRESELECTED" if planned == "STATIC_PRESELECTED" and item["provider_scope_requests_observed"] else
        "NOT_VERIFIED"
    )
    item["provider_scope_limitation"] = (
        "NO_NATIVE_FILTER_OBSERVED" if planned == "QUERY_BOUNDED" and not item["provider_scope_applied_dimensions"] else
        "DOWNSTREAM_FILTER_REQUIRED" if planned in {"ENUMERATION_ONLY", "STATIC_PRESELECTED", "QUERY_BOUNDED"} else None
    )
    item["provider_reported_total"] = sum(int(result.total_available or 0) for result in ok)
    if item.get("scope_accounted"):
        raw = item["records_collected_raw"]
        accounted = sum(item.get(k, 0) for k in ("records_malformed", "records_quality_excluded", "records_scope_unprojectable", "records_scope_excluded", "records_scope_matched", "records_scope_unresolved"))
        retained = item.get("records_scope_matched", 0) + item.get("records_scope_unresolved", 0)
        item["scope_reconciliation"] = {"raw": raw, "accounted": accounted, "retained": retained, "delta": raw-accounted, "status": "PASS" if raw == accounted and retained == item["records"] else "MISMATCH"}
    item["error"] = "; ".join(
        diagnostics.sanitize_text(result.error or "Collection failed") for result in failed
    ) or None

    web_outcome = item.get("web_outcome")
    if not results:
        item.update(
            status="failed",
            outcome="failed",
            error=item.get("error") or "Connector returned no collection result",
            error_code="CONNECTOR_ERROR",
            failure_stage="fetch",
            http_status=None,
        )
    elif ok and failed:
        # Usable records exist, therefore the source is partial rather than failed.
        item["status"] = "completed"
        item["outcome"] = "partial"
        first = failed[0]
        item["http_status"] = first.http_status if first.http_status is not None else item.get("http_status")
        item["error_code"] = None
        item["failure_stage"] = None
    elif ok:
        item["status"] = "completed"
        item["outcome"] = "success" if item["records"] else "success_empty"
        item["error_code"] = None
        item["failure_stage"] = None
    elif web_outcome in {"blocked", "no_extractable_jobs"}:
        # A blocked/non-extractable public page is diagnostic, not evidence of zero vacancies
        # and not a connector runtime failure.
        item["status"] = "completed"
        item["outcome"] = web_outcome
        first = failed[0]
        item["http_status"] = first.http_status if first.http_status is not None else item.get("http_status")
        item["error_code"] = None
        item["failure_stage"] = None
    else:
        item["status"] = "failed"
        item["outcome"] = "failed"
        first = failed[0]
        http_status = first.http_status if first.http_status is not None else item.get("http_status")
        item["http_status"] = http_status
        item["error_code"] = first.error_code or error_code_for_http_status(http_status) or "CONNECTOR_ERROR"
        item["failure_stage"] = first.failure_stage or "fetch"

    rejected = item.get("_jscc_quality_rejected", 0)
    accepted = item.get("_jscc_quality_accepted", 0)
    if rejected and ok:
        if not accepted and not failed:
            item["status"] = "failed"
            item["outcome"] = "failed"
            item["error_code"] = "SCHEMA_ERROR"
            item["failure_stage"] = "parse"
            item["error"] = f"All {rejected} collected job(s) failed field quality"
        else:
            if accepted and item["records"]:
                item["status"] = "completed"
                item["outcome"] = "partial"
            elif accepted and not failed:
                item["status"] = "completed"
                item["outcome"] = "success_empty"
            if failed:
                first = failed[0]
                item["error_code"] = first.error_code or error_code_for_http_status(first.http_status) or "CONNECTOR_ERROR"
                item["failure_stage"] = first.failure_stage or "fetch"
            item["error"] = "; ".join(filter(None, (
                item.get("error"),
                f"rejected {rejected} of {accepted + rejected} collected job(s) for field quality",
            )))

    counts = item.get("quality_counts") or {}
    incomplete = int(counts.get("INCOMPLETE", 0))
    valid = int(counts.get("VALID", 0))
    invalid = int(counts.get("INVALID", 0))
    item["quality_disposition"] = (
        "NO_VALID_FIELDS" if (incomplete or invalid) and not valid else
        "MIXED" if incomplete or invalid else "VALID" if valid else "NOT_MEASURED"
    )
    # Qualify DEV collection with no fully validated rows and actual missing
    # essential fields. Do not mistake provenance-only uncertainty or a
    # successful out-of-scope response for transport failure.
    essential = {"TITLE_LISTING_ONLY", "DESCRIPTION_EMPTY", "LOCATION_EMPTY"}
    if (nile_only_dev_retrieve() and item.get("outcome") == "success"
            and item["records"] and incomplete and not valid
            and essential.intersection(item.get("quality_issues") or {})):
        item["outcome"] = "partial"
        item["error"] = f"{incomplete} collected job(s) incomplete; essential fields missing or provisional"
    if item.get("error") and not item.get("failure_reason"):
        item["failure_reason"] = item["error"]

    # Preserve bounded structured causes independently of the legacy hard-failure fields.
    causes = {}
    for result in failed:
        code = result.error_code or error_code_for_http_status(result.http_status) or "CONNECTOR_ERROR"
        stage = result.failure_stage or "fetch"
        key = f"{stage}:{code}:{result.http_status if result.http_status is not None else '-'}"
        causes[key] = causes.get(key, 0) + 1
    item["subresult_failure_counts"] = dict(sorted(causes.items()))
    item["queries"] = [{
        "query": result.query,
        "status": "completed" if result.ok else "failed",
        "outcome": ("success" if result.records else "success_empty") if result.ok else "failed",
        "records": len(result.records),
        "error": diagnostics.sanitize_text(result.error) if result.error else None,
        "error_code": None if result.ok else (result.error_code or "CONNECTOR_ERROR"),
        "failure_stage": None if result.ok else (result.failure_stage or "fetch"),
        "http_status": result.http_status,
    } for result in results]


def collect_ats(item, role_family=None, config=None):
    route = item.get("connector_config") or {}
    connector = item["connector"]
    company = item["source"]
    role_scopes=(config or {}).get("_jscc_retrieve_scope",{}).get("scopes") or []
    scope_kwargs={"role_scopes":role_scopes} if role_scopes else {}
    if connector == "smartrecruiters":
        if not (config or {}).get("_jscc_targeted_collection"):
            return smartrecruiters.collect(route["company_identifier"])
        specs,reason=smartrecruiters.native_query_plan(config)
        return smartrecruiters.collect(route["company_identifier"], native_plan=specs, plan_reason=reason, **scope_kwargs)
    if connector == "workday":
        terms = workday.scope_search_terms(config)
        query_kwargs = {"search_terms": terms} if terms else {}
        results = workday.collect(
            route["career_url"], company,
            detail_workers=route.get("detail_workers", 4),
            **query_kwargs, **scope_kwargs,
        )
        if company == "NTT DATA Romania" and (config or {}).get("_jscc_targeted_collection"):
            # The approved Workday URL is global. Keep only explicitly local
            # postings or unverified geography; never rewrite US into RO.
            # Mixed country postings with any Romanian location remain eligible.
            for result in results:
                if result.ok:
                    filtered = []
                    for row in result.records:
                        posting = shared_corpus.prepare_posting(row, source_hint=company)
                        if (posting is None or not row.get("_jscc_country_scope_complete")
                                or not posting.country_codes or "RO" in posting.country_codes):
                            filtered.append(row)
                    result.records = filtered
        return results
    if connector == "greenhouse":
        return greenhouse.collect(route["board_token"], company)
    if connector == "ashby":
        return ashby.collect(route["board_name"], company)
    if connector == "zoho_recruit":
        return zoho_recruit.collect_result(route["career_url"], company, role_family=role_family)
    if connector == "recruitee":
        return recruitee.collect(route["subdomain"], company)
    if connector == "bamboohr":
        return bamboohr.collect(route["subdomain"], company)
    if connector == "lever":
        return lever.collect(route["site"], company, region=route.get("region", "global"))
    if connector == "breezyhr":
        return breezyhr.collect(route["tenant"], company)
    if connector == "pinpoint":
        return pinpoint.collect(route["subdomain"], company)
    if connector == "workable":
        return workable.collect(route["subdomain"], company)
    if connector == "softgarden":
        return softgarden.collect(route["feed_url"], company, enrich_details=company == "Orange Romania", **({"regional_scope": True, "role_terms": workday.scope_search_terms(config)} if (config or {}).get("_jscc_targeted_collection") and company == "Orange Romania" else {}))
    if connector == "eightfold_public":
        terms = eightfold_public.bounded_terms(config)
        return eightfold_public.collect(route["base_url"], route["domain"], company, **({"search_terms": terms} if terms else {}), enrich_details=company == "Vodafone / VOIS")
    raise ValueError(f"Unsupported ATS connector: {connector}")


def collect_api_sources(config, state, now, plan, run_id=None, progress_callback=None):
    collection = []
    metadata = {}
    mode = str(config.get("jobspipe_mode") or ("direct" if config.get("jobspipe_enabled", True) else "disabled")).lower()
    ats_connectors = {"smartrecruiters", "workday", "greenhouse", "ashby", "recruitee", "bamboohr", "lever", "breezyhr", "pinpoint", "workable", "softgarden", "eightfold_public", "zoho_recruit"}
    for item in plan:
        if item["status"] != "pending" or item["connector"] == "web":
            continue
        connector = item["connector"]
        if connector == "jobspipe" and mode == "disabled":
            item.update(status="skipped", outcome="disabled_config",
                        error="JobsPipe disabled by configuration",
                        failure_reason="JobsPipe disabled by configuration")
            if progress_callback:
                progress_callback()
            continue
        if connector == "jobspipe" and mode == "direct" and state.get("usage", {}).get("provider_quota_exhausted_month") == now.strftime("%Y-%m"):
            item.update(status="skipped", outcome="skipped",
                        error="JobsPipe direct monthly quota exhausted; no API call",
                        failure_reason="JobsPipe direct monthly quota exhausted; no API call")
            if progress_callback:
                progress_callback()
            continue
        if connector == "jobicy":
            last = engine.parse_posted_datetime(state.get("source_last_attempt", {}).get(connector))
            if last and (now - last).total_seconds() < 3600:
                item.update(status="skipped", outcome="skipped",
                            error="Jobicy hourly polling limit; no API call",
                            failure_reason="Jobicy hourly polling limit; no API call")
                if progress_callback:
                    progress_callback()
                continue
            state.setdefault("source_last_attempt", {})[connector] = now.isoformat()
        if run_id:
            emit_source_started(run_id, item)
        try:
            if connector in ats_connectors:
                scopes = (config.get('_jscc_retrieve_scope') or {}).get('scopes') or []
                families = {str(scope.get('role_family') or '').upper() for scope in scopes if isinstance(scope, dict)}
                # The Zoho adapter's established PM metadata cross-listing check
                # accepts the legacy marker. Translate single canonical PM scopes,
                # without widening this provider-specific filter to mixed families.
                pm_family_only = families == {'PROJECT_DELIVERY_MANAGEMENT'}
                family = 'PROJECT_MANAGEMENT' if pm_family_only else None
                results = collect_ats(item, role_family=family, config=config)
            elif connector == "traefik":
                results = traefik.collect(item["url"], item["source"])
            elif connector == "jobicy":
                results = jobicy.collect(config)
            elif connector == "public_board":
                results = public_boards.collect(
                    {"id": item["source_id"], "name": item["source"], "url": item["url"]},
                    config,
                )
            elif connector == "jobspipe" and mode == "apify":
                results = apify.collect(config)
            elif connector == "jobspipe" and mode == "direct":
                results, credits, previews, budget = optimized.collect_incremental(config, state, now)
                metadata = {"credits_used": credits, "preview_counts": previews, "run_budget": budget,
                            "estimated_monthly_credits": state.get("usage", {}).get("estimated_credits_used", 0)}
            else:
                raise ClassifiedSourceError(
                    f"Unsupported connector: {connector}",
                    "CONFIG_ERROR",
                    "route_resolution",
                )
            if not results:
                raise ClassifiedSourceError(
                    "Connector returned no collection result",
                    "CONNECTOR_ERROR",
                    "fetch",
                )
        except Exception as exc:
            results = [failure_result(connector, "collect", exc)]
        tag_collection_records(item, results, run_id=run_id)
        results = apply_retrieve_scope(item, results, config)
        collection.extend(results)
        record_results(item, results)
        if progress_callback:
            progress_callback()
        if connector == "jobspipe" and mode == "direct" and "Monthly request quota exceeded" in (item["error"] or ""):
            state.setdefault("usage", {})["provider_quota_exhausted_month"] = now.strftime("%Y-%m")
    return collection, metadata, mode


def refresh_optimized_nile_after_commit(result, *, env=None, run=None):
    """Optional DEV projection; a failed projection cannot undo corpus commit."""
    env = os.environ if env is None else env
    run = subprocess.run if run is None else run
    if (env.get("APP_ENV") != "dev" or env.get("JSCC_659_JOURNAL") != "1"
            or not isinstance(result, dict) or result.get("status") != "persisted"):
        return "SKIPPED"
    try:
        run(["node", str(engine.ROOT / "command-api/scripts/refresh-optimized-nile.mjs")],
            env=dict(env), cwd=str(engine.ROOT), check=True, timeout=300)
        return "PASS"
    except (OSError, subprocess.SubprocessError):
        return "FAILED"


def nile_only_dev_retrieve(env=None):
    """The admitted DEV Cloud Run worker must not read or publish job snapshots."""
    env = os.environ if env is None else env
    return dev_product_runtime(env)


def run(config, now, run_id=None, retrieve_scope=None, request_signature=None):
    state = optimized.load_state(now)
    run_id = run_id or ("github-" + now.strftime("%Y%m%dT%H%M%SZ"))
    retrieve_scope = retrieve_scope if isinstance(retrieve_scope, dict) else None
    request_signature = str(request_signature or "").strip().casefold() or None
    raw_plan = build_plan(json.loads(SOURCES_PATH.read_text(encoding="utf-8")))
    # An explicit empty bounded source set is NO sources, never an unrestricted
    # provider scan. Only legacy unscoped executions may use the full catalog.
    bounded = retrieve_scope is not None
    if bounded:
        ids = retrieve_scope.get("effective_source_ids")
        if not isinstance(ids, list) or any(not isinstance(v, str) or not v.strip() for v in ids):
            raise ValueError("bounded Retrieve requires an explicit source ID array")
        effective_source_ids = set(ids)
    else:
        effective_source_ids = None
    plan = [
        item for item in raw_plan
        if effective_source_ids is None or str(item.get("source_id") or "") in effective_source_ids
    ]
    scope_families = sorted({
        str(scope.get("role_family") or "").strip().upper()
        for scope in ((retrieve_scope or {}).get("scopes") or [])
        if isinstance(scope, dict) and str(scope.get("role_family") or "").strip()
    })
    for item in plan:
        item["request_signature"] = request_signature
        item["retrieve_scope_role_families"] = scope_families
    prepare_source_execution_ids(plan, run_id)
    exclude_preflight_disabled_sources(plan, config)
    planned_source_ids = {item.get("source_id") for item in plan if item.get("status") == "pending"}
    write_progress_status(now, run_id, plan, planned_source_ids, retrieve_scope, request_signature)
    progress_callback = lambda: write_progress_status(
        now, run_id, plan, planned_source_ids, retrieve_scope, request_signature
    )
    collection_config = shared_corpus.shared_collection_config(
        config, retrieve_scope=retrieve_scope, request_signature=request_signature
    )
    diagnostics.emit_event(
        "search.run.started",
        "INFO",
        run_id=run_id,
        source_strategy=collection_config.get("source_strategy") or "all active sources equally",
        sources_configured=len(plan),
        sources_active=sum(item["active"] for item in plan),
    )
    for item in plan:
        if item.get("status") == "pending":
            mode_name, evidence = provider_scope_capability(item, collection_config)
        else:
            mode_name, evidence = "NOT_EXECUTED", str(item.get("outcome") or item.get("status") or "unknown")
        item["provider_scope_mode"] = mode_name
        item["provider_scope_evidence"] = evidence
        item["provider_scope_verification"] = "PLANNED_NOT_OBSERVED" if mode_name!="NOT_EXECUTED" else "NOT_EXECUTED"
        item["provider_scope_applied_dimensions"] = []
        item["provider_scope_capability"] = provider_scope_dimensions(item)
    collection, metadata, mode = collect_sources(
        collection_config, state, now, plan, run_id, progress_callback
    )
    finalize_source_outcomes(plan, run_id)
    progress_callback()
    successful = any(result.ok for result in collection)
    shared_corpus_result = None
    output = None
    nile_only = nile_only_dev_retrieve()
    if successful:
        # Persist the shared corpus before any legacy publication.
        shared_corpus_result = shared_corpus.persist_collection(
            collection,
            plan,
            run_id=run_id,
            now=now,
            advance_lifecycle=not bool(retrieve_scope),
        )
        if nile_only:
            if (shared_corpus_result.get("status") != "persisted"
                    or not isinstance(shared_corpus_result.get("canonical_publication_by_preferred_source"), dict)):
                raise RuntimeError("DEV Nile publication evidence unavailable")
            model_status = refresh_optimized_nile_after_commit(shared_corpus_result)
            if model_status != "SKIPPED":
                shared_corpus_result["optimized_model_status"] = model_status
                diagnostics.emit_event("search.model.refresh", "INFO" if model_status == "PASS" else "WARN", run_id=run_id, status=model_status)
        else:
            output = engine.process_records(config, collection, now)
            output = optimized.merge_with_existing(output, state, config, now)
            output["incremental_sync"] = mode == "direct"
            engine.JOBS_PATH.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            published, excluded = output["results"], output["excluded_count"]
    elif not nile_only:
        current = json.loads(engine.JOBS_PATH.read_text()) if engine.JOBS_PATH.exists() else {}
        published, excluded = len(current.get("jobs") or []), 0
    if nile_only:
        raw = aggregate_source_results(plan)["source_record_totals"]["records_collected_raw"]
        projected = int((shared_corpus_result or {}).get("records_projected", 0))
        published = sum((shared_corpus_result or {}).get("canonical_publication_by_preferred_source", {}).values())
        excluded = max(0, raw - projected)
    engine.write_status(now, collection, published, excluded)
    if mode == "apify" and any(item["connector"] == "jobspipe" and item["status"] in {"completed", "failed"} for item in plan):
        apify.update_status([r for r in collection if r.connector.startswith("jobspipe")],
                            max(100, min(20000, int(config.get("jobspipe_apify_max_items_per_run", 5000)))))
    status = json.loads(engine.STATUS_PATH.read_text())
    status["run_id"] = run_id
    status["started_at"] = now.isoformat()
    status["request_signature"] = request_signature
    status["retrieve_scope"] = retrieve_scope
    if nile_only:
        status["records_inspected"] = raw
        status["publication_basis"] = "distinct_active_shared_jobs_by_api_preferred_source"
        status["excluded_basis"] = "raw_records_minus_projected_postings"
    if output is not None:
        status["excluded_by_reason"] = output.get("excluded_by_reason") or {}
        status["excluded_by_category"] = output.get("excluded_by_category") or {}
        status["role_filter_audit"] = output.get("role_filter_audit") or {}
    else:
        status["excluded_by_reason"] = {}
        status["excluded_by_category"] = {}
        status["role_filter_audit"] = {}
    status["shared_corpus"] = shared_corpus_result or {
        "status": "not_attempted",
        "records_projected": 0,
        "records_skipped": 0,
        "postings_created": 0,
        "postings_updated": 0,
        "lifecycle_advanced": 0,
    }
    status["source_outcome_schema_version"] = "1.0"
    status["progress"] = source_progress(plan, planned_source_ids)
    status["progress"]["jobs_collected_or_updated"] = int(
        (shared_corpus_result or {}).get("postings_created", 0)
        + (shared_corpus_result or {}).get("postings_updated", 0)
    )
    per_source = (shared_corpus_result or {}).get("per_source_postings", {})
    publication = (shared_corpus_result or {}).get("canonical_publication_by_preferred_source")
    if nile_only and not successful:
        publication = {}
    publication_known = isinstance(publication, dict)
    planned_ids = {item["source_id"] for item in plan}
    for item in plan:
        counts = per_source.get(item["source_id"], {})
        item["postings_created"] = int(counts.get("postings_created", 0))
        item["postings_updated"] = int(counts.get("postings_updated", 0))
        item["canonical_jobs_published_this_run"] = int(publication.get(item["source_id"], 0)) if publication_known else None
    status.update(aggregate_source_results(plan))
    status["source_quality_inventory"] = dict(sorted(Counter(
        item.get("quality_disposition", "NOT_MEASURED") for item in plan).items()))
    for item in plan:
        if item.get("status") in {"skipped", "inactive", "unsupported"}:
            item["provider_scope_mode"] = "NOT_EXECUTED"
            item["provider_scope_evidence"] = str(item.get("outcome") or item.get("status"))
            item["provider_scope_verification"] = "NOT_EXECUTED"
    status["provider_scope_inventory"] = dict(sorted(Counter(item.get("provider_scope_mode", "UNKNOWN") for item in plan).items()))
    status["provider_scope_verification_inventory"]=dict(sorted(Counter(item.get("provider_scope_verification","NOT_VERIFIED") for item in plan).items()))
    status["provider_scope_observed_inventory"] = dict(sorted(Counter(item.get("provider_scope_observed_mode", "NOT_EXECUTED" if item.get("provider_scope_mode") == "NOT_EXECUTED" else "NOT_VERIFIED") for item in plan).items()))
    scope_checks = [item["scope_reconciliation"] for item in plan if item.get("scope_reconciliation")]
    persisted = (shared_corpus_result or {}).get("status") == "persisted"
    projection = (shared_corpus_result or {}).get("records_projected") if persisted else None
    writes = (shared_corpus_result or {}).get("postings_created", 0) + (shared_corpus_result or {}).get("postings_updated", 0) if persisted else None
    attempted_rows = sum(item.get("records_after_scope", 0) for item in plan)
    projection_skips = (shared_corpus_result or {}).get("records_skipped") if persisted else None
    status["retrieve_reconciliation"] = {
        "source_checks": len(scope_checks),
        "source_mismatches": sum(c["status"] != "PASS" for c in scope_checks),
        "retained_records": attempted_rows,
        "projected_records": projection,
        "projection_skips": projection_skips,
        "posting_writes": writes,
        "projection_delta": attempted_rows - projection - projection_skips if persisted else None,
        "write_delta": projection - writes if persisted else None,
        "status": "MISMATCH" if any(c["status"] != "PASS" for c in scope_checks) or (persisted and (attempted_rows != projection + projection_skips or projection != writes)) else "PASS" if persisted and scope_checks else "NOT_MEASURED",
    }
    status["canonical_publication"] = {
        "basis": "distinct_active_shared_jobs_by_api_preferred_source",
        "measured": publication_known,
        "canonical_jobs_published_this_run": sum(publication.values()) if publication_known else None,
        "attributed_to_planned_sources": sum(value for key, value in publication.items() if key in planned_ids) if publication_known else None,
        "attributed_to_other_sources": sum(value for key, value in publication.items() if key not in planned_ids) if publication_known else None,
        "profile_opportunities": None,
    }
    attempted = [item for item in plan if item["status"] in {"completed", "failed"}]
    status.update({"source_strategy": config.get("source_strategy") or "all active sources equally",
                   "sources_configured": len(plan), "sources_active": sum(item["active"] for item in plan),
                   "sources_attempted": len(attempted), "sources_processed": len(attempted),
                   "sources": [item["source"] for item in attempted], "source_results": plan,
                   "failed_sources": [item["source"] for item in plan if item["status"] == "failed"]})
    # "completed" is a legacy transport state: blocked/non-extractable
    # outcomes must not be advertised as successful collection.
    status["sources_succeeded"] = sum(
        item.get("status") == "completed"
        and item.get("outcome") in SUCCESSFUL_SOURCE_OUTCOMES for item in plan
    )
    for field, value in (("failed", "failed"), ("unsupported", "unsupported"),
                         ("skipped", "skipped"), ("inactive", "inactive")):
        status["sources_" + field] = sum(item["status"] == value for item in plan)
    status["sources_with_records"] = sum(item["records"] > 0 for item in plan)
    for outcome in ("partial", "blocked", "no_extractable_jobs"):
        status["sources_" + outcome] = sum(item.get("outcome") == outcome for item in plan)
    status["limitations"] = [f'{item["source"]}: {item["error"]}' for item in plan if item["status"] in {"skipped", "unsupported", "inactive"} and item.get("error")]
    if not collection and not status["sources_unsupported"]:
        status["status"] = "completed"
    if successful and (status["sources_failed"] or status["sources_unsupported"]):
        status["status"] = "completed_with_errors"
    status.setdefault("jobspipe_transport", {"mode": mode})
    status["jobspipe_transport"]["provider_enabled"] = any(item["connector"] == "jobspipe" and item["active"] for item in plan) and mode != "disabled"
    if metadata:
        status["jobspipe_optimization"] = metadata
    engine.STATUS_PATH.write_text(json.dumps(status, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    optimized.save_state(state)

    for item in plan:
        emit_source_final(run_id, item)

    run_level = "ERROR" if status["status"] == "failed" else ("WARN" if status["status"] == "completed_with_errors" else "INFO")
    diagnostics.emit_event(
        "search.run.completed",
        run_level,
        run_id=run_id,
        status=status["status"],
        records_inspected=status.get("records_inspected", 0),
        jobs_published=status.get("jobs_published", 0),
        excluded=status.get("excluded", 0),
        **{field: status[field] for field in COUNTERS},
    )
    # A compact audit survives tail-limited log access without job content.
    diagnostics.emit_event("search.run.audit", run_level, run_id=run_id,
        record_totals=status["source_record_totals"],
        provider_scope_inventory=status["provider_scope_inventory"],
        quality_inventory=status["source_quality_inventory"],
        publication=status["canonical_publication"],
        projected_postings=int((shared_corpus_result or {}).get("records_projected", 0)),
        failure_codes=status["source_failure_codes"])
    failed = [item for item in plan if item.get("outcome") == "failed"]
    for offset in range(0, len(failed), 15):
        diagnostics.emit_event("search.run.failed_sources", "WARN", run_id=run_id,
            offset=offset, total=len(failed), sources=[
                {"source_id": item.get("source_id"), "source": item.get("source"),
                 "code": item.get("error_code"), "stage": item.get("failure_stage")}
                for item in failed[offset:offset+15]])
    print(json.dumps({field: status[field] for field in COUNTERS}))
    return 2 if status["status"] == "failed" else 0
