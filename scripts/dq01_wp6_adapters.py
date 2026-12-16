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


def staffit_detail(payload, url):
    """Offline candidate: public job path and unique H1 only. No account data."""
    from html.parser import HTMLParser
    from urllib.parse import urlsplit
    url = _link(url, "staffit.be")
    parsed = urlsplit(url)
    match = re.fullmatch(r"/jobs/([0-9]+)-[a-z0-9-]+/?", parsed.path)
    if not match or parsed.query or parsed.fragment:
        raise ValueError("Invalid Staff-IT job identity")
    if not isinstance(payload, str) or len(payload) > 2 * 1024 * 1024:
        raise ValueError("Invalid detail size/type")

    class TitleParser(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.in_title = False
            self.titles = []
        def handle_starttag(self, tag, attrs):
            if tag == "h1":
                if self.in_title:
                    raise ValueError("Nested title")
                self.titles.append([])
                self.in_title = True
        def handle_endtag(self, tag):
            if tag == "h1":
                self.in_title = False
        def handle_data(self, data):
            if self.in_title:
                self.titles[-1].append(data)

    parser = TitleParser()
    parser.feed(payload)
    parser.close()
    if parser.in_title or len(parser.titles) != 1:
        raise ValueError("Unverified detail title")
    title = " ".join(" ".join(parser.titles[0]).split())
    if not title or title.casefold() in {"login", "sign in", "access denied", "just a moment", "page not found"}:
        raise ValueError("Unverified job title")
    # Require title slug agreement to avoid accepting a generic error page.
    slug = re.sub(r"[^a-z0-9]+", "-", title.casefold()).strip("-")
    if slug != parsed.path.rstrip("/").split("-", 1)[1]:
        raise ValueError("Title and detail path mismatch")
    return {"id": "staff-it:" + match.group(1), "job_title": title,
            "source_url": url, "company": "Nespecificata",
            "description": "", "date_posted": None, "location": "",
            "country_codes": [], "remote_scope": "unknown", "work_mode": "unknown",
            "work_arrangement": "unknown", "remote": False, "hybrid": False,
            "_jscc_field_provenance": {"title": "JOB_DETAIL_HTML"},
            "sources": [{"provider": "Staff-IT"}]}


def right_people_group_links(payload):
    """Offline discovery from observed /open-assignments/<slug> links.
    Anchor text may contain card metadata; never treat it as verified job title.
    No network, no remote inference, no claim of completeness or empty vacancies.
    """
    from html.parser import HTMLParser
    from urllib.parse import urljoin
    if not isinstance(payload, str) or len(payload) > 2 * 1024 * 1024:
        raise ValueError("Invalid listing size/type")
    origin = "https://rightpeoplegroup.com/open-assignments"

    class Links(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.urls = {}
        def handle_starttag(self, tag, attrs):
            if tag != "a":
                return
            href = dict(attrs).get("href")
            if not isinstance(href, str) or not href:
                return
            try:
                url = _link(urljoin(origin, href), "rightpeoplegroup.com")
                p = urlsplit(url)
            except ValueError:
                return
            if p.query or p.fragment or not re.fullmatch(r"/open-assignments/[a-z0-9]+(?:-[a-z0-9]+)*/?", p.path):
                return
            canonical = "https://rightpeoplegroup.com" + p.path.rstrip("/")
            self.urls[canonical] = None

    parser = Links()
    parser.feed(payload)
    parser.close()
    if not parser.urls:
        raise ValueError("No verified assignment links; absence unproven")
    return {"detail_urls": list(parser.urls)[:30], "discovered": len(parser.urls),
            "detail_cap_reached": len(parser.urls) > 30, "coverage_verified": False}


# Bounded public listing adapters, deliberately separate from shared Retrieve.
# Each route is based on observed public URL structure, not an invented ATS API.
PUBLIC_CANDIDATES = {
    "Staff-IT": ("https://staffit.be/jobs", "staffit.be", r"/jobs/[0-9]+-[a-z0-9-]+/?"),
    "Mund Consulting": ("https://mund-consulting.de/projekte/", "mund-consulting.de", r"/projekt/[0-9]+/?"),
    "Insitoo Freelances": ("https://insitoo.com/en/mission-freelance/", "insitoo.com", r"/(?:en/)?mission-freelance/[a-z0-9]+(?:-[a-z0-9]+)*/?"),
    "Right People Group": ("https://rightpeoplegroup.com/open-assignments", "rightpeoplegroup.com",
                          r"/open-assignments/[a-z0-9]+(?:-[a-z0-9]+)*/?"),
}

def public_candidate_links(provider, payload):
    """Extract verified-path references only, never infer job data from card text."""
    from html.parser import HTMLParser
    from urllib.parse import urljoin
    if provider not in PUBLIC_CANDIDATES:
        raise ValueError("Unsupported candidate")
    listing, host, pattern = PUBLIC_CANDIDATES[provider]
    if not isinstance(payload, str) or len(payload) > 2 * 1024 * 1024:
        raise ValueError("Invalid listing size/type")
    links = {}
    class Parser(HTMLParser):
        def handle_starttag(self, tag, attrs):
            if tag != "a":
                return
            href = dict(attrs).get("href")
            if not isinstance(href, str) or not href:
                return
            try:
                url = _link(urljoin(listing, href), host)
                p = urlsplit(url)
            except ValueError:
                return
            if p.query or p.fragment or not re.fullmatch(pattern, p.path):
                return
            links["https://" + host + p.path.rstrip("/")] = None
    parser = Parser()
    parser.feed(payload)
    parser.close()
    if not links:
        raise ValueError("No verified listing links; vacancy absence unproven")
    return {"detail_urls": list(links)[:30], "discovered": len(links),
            "detail_cap_reached": len(links) > 30, "coverage_verified": False}

def public_candidate_detail(provider, payload, url):
    """Minimal title/link record. No date, employer, work mode or geography inferred."""
    from html.parser import HTMLParser
    if provider == "Staff-IT":
        return staffit_detail(payload, url)
    if provider == "Insitoo Freelances":
        return insitoo_detail(payload, url)
    if provider not in PUBLIC_CANDIDATES:
        raise ValueError("Unsupported candidate")
    _, host, pattern = PUBLIC_CANDIDATES[provider]
    url = _link(url, host)
    p = urlsplit(url)
    if p.query or p.fragment or not re.fullmatch(pattern, p.path):
        raise ValueError("Unexpected detail path")
    if not isinstance(payload, str) or len(payload) > 2 * 1024 * 1024:
        raise ValueError("Invalid detail size/type")
    class Title(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.titles = []
            self.inside = False
        def handle_starttag(self, tag, attrs):
            if tag == "h1":
                if self.inside:
                    raise ValueError("Nested title")
                self.titles.append([])
                self.inside = True
        def handle_endtag(self, tag):
            if tag == "h1":
                self.inside = False
        def handle_data(self, data):
            if self.inside:
                self.titles[-1].append(data)
    parser = Title()
    parser.feed(payload)
    parser.close()
    if parser.inside or len(parser.titles) != 1:
        raise ValueError("Unverified detail title")
    title = " ".join(" ".join(parser.titles[0]).split())
    if not title or re.search(r"^(?:login|sign in|access denied|just a moment|page not found|404|captcha|anmelden|zugriff verweigert)\b", title, re.I):
        raise ValueError("Unverified detail title")
    if provider == "Right People Group":
        slug = re.sub(r"[^a-z0-9]+", "-", title.casefold()).strip("-")
        if slug != p.path.rstrip("/").rsplit("/", 1)[-1]:
            raise ValueError("Detail title/path mismatch")
    identity = re.sub(r"[^a-z0-9]+", "-", provider.casefold()).strip("-")
    return {"id": identity + ":" + p.path.rstrip("/").rsplit("/", 1)[-1],
            "job_title": title, "source_url": url, "company": "Nespecificata",
            "description": "", "date_posted": None, "location": "",
            "country_codes": [], "remote_scope": "unknown", "work_mode": "unknown",
            "work_arrangement": "unknown", "remote": False, "hybrid": False,
            "_jscc_field_provenance": {"title": "JOB_DETAIL_HTML"},
            "sources": [{"provider": provider}]}

def collect_public_candidate(provider, *, owner_scope, permission_review, client_factory=None):
    """Candidate collector, not registered in runtime; returns ephemeral records only.
    Requires explicit per-provider review, exact owner-only scope and a bounded
    robots-aware transport. Never writes to shared corpus or retries denied requests.
    """
    import time
    from web_transport import PublicClient, FetchError
    if provider not in PUBLIC_CANDIDATES:
        raise ValueError("Unsupported candidate")
    if owner_scope != "PRIVATE_OWNER_ONLY":
        raise PermissionError("Owner-scoped collection required")
    if not isinstance(permission_review, dict) or permission_review.get("provider") != provider or permission_review.get("status") != "APPROVED" or not str(permission_review.get("evidence") or "").strip():
        raise PermissionError("Provider permission review required")
    listing, host, _ = PUBLIC_CANDIDATES[provider]
    deadline = time.monotonic() + 20
    # Guard redirect targets before fetching page content via PublicClient.policy.
    class SameOriginClient(PublicClient):
        def policy(self, url):
            if urlsplit(url).hostname not in {host, "www." + host} or urlsplit(url).scheme != "https":
                raise FetchError("Cross-origin page redirect", "blocked")
            return super().policy(url)
    client = (client_factory or SameOriginClient)(deadline)
    final, html = client.get(listing)
    if urlsplit(final).hostname not in {host, "www." + host}:
        raise ValueError("Unexpected listing origin")
    discovery = public_candidate_links(provider, html)
    records, reasons = [], {}
    attempted = 0
    for url in discovery["detail_urls"]:
        if attempted >= 4 or time.monotonic() >= deadline:
            break
        attempted += 1
        try:
            final, html = client.get(url)
            if final.rstrip("/") != url.rstrip("/"):
                raise ValueError("Detail redirect identity mismatch")
            records.append(public_candidate_detail(provider, html, url))
        except FetchError as exc:
            code = "ACCESS_OR_RATE_LIMIT" if exc.kind == "blocked" or exc.status_code in {401,403,429} else "DETAIL_FETCH_ERROR"
            reasons[code] = reasons.get(code, 0) + 1
            if code == "ACCESS_OR_RATE_LIMIT":
                break
        except (ValueError, TypeError):
            reasons["DETAIL_PARSE_UNVERIFIED"] = reasons.get("DETAIL_PARSE_UNVERIFIED", 0) + 1
    return {"records": records, "discovered": discovery["discovered"],
            "details_attempted": attempted, "failure_counts": reasons,
            "coverage_verified": False, "storage": "EPHEMERAL_OWNER_ONLY"}


def insitoo_detail(payload, url):
    """The provider uses page H1s plus a mission H3 and an explicit filled marker.
    An old real detail page informed this schema; fixtures are synthetic.
    """
    from html.parser import HTMLParser
    url = _link(url, "insitoo.com")
    parsed = urlsplit(url)
    if parsed.query or parsed.fragment or not re.fullmatch(PUBLIC_CANDIDATES["Insitoo Freelances"][2], parsed.path):
        raise ValueError("Invalid mission URL")
    if not isinstance(payload, str) or len(payload) > 2 * 1024 * 1024:
        raise ValueError("Invalid detail size/type")
    class Mission(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.heading = None
            self.titles = []
            self.text = []
            self.ignore = 0
        def handle_starttag(self, tag, attrs):
            if tag in {"script", "style", "template"}:
                self.ignore += 1
            if not self.ignore and tag == "h3":
                self.heading = []
        def handle_endtag(self, tag):
            if tag in {"script", "style", "template"}:
                self.ignore = max(0, self.ignore - 1)
            if tag == "h3" and self.heading is not None:
                self.titles.append(" ".join(" ".join(self.heading).split()))
                self.heading = None
        def handle_data(self, data):
            if self.ignore:
                return
            self.text.append(data)
            if self.heading is not None:
                self.heading.append(data)
    p = Mission()
    p.feed(payload)
    p.close()
    visible = " ".join(" ".join(p.text).split())
    if re.search(r"poste\s+pourvu|mission\s+pourvue|position\s+filled|assignment\s+filled|mission\s+fermée|offre\s+expirée", visible, re.I):
        raise ValueError("Mission explicitly closed")
    if not re.search(r"\b(?:référence|reference)\s*:\s*[\w-]+", visible, re.I):
        raise ValueError("Missing mission reference")
    slug = parsed.path.rstrip("/").rsplit("/", 1)[-1]
    matches = [title for title in p.titles if re.sub(r"[^a-z0-9]+", "-", title.casefold()).strip("-") == slug]
    if len(matches) != 1:
        raise ValueError("Unverified mission title")
    return {"id": "insitoo:" + slug, "job_title": matches[0],
            "source_url": url, "company": "Nespecificata",
            "description": "", "date_posted": None, "location": "",
            "country_codes": [], "remote_scope": "unknown", "work_mode": "unknown",
            "work_arrangement": "unknown", "remote": False, "hybrid": False,
            "_jscc_field_provenance": {"title": "JOB_DETAIL_HTML"},
            "sources": [{"provider": "Insitoo Freelances"}]}


def verama_rendered_links(payload):
    """Only parse supplied rendered HTML, never bypass JS or access controls."""
    from html.parser import HTMLParser
    from urllib.parse import urljoin
    if not isinstance(payload, str) or len(payload) > 2 * 1024 * 1024:
        raise ValueError("Invalid rendered listing size/type")
    links = {}
    class Links(HTMLParser):
        def handle_starttag(self, tag, attrs):
            if tag != "a":
                return
            href = dict(attrs).get("href")
            if not isinstance(href, str) or not href:
                return
            try:
                url = _link(urljoin("https://app.verama.com/en/job-requests", href), "app.verama.com")
                p = urlsplit(url)
            except ValueError:
                return
            if p.query or p.fragment or not re.fullmatch(r"/(?:en/)?job-requests/[0-9]+/?", p.path):
                return
            links["https://app.verama.com/job-requests/" + p.path.rstrip("/").rsplit("/", 1)[-1]] = None
    p = Links()
    p.feed(payload)
    p.close()
    if not links:
        raise ValueError("No verified rendered links; listing coverage unknown")
    return {"detail_urls": list(links)[:30], "discovered": len(links),
            "detail_cap_reached": len(links) > 30, "coverage_verified": False}


# Reference-only adapters: detail HTML has not been verified. Never dispatch
# through public_candidate_detail or collect_public_candidate.
REFERENCE_ONLY_ROUTES = {
    "TITANS": ("https://join.titans.eu/en/project-manager-jobs", "join.titans.eu", r"/en/[a-z0-9]+(?:-[a-z0-9]+)*-[0-9]{6}[A-Z]{2,5}/?"),
    "Westhouse": ("https://www.westhouse-group.com/en/find-projects-jobs/", "westhouse-group.com", r"/(?:en/)?joblisting/[a-z0-9]+(?:-[a-z0-9]+)*/?"),
    "Freelance Informatique": ("https://www.freelance-informatique.fr/offres-freelance", "freelance-informatique.fr", r"/mission-[a-z0-9]+(?:-[a-z0-9]+)*-[0-9]{6}[A-Z][0-9]{3}/?"),
    "ProUnity": ("https://www.pro-unity.com/freelance-missions/", "pro-unity.com", r"/(?:(?:en|nl|fr)/)?job/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/?"),
    "BrainBridge": ("https://www.brainbridge-itstaffing.be/jobs/", "brainbridge-itstaffing.be", r"/job/[0-9]+-[a-z0-9]+(?:-[a-z0-9]+)*/?"),
    "SOLCOM": ("https://www.solcom.de/fuer-freelancer/projektliste", "solcom.de", r"/de/projektportal/projektangebote/[a-z0-9]+(?:-[a-z0-9]+)*-[0-9]+/?"),
    "ITDS": ("https://itds.pl/it-jobs/", "itds.pl", r"/it-jobs/[a-z0-9]+(?:-[a-z0-9]+)*/?"),
    "Bulldogjob": ("https://bulldogjob.com/companies/jobs", "bulldogjob.com",
                  r"/companies/jobs/[0-9]+-[a-z0-9]+(?:-[a-z0-9]+)*/?"),
}

def reference_only_links(provider, payload):
    """Bounded, offline link discovery; no assertion of freshness or eligibility."""
    from html.parser import HTMLParser
    from urllib.parse import urljoin
    if provider not in REFERENCE_ONLY_ROUTES:
        raise ValueError("Unsupported reference provider")
    if not isinstance(payload, str) or len(payload) > 2 * 1024 * 1024:
        raise ValueError("Invalid listing size/type")
    listing, host, pattern = REFERENCE_ONLY_ROUTES[provider]
    links = {}
    class Links(HTMLParser):
        def handle_starttag(self, tag, attrs):
            if tag != "a":
                return
            href = dict(attrs).get("href")
            if not isinstance(href, str) or not href:
                return
            try:
                url = _link(urljoin(listing, href), host)
                parsed = urlsplit(url)
            except ValueError:
                return
            if parsed.query or parsed.fragment or not re.fullmatch(pattern, parsed.path):
                return
            path = parsed.path.rstrip("/")
            links["https://" + host + path] = None
    parser = Links()
    parser.feed(payload)
    parser.close()
    if not links:
        raise ValueError("No verified reference paths; vacancy absence unproven")
    return {"detail_urls": list(links)[:30], "discovered": len(links),
            "detail_cap_reached": len(links) > 30, "coverage_verified": False}


def titans_open_reference_links(payload):
    """Only supplied listing anchors; exclude provider's explicit occupied labels.
    Other links remain references, not verified open jobs.
    """
    from html.parser import HTMLParser
    from urllib.parse import urljoin
    if not isinstance(payload, str) or len(payload) > 2 * 1024 * 1024:
        raise ValueError("Invalid listing size/type")
    listing, host, pattern = REFERENCE_ONLY_ROUTES["TITANS"]
    links = {}
    class Cards(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.href = None
            self.text = []
        def handle_starttag(self, tag, attrs):
            if tag == "a":
                self.href = dict(attrs).get("href")
                self.text = []
        def handle_data(self, data):
            if self.href:
                self.text.append(data)
        def handle_endtag(self, tag):
            if tag != "a" or not self.href:
                return
            href, label = self.href, " ".join(" ".join(self.text).split())
            self.href = None
            try:
                url = _link(urljoin(listing, href), host)
                p = urlsplit(url)
            except ValueError:
                return
            if p.query or p.fragment or not re.fullmatch(pattern, p.path):
                return
            if re.search(r"position filled|successfully occupied", label, re.I):
                return
            links["https://" + host + p.path.rstrip("/")] = None
    parser = Cards()
    parser.feed(payload)
    parser.close()
    if not links:
        raise ValueError("No unclosed reference paths; vacancy absence unproven")
    return {"detail_urls": list(links)[:30], "discovered": len(links),
            "detail_cap_reached": len(links) > 30, "coverage_verified": False}


# Public reference contracts derived from official indexed examples. These do
# not authorize requests, and do not produce verified vacancies. Canonical
# identity and route are provider-specific; never dispatch to shared Retrieve.
WP6_REFERENCE_BATCH = {
    # Indexed official detail paths, including encoded punctuation in slugs.
    "Beelance": ("https://beelance.io/search", "beelance.io", r"/missions/((?:[a-z0-9-]|%2[cC]|%26|%3[aA]){1,240})/?"),
    "Freelancermap": ("https://www.freelancermap.com/projects/remote", "www.freelancermap.com", r"/project/([a-z0-9]+(?:-[a-z0-9]+)*)/?"),
    "Work Across": ("https://workacross.co/projects", "workacross.co", r"/projects/([a-z0-9]+(?:-[a-z0-9]+)*-[0-9a-f]{10})/?"),
    "Etengo": ("https://www.etengo.de/it-projektsuche/", "www.etengo.de", r"/(?:it-projektsuche|en/it-project-search)/([0-9]+)/?"),
    "KeyMan": ("https://www.keyman.se/en/current-assignments/", "www.keyman.se", r"/(?:en|sv)/data-it/[a-z0-9-]+-([0-9]+)/?"),
    "Witted": ("https://witted.com/projects", "witted.com", r"/projects/[a-z0-9-]+-([0-9a-f]{8})/?"),
    "Inhire": ("https://inhire.io/job-offers", "inhire.io", r"/praca/[a-z0-9-]+-job-arbeit-([0-9]+)/?"),
    "Nemensis": ("https://jobs.nemensis.de/en", "jobs.nemensis.de", r"/en/job/([0-9]+)/[a-z0-9-]+/?"),
    "LittleBig Connection": ("https://www.littlebigconnection.com/en/rfp", "www.littlebigconnection.com", r"/v2/project-brief/[a-z0-9-]+/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/?"),
    "Wisefreelance": ("https://wisefreelance.com/", "wisefreelance.com", r"/missions/[a-z0-9-]+-([0-9]+)/?"),
    "FreelanceRepublik": ("https://www.freelancerepublik.com/freelance", "www.freelancerepublik.com", r"/missions/[a-z0-9-]+-([0-9a-f]{8})/?"),
    "emagine": ("https://portal.emagine.org/jobs", "portal.emagine.org", r"/jobs/([0-9]+)/[a-z0-9-]+/?"),
    "Silkhom": ("https://www.silkhom.com/nos-offres-demploi/", "www.silkhom.com", r"/annonce/([a-z0-9-]+)/?"),
    "CoolPeople": ("https://www.cooljobs.eu/en/", "www.cooljobs.eu", r"/en/[a-z0-9-]+/([0-9]+)/?"),
    "TechnoJobs": ("https://technojobs.co.uk/contract-it-jobs", "technojobs.co.uk", r"/jobs/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/?"),
    "Contractor UK": ("https://www.contractoruk.com/contract_jobs", "www.contractoruk.com", r"/job/([0-9]+)-[a-z0-9_-]+/?"),
    "The Protocol": ("https://theprotocol.it/praca", "theprotocol.it", r"/(?:szczegoly/)?praca/[a-z0-9-]+(?:%2[cC]|,)oferta(?:%2[cC]|,)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/?"),
    "Freeling": ("https://www.freeling.fr/missions-marche", "www.freeling.fr", r"/missions-marche/([a-z0-9]{20,40})/?"),
    "Freelance.nl": ("https://www.freelance.nl/opdrachten", "www.freelance.nl", r"/opdracht/([0-9]+)-[a-z0-9-]+/?"),
    "Hays Germany": ("https://www.hays.de/jobsuche/stellenangebote-jobs", "www.hays.de", None),
    "Interlance": ("https://www.interlance.de/pages/jobs.php", "www.interlance.de", None),
    "Striive": ("https://striive.com/nl/opdrachten", "striive.com", None),
}

def wp6_reference_batch_links(provider, payload):
    """Deduplicate by observed identity, preserve only supported detail queries."""
    from html.parser import HTMLParser
    from urllib.parse import urljoin, parse_qsl, urlencode
    if provider not in WP6_REFERENCE_BATCH:
        raise ValueError("Unsupported reference provider")
    if not isinstance(payload, str) or len(payload) > 2 * 1024 * 1024:
        raise ValueError("Invalid listing size/type")
    listing, host, pattern = WP6_REFERENCE_BATCH[provider]
    links = {}
    class Links(HTMLParser):
        def handle_starttag(self, tag, attrs):
            if tag != "a":
                return
            href = dict(attrs).get("href")
            if not isinstance(href, str) or not href:
                return
            try:
                p = urlsplit(urljoin(listing, href))
                if p.scheme != "https" or p.hostname != host or p.username or p.password or p.port or p.fragment:
                    return
                pairs = parse_qsl(p.query, keep_blank_values=True, max_num_fields=4)
                query = dict(pairs)
                if len(query) != len(pairs):
                    return
            except ValueError:
                return
            path = p.path
            suffix = ""
            if pattern:
                match = re.fullmatch(pattern, path)
                if not match or query:
                    return
                identity = match.group(1)
            elif provider == "Hays Germany":
                if path not in {"/jobsuche/stellenangebote-jobs-detail","/en/jobsuche/stellenangebote-jobs-detail"} or set(query) != {"description","prospectNr"}:
                    return
                identity = query["prospectNr"]
                if not re.fullmatch(r"[0-9]+/[0-9]+",identity) or not re.fullmatch(r"[a-z0-9-]+",query["description"]):
                    return
                suffix = "?" + urlencode({"description":query["description"],"prospectNr":identity})
            elif provider == "Interlance":
                if path != "/pages/jobs.php" or set(query) not in ({"bn"},{"bn","bx"}) or query.get("bx","") != "" or not re.fullmatch(r"[0-9]+",query.get("bn","")):
                    return
                identity = query["bn"]
                suffix = "?" + urlencode({"bn":identity,"bx":""})
            else:
                if path.rstrip("/") not in {"/nl/opdrachten","/en/assignments"} or set(query) != {"id"}:
                    return
                identity=query["id"]
                if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",identity):
                    return
                suffix = "?" + urlencode({"id":identity})
            links.setdefault(identity, "https://" + host + path + suffix)
    parser = Links()
    parser.feed(payload)
    parser.close()
    if not links:
        raise ValueError("No verified reference paths; vacancy absence unproven")
    return {"detail_urls": list(links.values())[:30], "discovered": len(links),
            "detail_cap_reached": len(links) > 30, "coverage_verified": False}


def project_pool_listing_references(rendered_text):
    """IDs in a public inline listing; no direct detail URL or freshness claim."""
    if not isinstance(rendered_text, str) or len(rendered_text) > 2 * 1024 * 1024:
        raise ValueError("Invalid rendered listing size/type")
    ids = list(dict.fromkeys(re.findall(r"\bProjekt\s+Nr\.\s*:\s*([0-9]{3,12})\b", rendered_text, re.I)))
    if not ids:
        raise ValueError("No verified project IDs; vacancy absence unproven")
    return {"references": [{"provider_posting_id": p, "source_page": "https://projekt-pool.de/projekte/"} for p in ids[:30]],
            "discovered": len(ids), "detail_cap_reached": len(ids)>30, "coverage_verified": False}


def megapart_rendered_reference_probe(rendered_text):
    """Recognize unresolved templates; extract IDs only from actual rendered text.
    No publication date or vacancy claims; no invented detail endpoint.
    """
    if not isinstance(rendered_text, str) or len(rendered_text) > 2 * 1024 * 1024:
        raise ValueError("Invalid rendered listing size/type")
    if "{{" in rendered_text or "}}" in rendered_text:
        raise ValueError("Unresolved MegaPart listing template")
    ids = list(dict.fromkeys(re.findall(r"(?m)^\s*Stelle:\s*([0-9]+(?:-[0-9]+)*)\s*$", rendered_text)))
    if not ids:
        raise ValueError("No verified rendered IDs; vacancy absence unproven")
    return {"references": [{"provider_posting_id": p, "source_page": "https://www.megapart.de/jobs"} for p in ids[:30]],
            "discovered":len(ids), "detail_cap_reached":len(ids)>30, "coverage_verified":False}


def explicit_utc_publication(value):
    """Normalize an explicit timestamp; date-only, naive and malformed stay unknown."""
    from datetime import datetime, timezone
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})", value):
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return dt.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    except (ValueError, OverflowError):
        return None


def collect_jobgether_private_candidate(keyword, location, *, owner_scope, permission_review, client_factory=None):
    """Documented public search API only. Candidate, not a registered dispatcher.
    Bounded request budget, no retries, no browser fallback, private metadata only.
    Location filter is a search constraint, not applicant eligibility evidence.
    """
    import json
    import time
    from urllib.parse import parse_qsl
    from web_transport import PublicClient, FetchError
    if owner_scope != "PRIVATE_OWNER_ONLY":
        raise PermissionError("Owner-scoped collection required")
    if not isinstance(permission_review, dict) or permission_review.get("provider") != "Jobgether" or permission_review.get("method") != "PUBLIC_API" or permission_review.get("status") != "APPROVED" or not str(permission_review.get("evidence") or "").strip():
        raise PermissionError("Exact public API review required")
    if location not in {"romania","europe","anywhere"}:
        raise ValueError("Explicit supported location required")
    class ApiClient(PublicClient):
        def policy(self, url):
            p = urlsplit(url)
            if p.scheme != "https" or p.hostname != "jobgether.com" or p.port or p.username or p.password or p.path != "/api/v1/jobs":
                raise FetchError("Unexpected Jobgether API redirect", "blocked")
            return super().policy(url)
    deadline=time.monotonic()+20
    client=(client_factory or ApiClient)(deadline)
    records,seen=[],set()
    pages=0
    more=False
    for page in (1,2):
        url=jobgether_query(keyword,page)+"&"+urlencode({"locations":location,"contractType":"freelance"})
        final,body=client.get(url)
        if urlsplit(final)._replace(query="") != urlsplit(url)._replace(query="") or sorted(parse_qsl(urlsplit(final).query)) != sorted(parse_qsl(urlsplit(url).query)):
            raise ValueError("Unexpected API response route")
        if not isinstance(body,str) or len(body)>2*1024*1024:
            raise ValueError("Invalid API response size/type")
        result=jobgether_page(json.loads(body),page)
        pages+=1
        for row in result["records"]:
            if row["id"] in seen:
                continue
            seen.add(row["id"])
            # No verified open status or cross-border eligibility from API search alone.
            publication = explicit_utc_publication(row["date_posted"])
            records.append({"provider_posting_id":row["id"].removeprefix("jobgether:"),"title":row["job_title"],
                "source_url":row["source_url"],"publication_at":publication,
                "posting_status":"UNKNOWN","eligibility_state":"UNKNOWN",
                "evidence":{"publication":"Jobgether API postedAt"} if publication else {}})
        more=result["has_more"]
        if not more or len(records)>=30 or time.monotonic()>=deadline:
            break
    return {"source_id":12,"storage":"PRIVATE_OWNER_ONLY","records":records[:30],
            "pages":pages,"coverage_verified":False,"truncated":more or len(records)>30}


def euro_remote_talent_query():
    """One documented query; no request here. Runtime must enforce a durable
    per-provider hourly limit across all queries/RSS and show attribution.
    Country search includes unknown-location roles: never infer eligibility.
    """
    return "https://euroremotetalent.com/remote-jobs-api.json?" + urlencode({
        "category":"operations-and-project-management","country":"ro","limit":30})


def euro_remote_talent_page(payload):
    """Documented JSON contract; fixture-only, not a live response receipt."""
    from datetime import datetime
    if not isinstance(payload,dict) or payload.get("source")!="Euro Remote Talent":
        raise ValueError("Unexpected provider")
    jobs=payload.get("jobs")
    if not isinstance(jobs,list) or len(jobs)>30 or type(payload.get("count")) is not int or payload["count"]!=len(jobs):
        raise ValueError("Unexpected feed count")
    rows={}
    for item in jobs:
        if not isinstance(item,dict) or item.get("source")!="Euro Remote Talent":
            raise ValueError("Unexpected posting source")
        identity,title=item.get("id"),item.get("title")
        if not isinstance(identity,str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,512}",identity) or not isinstance(title,str) or not title.strip() or len(title)>300 or re.search(r"[\x00-\x1f\x7f]",title):
            raise ValueError("Missing or invalid identity/title")
        url=_link(item.get("url"),"euroremotetalent.com")
        p=urlsplit(url)
        if p.query or p.fragment or not re.fullmatch(r"/remote-jobs/[a-z0-9-]+/?",p.path):
            raise ValueError("Unexpected provider detail URL")
        date=item.get("posted_at")
        if isinstance(date,str) and len(date)<=40:
            try:
                dt=datetime.fromisoformat(date.replace("Z","+00:00"))
                date=date if dt.tzinfo is not None else None
            except ValueError:
                date=None
        else:
            date=None
        row={"provider_posting_id":identity,"title":title.strip(),"source_url":url,
             "publication_at":date,"posting_status":"UNKNOWN","eligibility_state":"UNKNOWN",
             "evidence":{"publication":"Euro Remote Talent posted_at"} if date else {}}
        if identity in rows and rows[identity]!=row:
            raise ValueError("Conflicting provider identity")
        rows[identity]=row
    return {"source_id":5,"storage":"PRIVATE_OWNER_ONLY","records":list(rows.values()),
            "coverage_verified":False,"attribution":"Jobs by Euro Remote Talent",
            "minimum_fetch_interval_seconds":3600}


def brainville_export_fixture(payload):
    """Documented Assignment Export example only; not a licensed transport.
    No publication/open/eligibility inference from created, remote or end dates.
    Reject mismatched URL identities and discard accountEmail and all rich text.
    """
    if not isinstance(payload, dict) or not isinstance(payload.get("results"), list) or len(payload["results"]) > 30:
        raise ValueError("Invalid bounded export fixture")
    rows = {}
    for item in payload["results"]:
        if not isinstance(item, dict):
            raise ValueError("Invalid assignment")
        identity, title = item.get("id"), item.get("title")
        if type(identity) is not int or not 1 <= identity <= 9223372036854775807:
            raise ValueError("Invalid assignment identity")
        if not isinstance(title, str) or not title.strip() or len(title) > 300 or re.search(r"[\x00-\x1f\x7f]", title):
            raise ValueError("Invalid assignment title")
        url = _link(item.get("url"), "brainville.com")
        p = urlsplit(url)
        if p.query or p.fragment or p.path != "/Market/RequisitionSearchResult/Details/" + str(identity):
            raise ValueError("Assignment URL identity mismatch")
        row = {"provider_posting_id":str(identity), "title":title.strip(), "source_url":url,
               "publication_at":None, "posting_status":"UNKNOWN", "eligibility_state":"UNKNOWN", "evidence":{}}
        if identity in rows and rows[identity] != row:
            raise ValueError("Conflicting assignment identity")
        rows[identity] = row
    return {"source_id":50, "storage":"OFFLINE_FIXTURE_ONLY", "records":list(rows.values()), "coverage_verified":False}


# Source-specific entitlement gate for a future reviewed alert decoder.
# This is a normalized fixture boundary, NOT an email parser or inbox client.
PRIVATE_ALERT_ROUTES = {
    4: "WorkRemotely.eu", 10: "Riverflex", 26: "Free-Work",
    28: "Mindquest", 46: "Funle", 48: "Editx", 70: "YunoJuno",
}

def private_alert_fixture(source_id, payload, *, environment, owner_scope, permission_review):
    """Pure offline normalized-alert contract. No network, message access or writes.
    A future server-owned decoder must first authenticate the message, verify
    entitlement and provider permission, and establish each direct link's origin.
    Never use message receipt time as publication date or alert presence as OPEN.
    """
    import hashlib
    if environment != "dev" or owner_scope != "PRIVATE_OWNER_ONLY":
        raise PermissionError("DEV private scope required")
    if type(source_id) is not int or source_id not in PRIVATE_ALERT_ROUTES:
        raise ValueError("Unknown alert source")
    if (not isinstance(permission_review, dict)
            or permission_review.get("source_id") != source_id
            or permission_review.get("provider") != PRIVATE_ALERT_ROUTES[source_id]
            or permission_review.get("method") != "OWNER_ALERT_FIXTURE"
            or permission_review.get("status") != "SYNTHETIC_ONLY"
            or not isinstance(permission_review.get("evidence"), str)
            or not permission_review["evidence"].strip()):
        raise PermissionError("Exact offline review required")
    hosts = permission_review.get("detail_hosts")
    if (not isinstance(hosts, list) or not 1 <= len(hosts) <= 30
            or any(not isinstance(host, str) or not re.fullmatch(r"[a-z0-9]+(?:[.-][a-z0-9]+)+", host)
                   for host in hosts)):
        raise ValueError("Explicit reviewed detail hosts required")
    if not isinstance(payload, dict) or set(payload) != {"source_id", "records"} or payload["source_id"] != source_id:
        raise ValueError("Invalid fixture envelope")
    records = payload["records"]
    if not isinstance(records, list) or len(records) > 30:
        raise ValueError("Invalid fixture batch size")
    rows = {}
    for item in records:
        if not isinstance(item, dict) or set(item) - {"title", "source_url", "provider_posting_id", "alert_received_at"}:
            raise ValueError("Unexpected alert fixture fields")
        title, url = item.get("title"), item.get("source_url")
        if not isinstance(title, str) or not title.strip() or len(title) > 300 or re.search(r"[\x00-\x1f\x7f]", title):
            raise ValueError("Invalid title")
        if not isinstance(url, str) or len(url) > 2048 or re.search(r"[\s\x00-\x1f\x7f]", url):
            raise ValueError("Invalid URL")
        p = urlsplit(url)
        if (p.scheme != "https" or p.hostname not in hosts or p.username or p.password or p.port
                or p.query or p.fragment or not p.path.strip("/")
                or re.search(r"(?:^|/)(?:unsubscribe|login|register|account|redirect|track|tracking|click)(?:/|$)", p.path, re.I)
                or re.search(r"%(?:2f|5c|00|0a|0d)", p.path, re.I)):
            raise ValueError("Unreviewed or non-detail link")
        identity = item.get("provider_posting_id")
        if identity is None:
            identity = "url:" + hashlib.sha256(url.encode("utf-8")).hexdigest()
        if not isinstance(identity, str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,512}", identity):
            raise ValueError("Invalid posting identity")
        row = {"provider_posting_id":identity,"title":title.strip(),"source_url":url,
               "publication_at":None,"posting_status":"UNKNOWN","eligibility_state":"UNKNOWN","evidence":{}}
        if identity in rows and rows[identity] != row:
            raise ValueError("Conflicting alert identity")
        rows[identity] = row
    return {"source_id":source_id,"storage":"OFFLINE_FIXTURE_ONLY",
            "records":list(rows.values()),"coverage_verified":False}
