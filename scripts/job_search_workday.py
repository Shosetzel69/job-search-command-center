"""Workday public CXS adapter.

The connector only collects and normalizes provider data. Geography, filtering,
deduplication and scoring remain in the canonical search engine.
"""

import json
import time
import math
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from concurrent.futures import ThreadPoolExecutor
import re
from html.parser import HTMLParser
from urllib.parse import quote, urlsplit
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import job_search as engine
import diagnostics

PAGE_SIZE = 20
MAX_POSTINGS = 500
MAX_BYTES = 5 * 1024 * 1024
WORKDAY_HOST = re.compile(r"^[a-z0-9-]+\.wd[0-9]+\.myworkdayjobs\.com$", re.I)
LOCALE = re.compile(r"^[a-z]{2}(?:-[A-Z]{2})?$")


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


def plain_text(value):
    parser = PlainText()
    parser.feed(str(value or ""))
    return " ".join(part.strip() for part in parser.parts if part.strip())


def parse_career_url(career_url):
    parsed = urlsplit(str(career_url or "").strip())
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or parsed.username or parsed.password or parsed.port or not WORKDAY_HOST.fullmatch(host):
        raise ValueError("Workday career_url must be an HTTPS myworkdayjobs.com tenant URL")

    parts = [part for part in parsed.path.split("/") if part]
    locale = None
    if parts and LOCALE.fullmatch(parts[0]):
        locale = parts.pop(0)
    if not parts:
        raise ValueError("Workday career_url must include a site name")
    site = parts[0]
    tenant = host.split(".", 1)[0]
    origin = f"https://{host}"
    public_base = f"{origin}/{locale}/{site}" if locale else f"{origin}/{site}"
    cxs_base = f"{origin}/wday/cxs/{quote(tenant, safe='')}/{quote(site, safe='')}"
    return {"host": host, "tenant": tenant, "site": site, "locale": locale,
            "origin": origin, "public_base": public_base, "cxs_base": cxs_base}


def _request_json(request, opener=urlopen, max_attempts=3):
    last_error = None
    for attempt in range(max_attempts):
        try:
            with opener(request, timeout=30) as response:
                body = response.read(MAX_BYTES + 1)
            break
        except HTTPError as exc:
            last_error = exc
            if exc.code != 429 or attempt + 1 >= max_attempts:
                raise
            # Honor the provider's Retry-After rather than retrying earlier.
            # A long cooldown is deferred to the next authorized run.
            retry_after = 0
            raw = (exc.headers or {}).get("Retry-After")
            if raw is not None:
                try:
                    if str(raw).strip().isdigit():
                        retry_after = int(raw)
                    else:
                        date = parsedate_to_datetime(str(raw))
                        if date.tzinfo is None:
                            raise ValueError("Retry-After date has no timezone")
                        retry_after = max(0, math.ceil((date - datetime.now(timezone.utc)).total_seconds()))
                except (TypeError, ValueError, OverflowError):
                    # A malformed explicit cooldown is not permission to retry early.
                    raise exc
            if retry_after > 20:
                raise
            time.sleep(max(1, retry_after or 2 ** attempt))
    else:
        raise last_error
    if len(body) > MAX_BYTES:
        raise ValueError("Workday response exceeds size limit")
    payload = json.loads(body)
    if not isinstance(payload, dict):
        raise ValueError("Workday response must be a JSON object")
    return payload


def _post_page(board, offset, opener=urlopen, search_text=""):
    payload = json.dumps({
        "appliedFacets": {},
        "limit": PAGE_SIZE,
        "offset": offset,
        "searchText": search_text,
    }).encode("utf-8")
    request = Request(
        board["cxs_base"] + "/jobs",
        data=payload,
        headers={
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Accept-Language": "en-US",
            "Referer": board["public_base"] + "/",
            "User-Agent": "job-search-command-center/1.0",
        },
        method="POST",
    )
    return _request_json(request, opener=opener)


def _valid_external_path(value):
    """Accept only provider-local CXS paths; never construct external URLs."""
    if not isinstance(value, str) or not value.startswith("/") or value.startswith("//"):
        return False
    if any(char in value for char in ("\\", "?", "#", "\r", "\n", "\t", " ")):
        return False
    return all(part not in {".", ".."} for part in value.split("/"))


def _get_detail(board, external_path, opener=urlopen):
    path = str(external_path or "").strip()
    if not _valid_external_path(path):
        raise ValueError("Malformed Workday posting: invalid externalPath")
    request = Request(
        board["cxs_base"] + path,
        headers={
            "Accept": "application/json",
            "Accept-Language": "en-US",
            "Referer": board["public_base"] + path,
            "User-Agent": "job-search-command-center/1.0",
        },
    )
    return _request_json(request, opener=opener)


def _country_name(value):
    code = str(value or "").strip().upper()
    if len(code) == 2:
        return engine.COUNTRY_NAMES.get(code, code)
    return str(value or "").strip() or None


def _country_from_detail(info):
    requisition_location = info.get("jobRequisitionLocation") or {}
    country_obj = requisition_location.get("country") or {}
    if isinstance(country_obj, dict):
        code = country_obj.get("alpha2Code") or country_obj.get("code")
        if code:
            return _country_name(code)
    country = info.get("country")
    if isinstance(country, dict):
        country = country.get("name") or country.get("alpha2Code")
    return _country_name(country)


def normalize(detail, summary, board, company_name):
    info = detail.get("jobPostingInfo") or {}
    if not isinstance(info, dict):
        raise ValueError("Malformed Workday posting detail")

    external_path = summary.get("externalPath")
    title = info.get("title") or summary.get("title")
    posting_id = info.get("jobReqId") or info.get("jobPostingId")
    if not posting_id and external_path:
        posting_id = str(external_path).rstrip("/").rsplit("/", 1)[-1]
    if not all((external_path, title, posting_id, company_name)):
        raise ValueError("Malformed Workday posting: missing path/title/id/company")

    location = str(info.get("location") or summary.get("locationsText") or "").strip()
    additional = info.get("additionalLocations") or []
    if isinstance(additional, list):
        extra_locations = []
        for item in additional:
            if isinstance(item, dict):
                value = item.get("location") or item.get("name")
            else:
                value = item
            if value and str(value).strip() not in extra_locations:
                extra_locations.append(str(value).strip())
        if extra_locations:
            location = "; ".join([value for value in [location, *extra_locations] if value])

    country = _country_from_detail(info)
    countries = [country] if country else []
    additional_verified = isinstance(additional, list)
    for item in additional if isinstance(additional, list) else []:
        extra_country = _country_from_detail(item) if isinstance(item, dict) else None
        if not extra_country:
            additional_verified = False
        elif extra_country not in countries:
            countries.append(extra_country)
    remote_text = " ".join(str(info.get(key) or "") for key in ("remoteType", "workplaceType"))
    # Missing remote data is not proof of an on-site role.
    mode_evidence = remote_text.strip().casefold()
    if re.search(r"\bhybrid\b", mode_evidence):
        arrangement = "hybrid"
    elif re.search(r"\b(?:on[ -]?site|in[ -]?office|not remote)\b", mode_evidence):
        arrangement = "onsite"
    elif re.search(r"\bremote\b", mode_evidence):
        arrangement = "remote"
    else:
        arrangement = "unknown"
    remote = arrangement == "remote"
    employment = info.get("timeType") or info.get("employmentType")
    source_url = board["public_base"] + str(external_path)

    return {
        "id": f"workday:{board['tenant']}:{board['site']}:{posting_id}",
        "job_title": str(title).strip(),
        "company": str(company_name).strip(),
        "description": plain_text(info.get("jobDescription")),
        "location": location,
        "countries": countries,
        "_jscc_country_scope_complete": bool(country and additional_verified),
        "remote": remote,
        "work_arrangement": arrangement,
        "employment_statuses": engine.list_values(employment),
        "date_posted": info.get("startDate"),
        "source_url": source_url,
        "sources": [{"provider": "Workday", "tenant": board["tenant"], "site": board["site"]}],
        "_jscc_field_provenance": {
            **({"title": "ATS_FIELD" if info.get("title") else "LISTING_CARD"} if title else {}),
            **({"description": "ATS_FIELD"} if info.get("jobDescription") else {}),
            **({"location": "ATS_FIELD" if info.get("location") else "LISTING_CARD"} if location else {}),
            **({"date_posted": "ATS_FIELD"} if info.get("startDate") else {}),
        },
    }


# Broad tokens cover all known title alternatives in the canonical subfamily
# contract. Never silently truncate a mixed scope to a subset of the terms.
from retrieve_provider_queries import SCOPE_TERMS, scope_search_terms, listing_role_excluded


def _scoped_summaries(board, terms, max_postings, opener):
    """Round-robin CXS search, with the same total paging and detail budget.
    A capped or failed search is partial, never authoritative absence.
    """
    active = {term: 0 for term in terms}
    unique = {}
    pages_left = (max_postings + PAGE_SIZE - 1) // PAGE_SIZE
    partial = False
    while active and pages_left and len(unique) < max_postings:
        for term, offset in list(active.items()):
            if not pages_left or len(unique) >= max_postings:
                break
            pages_left -= 1
            page = _post_page(board, offset, opener=opener, search_text=term)
            rows = page.get("jobPostings")
            if not isinstance(rows, list):
                raise ValueError("Workday jobs response must contain a jobPostings array")
            for row in rows:
                if not isinstance(row, dict):
                    partial = True
                    continue
                path = row.get("externalPath")
                if not _valid_external_path(path):
                    partial = True
                    continue
                if len(unique) < max_postings:
                    unique[path] = row
                elif path not in unique:
                    partial = True
            total = page.get("total")
            if len(rows) < PAGE_SIZE or (isinstance(total, int) and offset + PAGE_SIZE >= total):
                active.pop(term)
            else:
                active[term] += PAGE_SIZE
    return list(unique.values()), partial or bool(active)


@engine.measure_provider_opener
def collect(career_url, company_name, max_postings=MAX_POSTINGS, opener=urlopen, detail_workers=1, search_terms=(), role_scopes=()):
    company_name = str(company_name or "").strip()
    if not company_name:
        raise ValueError("Workday company_name is required")
    if not isinstance(max_postings, int) or max_postings < 1 or max_postings > MAX_POSTINGS:
        raise ValueError(f"max_postings must be between 1 and {MAX_POSTINGS}")
    if not isinstance(detail_workers, int) or detail_workers < 1 or detail_workers > 8:
        raise ValueError("detail_workers must be between 1 and 8")

    board = parse_career_url(career_url)
    summaries = []
    scoped_partial = False
    if search_terms:
        terms = tuple(sorted(set(search_terms)))
        if len(terms) > 8 or any(term not in {v for values in SCOPE_TERMS.values() for v in values} for term in terms):
            raise ValueError("Invalid Workday search terms")
        summaries, scoped_partial = _scoped_summaries(board, terms, max_postings, opener)
    offset = 0
    total = None
    while not search_terms and len(summaries) < max_postings:
        payload = _post_page(board, offset, opener=opener)
        postings = payload.get("jobPostings")
        if not isinstance(postings, list):
            raise ValueError("Workday jobs response must contain a jobPostings array")
        if total is None and isinstance(payload.get("total"), int):
            total = payload["total"]
        summaries.extend(postings[:max_postings - len(summaries)])
        if not postings or len(postings) < PAGE_SIZE:
            break
        offset += PAGE_SIZE
        if isinstance(total, int) and offset >= total:
            break

    selected = summaries[:max_postings]
    for summary in selected:
        if not isinstance(summary, dict):
            raise ValueError("Malformed Workday posting summary")

    # One stale/malformed CXS row must not discard the other valid jobs.
    # Preserve a source-level partial diagnostic instead of silently hiding it.
    invalid_paths = sum(not _valid_external_path(s.get("externalPath")) for s in selected)
    valid = [s for s in selected if _valid_external_path(s.get("externalPath"))]
    if selected and not valid:
        raise ValueError("Malformed Workday posting: invalid externalPath")

    listing_count=len(valid)
    valid=[summary for summary in valid if not listing_role_excluded(summary.get('title'), role_scopes)]
    skipped_details=listing_count-len(valid)

    def load_record(summary):
        detail = _get_detail(board, summary.get("externalPath"), opener=opener)
        return normalize(detail, summary, board, company_name)

    # Collect detail failures independently. Do not enqueue an entire board
    # after a provider has exhausted the existing retry allowance.
    def load_checked(summary):
        try:
            return load_record(summary), None
        except (HTTPError, URLError, OSError, ValueError) as exc:
            return None, exc

    records, detail_errors = [], []
    deferred_details = 0
    with ThreadPoolExecutor(max_workers=detail_workers) as pool:
        for offset in range(0, len(valid), detail_workers):
            batch = valid[offset:offset + detail_workers]
            outcomes = list(pool.map(load_checked, batch))
            records.extend(record for record, _ in outcomes if record is not None)
            detail_errors.extend(error for _, error in outcomes if error is not None)
            if any(isinstance(error, HTTPError) and error.code in {401, 403, 429}
                   for _, error in outcomes):
                deferred_details = len(valid) - offset - len(batch)
                break

    connector = f"workday:{board['tenant']}:{board['site']}"
    # No usable detail after failures must remain a real failure, not empty success.
    result = ([engine.CollectionResult(connector, "public_cxs", True, records, len(records))]
              if records or not detail_errors else [])
    if result:
        result[0].provider_scope_details={'query_terms':list(search_terms),'listing_valid':listing_count,'details_skipped_out_of_scope':skipped_details}
    if detail_errors:
        def failure_kind(error):
            if isinstance(error, HTTPError):
                code = {401: "AUTH_REQUIRED", 403: "ACCESS_DENIED", 429: "RATE_LIMITED"}.get(
                    error.code, "HTTP_SERVER_ERROR" if error.code >= 500 else "HTTP_CLIENT_ERROR")
                return code, "authentication" if error.code in {401, 403} else "fetch", error.code
            if isinstance(error, ValueError):
                return "SCHEMA_ERROR", "parse", None
            return "NETWORK_ERROR", "fetch", None
        groups = {}
        for error in detail_errors:
            kind = failure_kind(error)
            groups[kind] = groups.get(kind, 0) + 1
        for (code, stage, http), count in groups.items():
            result.append(engine.CollectionResult(connector, "detail_partial", False, [], 0,
                diagnostics.sanitize_text(f"{count} Workday detail(s) failed: {code}; {deferred_details} not requested after access/rate limit"),
                error_code=code, failure_stage=stage, http_status=http))
    if scoped_partial:
        result.append(engine.CollectionResult(connector, "bounded_search_partial", False, [], 0,
            "Workday scoped search incomplete within existing request cap or malformed rows",
            error_code="SCHEMA_ERROR", failure_stage="parse"))
    if invalid_paths:
        result.append(engine.CollectionResult(
            connector, "invalid_externalPath", False, [], 0,
            f"Skipped {invalid_paths} Workday posting(s) with invalid externalPath",
            error_code="SCHEMA_ERROR", failure_stage="parse",
        ))
    return result
