"""Jobicy public feed adapter; business rules stay in the canonical engine."""

import json
import re
from html import unescape
from html.parser import HTMLParser
from urllib.request import Request
from web_transport import measured_urlopen as urlopen

import job_search as engine
from geography_reference import recognize_country, recognize_scope, region_members

ENDPOINT = "https://jobicy.com/api/v2/remote-jobs?count=200"
MAX_BYTES = 10 * 1024 * 1024


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


def plain_text(value):
    parser = PlainText()
    parser.feed(str(value or ""))
    return " ".join(parser.parts).strip()


def normalize(item):
    if not isinstance(item, dict) or not all(item.get(k) for k in ("id", "jobTitle", "companyName", "url")):
        raise ValueError("Malformed Jobicy listing: missing id/title/company/url")
    geo = str(item.get("jobGeo") or "").strip()
    # jobGeo is a dedicated applicant geography field, not arbitrary prose.
    code = recognize_country(geo)
    scope = recognize_scope(geo)
    countries = [engine.COUNTRY_NAMES.get(code, geo)] if code else []
    if code:
        scope = "Country"
    eligible = code == "RO" or scope == "Worldwide" or "RO" in region_members(scope)
    return {
        "romania_eligible": eligible,
        "id": "jobicy:" + str(item["id"]),
        "job_title": unescape(item["jobTitle"]),
        "company": unescape(item["companyName"]),
        "description": plain_text(item.get("jobDescription") or item.get("jobExcerpt")),
        "location": "Worldwide" if geo.lower() == "anywhere" else geo,
        "countries": countries,
        "country_codes": [code] if code else [],
        "remote_scope": scope,
        "remote_eligibility_evidence": {"field": "jobGeo", "value": geo} if geo else None,
        "remote": True,
        "work_arrangement": "remote",
        "employment_statuses": engine.list_values(item.get("jobType")),
        "date_posted": item.get("pubDate"),
        "source_url": item["url"],
        "sources": [{"provider": "Jobicy"}],
        "description_completeness": "full" if item.get("jobDescription") else "summary",
        "_jscc_field_provenance": {
            "title": "PUBLIC_API_FIELD",
            **({"description": "PUBLIC_API_FIELD"} if item.get("jobDescription") else {}),
            **({"location": "PUBLIC_API_FIELD"} if geo else {}),
            **({"date_posted": "PUBLIC_API_FIELD"} if item.get("pubDate") else {}),
        },
    }


from web_transport import measure_public_collection

@measure_public_collection
def collect(config):
    request = Request(ENDPOINT, headers={"Accept": "application/json", "User-Agent": "job-search-command-center/1.0"})
    with urlopen(request, timeout=30) as response:
        body = response.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise ValueError("Jobicy response exceeds size limit")
    payload = json.loads(body)
    if not isinstance(payload, dict) or not isinstance(payload.get("jobs"), list):
        raise ValueError("Jobicy response must contain a jobs array")
    records = [normalize(item) for item in payload["jobs"]]
    return [engine.CollectionResult("jobicy", "latest_200", True, records, len(records))]
