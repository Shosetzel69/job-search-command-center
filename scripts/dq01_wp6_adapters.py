"""WP6 offline candidate adapters. No runtime registry integration or network calls.

Jobgether: https://jobgether.com/developers
JobServe: saved-search RSS; shared reuse requires explicit permission.
Only normalize supplied fixtures; source activation remains a separate gate.
"""
import re
import xml.etree.ElementTree as ET
from urllib.parse import urlencode, urlsplit

def _link(value, domain):
    if not isinstance(value, str):
        raise ValueError("Missing listing URL")
    p = urlsplit(value)
    if (p.scheme != "https" or p.hostname not in {domain, "www." + domain}
            or p.username or p.password or p.port or not p.path.strip("/")):
        raise ValueError("Untrusted listing URL")
    return value

def jobgether_query(keyword, page=1):
    if not isinstance(keyword, str) or not keyword.strip() or len(keyword) > 120:
        raise ValueError("Explicit bounded keyword required")
    if type(page) is not int or not 1 <= page <= 2:
        raise ValueError("Candidate budget: two pages maximum")
    return "https://jobgether.com/api/v1/jobs?" + urlencode({
        "keyword": keyword.strip(), "sort": "date", "page": page, "limit": 25})

def jobgether_page(payload, page):
    if type(page) is not int or not 1 <= page <= 2:
        raise ValueError("Invalid requested page")
    if not isinstance(payload, dict) or not isinstance(payload.get("jobs"), list):
        raise ValueError("Missing jobs array")
    pagination = payload.get("pagination")
    if (not isinstance(pagination, dict) or pagination.get("page") != page
            or type(pagination.get("hasMore")) is not bool
            or pagination.get("limit") != 25 or len(payload["jobs"]) > 25):
        raise ValueError("Invalid pagination")
    rows, seen = [], set()
    for item in payload["jobs"]:
        if not isinstance(item, dict):
            raise ValueError("Invalid listing")
        identity, title = item.get("id"), item.get("title")
        if not isinstance(identity, str) or not identity.strip() or not isinstance(title, str) or not title.strip():
            raise ValueError("Missing identity/title")
        url = _link(item.get("url"), "jobgether.com")
        if identity in seen:
            continue
        seen.add(identity)
        mode = {"full remote": "remote", "hybrid": "hybrid"}.get(str(item.get("remote") or "").lower(), "unknown")
        # API location semantics not verified as applicant eligibility.
        rows.append({"id": "jobgether:" + identity, "job_title": title,
            "company": item.get("company") or "Nespecificata",
            "source_url": url, "description": "", "date_posted": item.get("postedAt"),
            "location": "", "provider_location_raw": item.get("location"),
            "country_codes": [], "remote_scope": "unknown", "work_mode": mode,
            "work_arrangement": mode, "remote": mode == "remote", "hybrid": mode == "hybrid",
            "employment_statuses": [item["contractType"]] if isinstance(item.get("contractType"), str) else [],
            "_jscc_field_provenance": {"title": "PUBLIC_API_FIELD"},
            "sources": [{"provider": "Jobgether"}]})
    return {"records": rows, "has_more": pagination["hasMore"],
            "budget_exhausted": page == 2 and pagination["hasMore"]}

def jobserve_rss(payload):
    """RSS 2.0 fixture only; no assumed remote mode, employer or geography."""
    if not isinstance(payload, bytes) or len(payload) > 2 * 1024 * 1024:
        raise ValueError("Invalid RSS size/type")
    if re.search(br"<!\s*(?:DOCTYPE|ENTITY)", payload, re.I):
        raise ValueError("XML declarations forbidden")
    # UTF-8 only; prevents alternate encodings bypassing declaration checks.
    try:
        root = ET.fromstring(payload.decode("utf-8"))
    except (UnicodeError, ET.ParseError) as exc:
        raise ValueError("Invalid RSS") from exc
    channels = root.findall("channel")
    if root.tag != "rss" or len(channels) != 1:
        raise ValueError("Expected RSS channel")
    rows, seen = [], set()
    for item in channels[0].findall("item"):
        title = (item.findtext("title") or "").strip()
        url = _link(item.findtext("link"), "jobserve.com")
        if not title:
            raise ValueError("Missing title")
        if url in seen:
            continue
        seen.add(url)
        rows.append({"id": "jobserve:" + url, "job_title": title,
            "source_url": url, "company": "Nespecificata", "description": "",
            "location": "", "country_codes": [], "remote_scope": "unknown",
            "work_mode": "unknown", "work_arrangement": "unknown",
            "remote": False, "hybrid": False, "date_posted": None,
            "provider_date_raw": item.findtext("pubDate"),
            "_jscc_field_provenance": {"title": "LISTING_CARD"},
            "sources": [{"provider": "JobServe"}]})
    return rows
