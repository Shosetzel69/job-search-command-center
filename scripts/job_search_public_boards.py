"""Dedicated public-board adapters for stable no-auth JSON/RSS sources.

This module deliberately keeps provider-specific transport/normalization outside the
canonical filtering/FIT engine. It never bypasses login, CAPTCHA, robots or paywalls.
"""

import hashlib
from concurrent.futures import ThreadPoolExecutor
import json
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from html.entities import html5
from html.parser import HTMLParser
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit
from urllib.request import Request
from urllib.error import HTTPError
from web_transport import measured_urlopen as urlopen, measured_pool_map

import job_search as engine
from retrieve_provider_queries import scope_search_terms, remote_eligibility_country
import web_browser as browser
from web_transport import PublicClient, FetchError

USER_AGENT = "job-search-command-center/1.0"
MAX_BYTES = 12 * 1024 * 1024

BROWSER_REQUIRED_SOURCES = {"EPAM", "Mantu", "Serco Europe", "Prohuman", "Montreal Associates", "HARMAN", "Vector Synergy", "Welcome to the Jungle", "Arc.dev", "Hubstaff Talent", "Torre", "Hirexa Solutions", "Float", "W Talent", "Lawrence Harvey", "PowerToFly", "eFinancialCareers", "Remote.co", "FlexJobs", "Worldpay / Global Payments"}

PUBLIC_BOARD_SOURCES = {
    "EURES": {"kind": "eures", "url": "https://europa.eu/eures/api/jv-searchengine/public/jv-search/search"},
    "Remote OK": {"kind": "remoteok", "url": "https://remoteok.com/api"},
    "Himalayas": {"kind": "himalayas", "url": "https://himalayas.app/jobs/api?limit=20"},
    "Working Nomads": {"kind": "workingnomads", "url": "https://www.workingnomads.com/api/exposed_jobs/"},
    "Jobgether": {"kind": "jobgether", "url": "https://jobgether.com/api/v1/jobs?limit=25&sort=date"},
    "Landing.Jobs": {"kind": "landingjobs", "url": "https://landing.jobs/api/v1/jobs?limit=50&offset=0"},
    "We Work Remotely": {"kind": "rss", "url": "https://weworkremotely.com/remote-jobs.rss"},
    "NoDesk": {"kind": "rss", "url": "https://nodesk.co/remote-jobs/index.xml"},
    "EU Remote Jobs": {"kind": "eu_remote", "url": "https://euremotejobs.com/", "feed_url": "https://euremotejobs.com/feed/"},
    "Remote in Europe": {"kind": "rss", "url": "https://remoteineurope.com/feed/"},
    "EU Careers / EPSO": {"kind": "eu_careers", "url": "https://eu-careers.europa.eu/en/temporary-agents-other-institutions-vacancies"},
    "Remote.co": {"kind": "rendered_heading_list", "url": "https://remote.co/remote-jobs/project-manager", "default_remote": True},
    "Remotive": {"kind": "remotive", "url": "https://remotive.com/api/remote-jobs"},
    "Atos": {"kind": "atos", "url": "https://jobs.atos.net/go/Jobs-in-Romania/3686501/"},
    "UpcoMinds": {"kind": "jobs4it", "url": "https://jobs4it.gr/"},
    "Worldline": {"kind": "worldline", "url": "https://jobs.worldline.com/viewalljobs/"},
    "Altia": {"kind": "bizneo", "url": "https://opportunities.altia.es/jobs"},
    "NATO Careers": {"kind": "nato_taleo", "url": "https://nato.taleo.net/careersection/2/jobsearch.ftl?lang=en", "portal": "101430233", "section": "2"},
    "EuroBrussels": {"kind": "eurobrussels", "url": "https://www.eurobrussels.com/job_search"},
    "Societe Generale": {"kind": "socgen", "url": "https://careers.societegenerale.com/en/Technical/all-job-offers"},
    "SoftServe": {"kind": "softserve", "url": "https://career.softserveinc.com/en-us/vacancies/country-romania"},
    "EPAM": {"kind": "epam", "url": "https://careers.epam.com/en/jobs/romania"},
    "Orange Romania": {"kind": "softgarden_feed", "url": "https://cariere.orange.ro/jobs.feed.json"},
    "Mantu": {"kind": "rendered_links", "url": "https://careers.mantu.com/jobs", "job_path": r"^(?:https://careers\.mantu\.com)?/brands/[a-z0-9-]+/jobs/(?:[a-z0-9-]+-)?\d+/?$"},
    "Serco Europe": {"kind": "rendered_links", "url": "https://careers.serco.com/eu/en/search-results", "job_path": r"/eu/en/job/\d+/[^/?#]+"},
    "Next Ventures": {"kind": "nextventures", "url": "https://next-ventures.com/jobs/"},
    "Hays Romania": {"kind": "linked_jobs", "url": "https://www.hays.ro/en/job-search", "job_path": r"/en/job-detail/[^?#]+"},
    "Square One Resources": {"kind": "squareone", "url": "https://www.squareoneresources.com/jobs"},
    "Proactive.IT": {"kind": "wordpress_archive", "url": "https://www.proactive.it/job-category/project-management-business-analysis/"},
    "PowerToFly": {"kind": "rendered_links", "url": "https://powertofly.com/jobs/?primary_skills=Project%20Management", "job_path": r"/jobs/detail/\d+"},
    "Wellfound": {"kind": "linked_jobs", "url": "https://wellfound.com/role/project-manager", "job_path": r"/jobs/\d+-[^?#]+"},
    "SkipTheDrive": {"kind": "linked_jobs", "url": "https://www.skipthedrive.com/job-category/remote-project-manager-jobs/", "job_path": r"/job/[^?#]+-\d+/"},
    "Prohuman": {"kind": "prohuman", "url": "https://www.prohuman.ro/locuri-de-munca"},
    "Source Group International": {"kind": "linked_jobs", "url": "https://www.sourcegroupinternational.com/candidate/", "job_path": r"/jobs/[^?#]+/"},
    "GitHub": {"kind": "linked_jobs", "url": "https://www.github.careers/careers-home/jobs", "job_path": r"/careers-home/jobs/\d+"},
    "Brains Consulting": {"kind": "brains", "url": "https://www.brainsconsulting.ro/category/locuri-de-munca/"},
    "Montreal Associates": {"kind": "montreal_associates", "url": "https://www.montrealassociates.com/uk/candidates/job-search/"},
    "eJobs": {"kind": "ejobs", "url": "https://www.ejobs.ro/locuri-de-munca/bucuresti/it-project-manager"},
    "Trasys International": {"kind": "trasys_keyes", "url": "https://keyescareers.eu/find-my-job"},
    "KEYES / NRB": {"kind": "linked_jobs", "url": "https://keyescareers.eu/find-my-job", "job_path": r"/o/[^/?#]+"},
    "DailyRemote": {"kind": "dailyremote", "url": "https://dailyremote.com/remote-project-management-jobs"},
    "Jobspresso": {"kind": "rss", "url": "https://jobspresso.co/?feed=job_feed"},
    "awork.ro": {"kind": "awork", "url": "https://www.awork.ro/"},
    "Freelancer.com": {"kind": "freelancer_api", "url": "https://www.freelancer.com/api/projects/0.1/projects/active/?limit=100&or_search_query=project%20manager%20program%20manager%20programme%20manager%20scrum%20master%20delivery%20manager%20service%20manager"},
    "Fujitsu Belgium": {"kind": "linked_jobs", "url": "https://www.jobs.global.fujitsu.com/search/?q=&locationsearch=Belgium&searchResultView=LIST", "job_path": r"/job/[^/?#]+/\d+-[A-Za-z_]+/?"},
    "No Fluff Jobs": {"kind": "linked_jobs", "url": "https://nofluffjobs.com/remote/project-manager", "job_path": r"/job/[^/?#]+"},
    "Flexa": {"kind": "heading_list", "url": "https://flexa.careers/jobs"},
    "Freelancermap": {"kind": "linked_jobs", "url": "https://www.freelancermap.com/projects", "job_path": r"/project/[^/?#]+"},
    "Dynamite Jobs": {"kind": "heading_list", "url": "https://dynamitejobs.com/skill/remote-project-management-jobs", "default_remote": True},
    "Just Join IT": {"kind": "linked_jobs", "url": "https://justjoin.it/job-offers/all-locations/pm?from=0", "job_path": r"/job-offer/[^/?#]+"},
    "Crossover": {"kind": "heading_list", "url": "https://www.crossover.com/jobs"},
    "JustRemote": {"kind": "heading_list", "url": "https://justremote.co/remote-project-manager-jobs", "default_remote": True},
    "Techjobs.be": {"kind": "heading_list", "url": "https://techjobs.be/en/ict-jobs", "default_country": "Belgia"},
    "Hipo": {"kind": "hipo", "url": "https://www.hipo.ro/locuri-de-munca/cautajob/Toate-Domeniile/Toate-Orasele/project-manager"},
    "Float": {"kind": "float_careers", "url": "https://www.float.com/careers"},
    "Eviden": {"kind": "eviden", "url": "https://eviden.com/careers/"},
    "HARMAN": {"kind": "rendered_links", "url": "https://jobs.harman.com/search-jobs/?orgIds=23226", "job_path": r"/job/[^/?#]+/[^/?#]+/23226/\d+"},
    "Vector Synergy": {"kind": "rendered_heading_list", "url": "https://www.vectorsynergy.com/job-board", "default_country": None},
    "Welcome to the Jungle": {"kind": "rendered_links", "url": "https://www.welcometothejungle.com/en/jobs?query=project%20manager", "job_path": r"/en/companies/[^/?#]+/jobs/[^/?#]+"},
    "PeoplePerHour": {"kind": "linked_jobs", "url": "https://www.peopleperhour.com/freelance-jobs?keyword=project%20manager", "job_path": r"/freelance-jobs/(?:[^/?#]+/)*[^/?#]+-\d+"},
    "Arc.dev": {"kind": "arc", "url": "https://arc.dev/remote-jobs?jobRoles=project_manager"},
    "eFinancialCareers": {"kind": "rendered_links", "url": "https://www.efinancialcareers.com/jobs/search", "job_path": r"/jobs-[^?#]+\.id\d+"},
    "Upwork": {"kind": "linked_jobs", "url": "https://www.upwork.com/freelance-jobs/project-management/", "job_path": r"/freelance-jobs/apply/[^/?#]+_~\d+/"},
    "Hubstaff Talent": {"kind": "rendered_links", "url": "https://hubstafftalent.net/search/jobs?search%5Bkeywords%5D=project%20manager", "job_path": r"/jobs/[^/?#]+"},
    "FlexJobs": {"kind": "rendered_heading_list", "url": "https://www.flexjobs.com/remote-jobs/project-manager"},
    "Torre": {"kind": "rendered_links", "url": "https://torre.ai/app/search-job?query=project%20manager", "job_path": r"(?:https://torre\.ai)?/post/[^/?#]+"},
    "Hirexa Solutions": {"kind": "hirexa", "url": "https://hirexa.com/careers/"},
    "Pangian": {"kind": "pangian_rss", "url": "https://pangian.com/feed/?post_type=job_listing"},
    "Worldpay / Global Payments": {"kind": "rendered_links", "url": "https://jobs.globalpayments.com/jobs", "job_path": r"/(?:en/)?jobs/r\d+(?:-\d+)?(?:/[^?#]+/?)?"},
    "Luxoft": {"kind": "linked_jobs", "url": "https://career.luxoft.com/jobs?country[]=Romania&perPage=60", "job_path": r"/jobs/[^/?#]+-\d+"},
    "Stripe": {"kind": "linked_jobs", "url": "https://stripe.com/careers/search", "job_path": r"/careers/listing/[^/?#]+/\d+"},
    "Cegeka": {"kind": "linked_jobs", "url": "https://www.cegeka.com/en/ro/jobs/all-jobs", "job_path": r"/en/ro/jobs/all-jobs/[^/?#]+-\d+"},
    "Computacenter": {"kind": "linked_jobs", "url": "https://careers.computacenter.com/ro/search", "job_path": r"/ro/(?:offer/[^/?#]+/[0-9a-f-]+|offer-redirect/\?offerApiId=[^&#]+)"},
    "RED Global": {"kind": "linked_jobs", "url": "https://redglobal.com/jobs", "job_path": r"/jobs/job/[^/?#]+/[A-Za-z0-9]+"},
    "Salt": {"kind": "linked_jobs", "url": "https://welovesalt.com/jobs", "job_path": r"/jobs/[^/?#]+-\d+"},
    "Lawrence Harvey": {"kind": "rendered_links", "url": "https://www.lawrenceharvey.com/candidates", "job_path": r"/jobs/\d+[A-Za-z0-9-]+"},
    "W Talent": {"kind": "rendered_heading_list", "url": "https://www.wtalent.com/uk/job-search/"},
    "Thaleria": {"kind": "linked_jobs", "url": "https://www.thaleria.com/careers/open-positions", "job_path": r"/careers/positions/[^/?#]+-\d+"},
}


class _HeadingListJobs(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = []
        self.current = None
        self.in_heading = False
        self.heading_parts = []

    def _flush(self):
        if self.current:
            title = " ".join(self.current.get("title_parts") or []).strip()
            context = " ".join(self.current.get("context_parts") or []).strip()
            if title:
                self.jobs.append({"title": title, "context": context, "heading_links": self.current.get("heading_links", [])})
        self.current = None
        self.in_heading = False
        self.heading_parts = []

    def handle_starttag(self, tag, attrs):
        if tag in {"h2","h3","h4"}:
            self._flush()
            self.current = {"title_parts": [], "context_parts": [], "heading_links": []}
            self.in_heading = True
        elif tag == "a" and self.current and self.in_heading:
            href = dict(attrs).get("href")
            if href:
                self.current["heading_links"].append(href)

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text or not self.current:
            return
        if self.in_heading:
            self.current["title_parts"].append(text)
        else:
            self.current["context_parts"].append(text)

    def handle_endtag(self, tag):
        if tag in {"h2","h3","h4"} and self.in_heading:
            self.in_heading = False

    def close(self):
        super().close()
        self._flush()


_HEADING_LIST_NOISE = {
    "featured", "all listings", "applicant locations", "filters", "technology",
    "receive our latest jobs to your inbox", "search and find it jobs in belgium",
}


def _crossover_detail_link(item, listing_url):
    links = set()
    for href in item.get("heading_links") or []:
        try:
            link = urljoin(listing_url, href)
            parts = urlsplit(link)
            if (parts.scheme == "https" and parts.hostname == "www.crossover.com"
                    and not parts.username and not parts.password and not parts.port
                    and not parts.query and not parts.fragment
                    and re.fullmatch(r"/jobs/\d+/[^/]+/[^/]+/?", parts.path)):
                links.add(link)
        except ValueError:
            continue
    return next(iter(links)) if len(links) == 1 else None


def _heading_list_board(url, provider, *, default_remote=False, default_country=None):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"{provider} public list HTTP {status}")
    parser = _HeadingListJobs()
    parser.feed(body.decode("utf-8", errors="replace"))
    parser.close()
    records = {}
    for item in parser.jobs:
        title = plain_text(item.get("title") or "")
        context = plain_text(item.get("context") or "")
        if not title or title.casefold() in _HEADING_LIST_NOISE:
            continue
        # Require some job-like context to avoid page-section headings.
        if provider == "JustRemote":
            company_match = re.match(r"^(.+?)\s+(?:permanent|contract|freelance|full[- ]time|part[- ]time)\b", context, re.I)
            company = company_match.group(1).strip() if company_match else provider
        elif provider == "Vector Synergy":
            company = provider
        else:
            parts = [part.strip() for part in re.split(r"\s{2,}|\u00a0+", context) if part.strip()]
            company = parts[0] if parts else provider

        countries = _country_names_from_text(context)
        if default_country and not countries:
            countries = [default_country]
        remote = bool(default_remote or re.search(r"\b(remote|fully remote|remote friendly|hybrid)\b", context, re.I))
        employment = [
            label for label in ("Permanent","Contract","Freelance","Full Time","Part Time")
            if re.search(r"(?<!\w)" + re.escape(label) + r"(?!\w)", context, re.I)
        ]
        identity_basis = "|".join([provider.casefold(), title.casefold(), company.casefold()])
        identity = hashlib.sha1(identity_basis.encode("utf-8")).hexdigest()[:20]
        record = _record(
            provider, identity, title, company, context or title, url,
            location=context,
            countries=countries,
            remote=remote,
            employment_statuses=employment,
        )
        if provider == "Crossover":
            # Retain the legacy external ID until historical repair is authorized.
            link = _crossover_detail_link(item, url)
            if link:
                record["source_url"] = link
        records[record["id"]] = record
    if not records:
        raise ValueError(f"{provider} public list contained no extractable jobs")
    return list(records.values())


def _hipo(url):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"Hipo jobs page HTTP {status}")
    # Hipo individual posting URLs have a numeric requisition ID; headings
    # and arbitrary surrounding card text do not establish a vacancy.
    parser = _RenderedCareerJobs(r"/locuri-de-munca/locuri_de_munca/\d+/[^?#]+")
    parser.feed(body.decode("utf-8", errors="replace"))
    parser.close()
    records = {}
    for href, item in parser.jobs.items():
        title = plain_text(item.get("title") or "")
        link = urljoin(url, href)
        parts = urlsplit(link)
        match = re.fullmatch(r"/locuri-de-munca/locuri_de_munca/(\d+)/[^?#]+", parts.path, re.I)
        if (not match or parts.scheme != "https" or parts.netloc != urlsplit(url).netloc
                or not title or re.match(r"^(?:\d[\d., ]*\s+)?(?:locuri de munc[aă]|joburi)\b", title, re.I)
                or title.casefold() in {"aplica", "aplică", "vezi detalii", "aplica fara cv"}):
            continue
        identity = match.group(1)
        record = _record("Hipo", identity, title, "Nespecificata", "", link)
        record.update(description="", company_provenance="UNKNOWN",
                      _jscc_field_provenance={"title": "LISTING_CARD"})
        records[identity] = record
    if not records:
        raise ValueError("Hipo project-manager search contained no extractable individual job links")
    return list(records.values())


class _FloatCareers(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.in_h2 = False
        self.h2_parts = []
        self.in_roles = False
        self.current_href = None
        self.current_parts = []
        self.links = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "h2":
            self.in_h2 = True
            self.h2_parts = []
        elif self.in_roles and tag == "a" and attrs.get("href"):
            self.current_href = attrs["href"]
            self.current_parts = []

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text:
            return
        if self.in_h2:
            self.h2_parts.append(text)
        elif self.current_href:
            self.current_parts.append(text)

    def handle_endtag(self, tag):
        if tag == "h2" and self.in_h2:
            heading = " ".join(self.h2_parts).strip().casefold()
            self.in_roles = heading == "current open roles"
            self.in_h2 = False
            self.h2_parts = []
        elif tag == "a" and self.current_href:
            title = " ".join(self.current_parts).strip()
            if title:
                self.links.append((self.current_href, title))
            self.current_href = None
            self.current_parts = []


def _heading_list_records_from_html(html, url, provider, *, default_remote=False, default_country=None):
    parser = _HeadingListJobs()
    parser.feed(html)
    parser.close()
    records = {}
    for item in parser.jobs:
        title = plain_text(item.get("title") or "")
        context = plain_text(item.get("context") or "")
        if not title or title.casefold() in _HEADING_LIST_NOISE:
            continue
        if provider == "JustRemote":
            company_match = re.match(r"^(.+?)\s+(?:permanent|contract|freelance|full[- ]time|part[- ]time)\b", context, re.I)
            company = company_match.group(1).strip() if company_match else provider
        elif provider == "Vector Synergy":
            company = provider
        else:
            parts = [part.strip() for part in re.split(r"\s{2,}|\u00a0+", context) if part.strip()]
            company = parts[0] if parts else provider
        countries = _country_names_from_text(context)
        if default_country and not countries:
            countries = [default_country]
        remote = bool(default_remote or re.search(r"\b(remote|fully remote|remote friendly|hybrid|off-site)\b", context, re.I))
        employment = [
            label for label in ("Permanent","Contract","Freelance","Full Time","Part Time")
            if re.search(r"(?<!\w)" + re.escape(label) + r"(?!\w)", context, re.I)
        ]
        identity_basis = "|".join([provider.casefold(), title.casefold(), company.casefold()])
        identity = hashlib.sha1(identity_basis.encode("utf-8")).hexdigest()[:20]
        record = _record(
            provider, identity, title, company, context or title, url,
            location=context,
            countries=countries,
            remote=remote,
            employment_statuses=employment,
        )
        records[record["id"]] = record
    if not records:
        raise ValueError(f"{provider} public list contained no extractable jobs")
    return list(records.values())


def _rendered_heading_list_board(url, provider, *, default_remote=False, default_country=None, max_seconds=20):
    deadline = time.monotonic() + max_seconds
    client = PublicClient(deadline)
    final_url, rendered_html, _meta = browser.render(url, deadline, client)
    return _heading_list_records_from_html(
        rendered_html, final_url, provider,
        default_remote=default_remote,
        default_country=default_country,
    )


def _float_careers(url, max_seconds=20):
    deadline = time.monotonic() + max_seconds
    client = PublicClient(deadline)
    final_url, html, _meta = browser.render(url, deadline, client)
    page_text = plain_text(html)
    if not re.search(r"Current\s+open\s+roles", page_text, re.I):
        status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
        if status == 200:
            static_html = body.decode("utf-8", errors="replace")
            static_text = plain_text(static_html)
            if re.search(r"Current\s+open\s+roles", static_text, re.I):
                final_url, html, page_text = url, static_html, static_text
        if not re.search(r"Current\s+open\s+roles", page_text, re.I):
            raise ValueError("Float careers page missing authoritative Current open roles section")
    parser = _FloatCareers()
    parser.feed(html)
    parser.close()
    records = {}
    for href, title in parser.links:
        if re.search(r"general application|hiring process|blog", title, re.I):
            continue
        link = urljoin(final_url, href)
        identity = hashlib.sha1(link.encode("utf-8")).hexdigest()[:20]
        records[identity] = _record(
            "Float", identity, title, "Float", title, link,
            location="Remote", countries=[], remote=True,
        )
    # Empty is legitimate only because the authoritative section itself was found.
    return list(records.values())

class _EvidenCareers(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = []
        self.in_item = False
        self.parts = []
        self.current_title = None

    def handle_starttag(self, tag, attrs):
        # Eviden renders the results as semantic list/card blocks but markup can vary.
        attrs = dict(attrs)
        cls = " ".join(attrs.get("class", []) if isinstance(attrs.get("class"), list) else [str(attrs.get("class") or "")])
        if tag in {"li","article"} or (tag == "div" and re.search(r"job|result|vacancy", cls, re.I)):
            if self.in_item and self.parts:
                self._flush()
            self.in_item = True
            self.parts = []

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if text and self.in_item:
            self.parts.append(text)

    def handle_endtag(self, tag):
        if self.in_item and tag in {"li","article"}:
            self._flush()

    def _flush(self):
        text = " ".join(self.parts).strip()
        if text:
            self.jobs.append(text)
        self.in_item = False
        self.parts = []

    def close(self):
        if self.in_item and self.parts:
            self._flush()
        super().close()


def _eviden(url):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"Eviden careers page HTTP {status}")
    html = body.decode("utf-8", errors="replace")

    # Prefer explicit list/card blocks when present.
    parser = _EvidenCareers()
    parser.feed(html)
    parser.close()
    candidates = list(parser.jobs)

    # Fallback for the current careers markup/text shape:
    # "<title> <Mon d, YYYY> <city>, <country> <experience>"
    if not candidates:
        text = plain_text(html)
        pattern = re.compile(
            r"(?P<title>.{3,160}?)\s+"
            r"(?P<date>(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},\s+\d{4})\s+"
            r"(?P<location>.{2,120}?)\s+"
            r"(?P<experience>Experienced|Internship|Entry Level|Graduate|Professional)\b",
            re.I,
        )
        candidates = [" | ".join(m.groupdict().values()) for m in pattern.finditer(text)]

    records = {}
    for raw in candidates:
        context = plain_text(raw)
        if not context:
            continue
        match = re.search(
            r"(?P<title>.+?)\s*(?:\||\s)"
            r"(?P<date>(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},\s+\d{4})"
            r"\s*(?:\||\s)(?P<location>.+?)\s*(?:\||\s)"
            r"(?P<experience>Experienced|Internship|Entry Level|Graduate|Professional)\b",
            context,
            re.I,
        )
        if not match:
            continue
        title = plain_text(match.group("title"))
        location = plain_text(match.group("location"))
        published = _atos_date(match.group("date"))
        experience = plain_text(match.group("experience"))
        if not title or not location:
            continue
        identity_basis = "|".join([title.casefold(), location.casefold(), str(published or "")])
        identity = hashlib.sha1(identity_basis.encode("utf-8")).hexdigest()[:20]
        record = _record(
            "Eviden", identity, title, "Eviden",
            f"{title} {location} {experience}", url,
            date_posted=published,
            location=location,
            countries=_country_names_from_text(location),
            remote=bool(re.search(r"\b(remote|hybrid)\b", location, re.I)),
        )
        records[record["id"]] = record

    if not records:
        raise ValueError("Eviden careers page contained no extractable job listings")
    return list(records.values())


class _ArcJobs(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = []
        self.recent = []
        self.current = None
        self.in_heading = False

    def _flush(self):
        if self.current:
            title = " ".join(self.current.get("title_parts") or []).strip()
            context = " ".join(self.current.get("context_parts") or []).strip()
            prefix = list(self.current.get("prefix") or [])
            if title:
                self.jobs.append({"title": title, "context": context, "prefix": prefix})
        self.current = None
        self.in_heading = False

    def handle_starttag(self, tag, attrs):
        if tag in {"h2","h3","h4"}:
            self._flush()
            self.current = {
                "title_parts": [],
                "context_parts": [],
                "prefix": list(self.recent[-4:]),
            }
            self.in_heading = True

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text:
            return
        self.recent.append(text)
        self.recent = self.recent[-8:]
        if not self.current:
            return
        if self.in_heading:
            self.current["title_parts"].append(text)
        else:
            self.current["context_parts"].append(text)

    def handle_endtag(self, tag):
        if tag in {"h2","h3","h4"} and self.in_heading:
            self.in_heading = False

    def close(self):
        super().close()
        self._flush()


_ARC_NOISE = {
    "remote project manager jobs", "find remote project manager jobs around the world",
    "sort by", "filters", "project manager",
}


def _arc(url, max_seconds=20):
    deadline = time.monotonic() + max_seconds
    client = PublicClient(deadline)
    final_url, rendered_html, _meta = browser.render(url, deadline, client)
    parser = _ArcJobs()
    parser.feed(rendered_html)
    parser.close()
    records = {}
    for item in parser.jobs:
        title = plain_text(item.get("title") or "")
        if not title or title.casefold() in _ARC_NOISE:
            continue
        context = plain_text(item.get("context") or "")
        prefix = [plain_text(x) for x in item.get("prefix") or [] if plain_text(x)]
        # Card layout normally places company immediately before the title.
        company = "Arc.dev"
        for candidate in reversed(prefix):
            if candidate.casefold() in _ARC_NOISE:
                continue
            if re.search(r"\b(remote|full[- ]time|part[- ]time|manager|project management)\b", candidate, re.I):
                continue
            if len(candidate) <= 120:
                company = candidate
                break
        combined = " ".join(prefix[-2:] + [context])
        employment = [
            label for label in ("Full-time","Part-time","Freelance","Contract")
            if re.search(r"(?<!\w)" + re.escape(label) + r"(?!\w)", combined, re.I)
        ]
        countries = _country_names_from_text(combined)
        identity_basis = "|".join([title.casefold(), company.casefold(), combined.casefold()])
        identity = hashlib.sha1(identity_basis.encode("utf-8")).hexdigest()[:20]
        records[identity] = _record(
            "Arc.dev", identity, title, company, combined or title, final_url,
            date_posted=_relative_date(combined),
            location=combined,
            countries=countries,
            remote=True,
            employment_statuses=employment,
        )
    if not records:
        raise ValueError("Arc.dev project-manager page contained no extractable jobs")
    return list(records.values())


class _HirexaOpenPositions(HTMLParser):
    """Recognize an explicitly empty Hirexa open-positions section.

    Fail closed if named positions appear without a stable public detail route.
    """

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.in_heading = False
        self.heading_parts = []
        self.in_positions = False
        self.saw_search_job = False
        self.saw_apply_new = False
        self.position_headings = []

    def handle_starttag(self, tag, attrs):
        if tag in {"h1", "h2", "h3", "h4"}:
            self.in_heading = True
            self.heading_parts = []

    def handle_data(self, data):
        if self.in_heading:
            text = " ".join(str(data or "").split())
            if text:
                self.heading_parts.append(text)

    def handle_endtag(self, tag):
        if tag not in {"h1", "h2", "h3", "h4"} or not self.in_heading:
            return
        heading = " ".join(self.heading_parts).strip()
        folded = heading.casefold()
        if folded == "search job":
            self.saw_search_job = True
            self.in_positions = True
        elif folded == "apply new":
            self.saw_apply_new = True
            self.in_positions = False
        elif self.in_positions and heading and folded != "open positions":
            self.position_headings.append(heading)
        self.in_heading = False
        self.heading_parts = []


def _hirexa(url, max_seconds=20):
    deadline = time.monotonic() + max_seconds
    client = PublicClient(deadline)
    _final_url, rendered_html, _meta = browser.render(url, deadline, client)
    parser = _HirexaOpenPositions()
    parser.feed(rendered_html)
    parser.close()
    if not parser.saw_search_job or not parser.saw_apply_new:
        raise ValueError("Hirexa careers page did not expose the expected open-positions boundary")
    if parser.position_headings:
        raise ValueError(
            "Hirexa careers page exposes named positions without a stable public detail enumeration: "
            + ", ".join(parser.position_headings[:5])
        )
    return []


class _RenderedCareerJobs(HTMLParser):
    def __init__(self, job_path):
        super().__init__(convert_charrefs=True)
        self.job_path = re.compile(job_path, re.I)
        self.jobs = {}
        self.current_href = None
        self.title_parts = []
        self.context_parts = []
        self.in_anchor = False

    def _flush(self):
        if self.current_href:
            title = " ".join(self.title_parts).strip()
            context = " ".join(self.context_parts[-30:]).strip()
            if title and title.casefold() not in {"apply", "apply now", "view job", "learn more"}:
                self.jobs.setdefault(self.current_href, {"title": title, "context": context})
        self.current_href = None
        self.title_parts = []
        self.context_parts = []
        self.in_anchor = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        href = str(attrs.get("href") or "")
        if tag == "a" and href and self.job_path.search(href):
            self._flush()
            self.current_href = href
            self.title_parts = []
            self.context_parts = []
            self.in_anchor = True

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text or not self.current_href:
            return
        if self.in_anchor:
            self.title_parts.append(text)
        else:
            self.context_parts.append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.in_anchor:
            self.in_anchor = False

    def close(self):
        super().close()
        self._flush()


def _rendered_career_board(url, provider, job_path, company=None, max_seconds=20):
    deadline = time.monotonic() + max_seconds
    client = PublicClient(deadline)
    final_url, rendered_html, _meta = browser.render(url, deadline, client)
    parser = _RenderedCareerJobs(job_path)
    parser.feed(rendered_html)
    parser.close()
    records = {}
    for href, item in parser.jobs.items():
        title = item.get("title") or ""
        context = item.get("context") or ""
        if not title:
            continue
        link = urljoin(final_url, href)
        id_match = re.search(r"/(?:jobs?|job)/(?:[^/]+/)?(\d+)(?:/|$)", link, re.I)
        identity = id_match.group(1) if id_match else link.rstrip("/").rsplit("/", 1)[-1]
        if provider == "Mantu":
            parts = urlsplit(link)
            match = re.fullmatch(r"/brands/[a-z0-9-]+/jobs/(?:[a-z0-9-]+-)?(\d+)/?", parts.path)
            if (parts.scheme != "https" or parts.netloc != "careers.mantu.com"
                    or parts.query or parts.fragment or not match):
                continue
            identity = match.group(1)
        countries = _country_names_from_text(context)
        record = _record(
            provider, identity, title, company or provider, context or title, link,
            location=context,
            countries=countries,
            remote=bool(re.search(r"\b(remote|hybrid|telework)\b", context, re.I)),
        )
        records[record["id"]] = record
    if not records:
        raise ValueError(f"{provider} rendered careers page contained no extractable job links")
    return list(records.values())


def _linked_job_board(url, provider, job_path):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        # Preserve provider HTTP classification even if a transport returns
        # a non-200 response rather than raising urllib's HTTPError.
        raise HTTPError(url, status, f"{provider} jobs page HTTP {status}", {}, None)
    parser = _RenderedCareerJobs(job_path)
    parser.feed(body.decode("utf-8", errors="replace"))
    parser.close()
    records = {}
    for href, item in parser.jobs.items():
        title = item.get("title") or ""
        context = item.get("context") or ""
        if not title:
            continue
        link = urljoin(url, href)
        ref_match = re.search(r"_(\d+)(?:[/?#]|$)", link)
        redirect_match = re.search(r"[?&]offerApiId=([^&#]+)", link)
        identity = (
            ref_match.group(1) if ref_match
            else redirect_match.group(1) if redirect_match
            else link.rstrip("/").rsplit("/", 1)[-1]
        )
        countries = _country_names_from_text(context)
        record = _record(
            provider, identity, title, provider, context or title, link,
            date_posted=_relative_date(context),
            location=context,
            countries=countries,
            remote=bool(re.search(r"\b(remote|hybrid|telework)\b", context, re.I)),
        )
        records[record["id"]] = record
    if not records:
        # The official GitHub careers board explicitly distinguishes zero open
        # positions from an inaccessible or malformed response. Do not turn
        # unknown/blocked pages into a false authoritative empty result.
        if (provider == "GitHub" and
                "There are currently no jobs that match your search criteria" in
                    body.decode("utf-8", errors="replace") and
                "0 results" in body.decode("utf-8", errors="replace").lower()):
            return []
        raise ValueError(f"{provider} jobs page contained no extractable job links")
    return list(records.values())



class _LuxoftJobPosting(HTMLParser):
    """Read first-party JobPosting JSON-LD, not social-sharing or page chrome."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.active = False
        self.parts = []
        self.scripts = []

    def handle_starttag(self, tag, attrs):
        if tag == "script" and dict(attrs).get("type", "").lower() == "application/ld+json":
            self.active = True
            self.parts = []

    def handle_data(self, data):
        if self.active:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self.active:
            self.scripts.append("".join(self.parts))
            self.active = False


def _luxoft_details(html, link, *, now=None):
    if urlsplit(link).scheme != "https" or urlsplit(link).hostname != "career.luxoft.com":
        raise ValueError("Luxoft detail URL must stay on the first-party HTTPS host")
    parser = _LuxoftJobPosting()
    parser.feed(html)
    postings = []
    for text in parser.scripts:
        candidate = json.loads(text)
        values = candidate if isinstance(candidate, list) else [candidate]
        for value in values:
            if isinstance(value, dict) and value.get("@type") == "JobPosting":
                postings.append(value)
    if len(postings) != 1:
        raise ValueError("Luxoft detail must contain exactly one JobPosting")
    posting = postings[0]
    title = plain_text(posting.get("title"))
    description = plain_text(posting.get("description"))
    # A short structured description is retained; page chrome is not.
    if not title or re.fullmatch(r"(?:share|facebook|twitter|linkedin|mail|\s|[·|,])+", title, re.I):
        raise ValueError("Luxoft job has missing or contaminated title")
    from zoho_detail import reject_access_gateway_text
    reject_access_gateway_text(description)
    if re.search(r"facebook\s+twitter\s+linkedin\s+mail|add to favorites\s+share", description, re.I):
        raise ValueError("Luxoft job description contains UI chrome")
    address = (posting.get("jobLocation") or {}).get("address") or {}
    if not isinstance(address, dict):
        raise ValueError("Luxoft job location is not a structured address")
    city = plain_text(address.get("addressLocality"))
    country_code = plain_text(address.get("addressCountry")).upper()
    identity = link.rstrip("/").rsplit("/", 1)[-1]
    if not re.search(r"-\d+$", identity):
        raise ValueError("Luxoft job has no stable public detail identity")
    posted = None
    value = str(posting.get("datePosted") or "").strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}(?:[ T].*)?", value):
        try:
            parsed = datetime.strptime(value[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
            if parsed <= (now or datetime.now(timezone.utc)):
                posted = parsed.isoformat()
        except ValueError:
            pass
    country = engine.COUNTRY_NAMES.get(country_code, "")
    location = ", ".join(part for part in (city, country) if part)
    remote = str(posting.get("jobLocationType") or "").upper() == "TELECOMMUTE"
    employment = engine.list_values(posting.get("employmentType"))
    record = _record(
        "Luxoft", identity, title, "Luxoft", description, link,
        date_posted=posted, location=location, countries=[country] if country else [],
        remote=remote, employment_statuses=employment,
    )
    record["description"] = description
    record["description_completeness"] = "missing" if not description else ("partial" if len(description) < 150 else "full")
    if not location:
        record["location"] = ""
    record["_jscc_field_provenance"] = {
        "title": "JOB_DETAIL_JSONLD",
        "description": "JOB_DETAIL_JSONLD",
        "location": "JOB_DETAIL_JSONLD",
        **({"date_posted": "JOB_DETAIL_JSONLD"} if posted else {}),
    }
    return record



def _luxoft(url, max_details=60, max_seconds=35, diagnostics=None):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"Luxoft jobs page HTTP {status}")
    links = _JobLinkCollector(r"/jobs/[^/?#]+-\d+")
    links.feed(body.decode("utf-8", errors="replace"))
    links.close()
    if not links.links:
        raise ValueError("Luxoft jobs listing contains no valid detail links")
    deadline = time.monotonic() + max_seconds

    def read_detail(href):
        link = urljoin(url, href)
        if urlsplit(link).scheme != "https" or urlsplit(link).hostname != "career.luxoft.com":
            return None
        try:
            # Independent transport per worker; no shared mutable client state.
            final_url, html = PublicClient(deadline).get(link)
            return _luxoft_details(html, final_url)
        except (ValueError, json.JSONDecodeError, FetchError, OSError):
            return None

    records = {}
    rejected = 0
    # Bounded to three first-party workers. All requests retain robots/TLS checks.
    with ThreadPoolExecutor(max_workers=3) as pool:
        for record in measured_pool_map(pool, read_detail, links.links[:max_details]):
            if record is None:
                rejected += 1
            else:
                records[record["id"]] = record
    if diagnostics is not None:
        diagnostics["invalid_postings"] = rejected
        diagnostics["unprocessed_postings"] = max(0, len(links.links) - max_details)
    if not records:
        raise ValueError("Luxoft jobs listing has no verified, fully parsed details")
    return list(records.values())



def _stripe_details(html, link, *, now=None):
    if urlsplit(link).scheme != "https" or urlsplit(link).hostname != "stripe.com":
        raise ValueError("Stripe detail URL must stay on the first-party HTTPS host")
    if not re.fullmatch(r"/careers/listing/[^/]+/\d+", urlsplit(link).path):
        raise ValueError("Stripe detail URL missing stable job identity")
    parser = _LuxoftJobPosting()
    parser.feed(html)
    jobs = []
    for text in parser.scripts:
        value = json.loads(text)
        values = value if isinstance(value, list) else [value]
        jobs.extend(row for row in values
                    if isinstance(row, dict) and row.get("@type") == "JobPosting")
    if len(jobs) != 1:
        raise ValueError("Stripe detail must contain exactly one JobPosting")
    posting = jobs[0]
    title = plain_text(posting.get("title"))
    description = plain_text(posting.get("description"))
    if not title or re.fullmatch(r"(?:share|facebook|twitter|linkedin|mail|\s|[·|,])+", title, re.I):
        raise ValueError("Stripe job has missing or contaminated title")
    from zoho_detail import reject_access_gateway_text
    reject_access_gateway_text(description)
    if re.search(r"facebook\s+twitter\s+linkedin\s+mail|add to favorites\s+share", description, re.I):
        raise ValueError("Stripe job description contains UI chrome")
    raw_locations = posting.get("jobLocation")
    locations = raw_locations if isinstance(raw_locations, list) else [raw_locations]
    cities = []
    countries = []
    for loc in locations:
        addr = loc.get("address") if isinstance(loc, dict) else None
        if not isinstance(addr, dict):
            continue
        city = plain_text(addr.get("addressLocality"))
        country_code = plain_text(addr.get("addressCountry")).upper()
        if not city or not re.fullmatch(r"[A-Z]{2}", country_code):
            continue
        if city not in cities:
            cities.append(city)
        # Preserve source geography even when the target-country nomenclature
        # excludes that country (for example Canada).
        country = engine.COUNTRY_NAMES.get(country_code, {"CA": "Canada"}.get(country_code, country_code))
        if country not in countries:
            countries.append(country)
    posted = None
    raw_date = str(posting.get("datePosted") or "").strip()
    try:
        parsed = datetime.fromisoformat(raw_date.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        if parsed <= (now or datetime.now(timezone.utc)):
            posted = parsed.isoformat()
    except ValueError:
        pass
    record = _record(
        "Stripe", link.rstrip("/").split("/")[-1], title, "Stripe",
        description, link, date_posted=posted, location="; ".join(cities),
        countries=countries,
        remote=str(posting.get("jobLocationType") or "").upper() == "TELECOMMUTE",
        employment_statuses=engine.list_values(posting.get("employmentType")),
    )
    record["description"] = description
    record["description_completeness"] = "missing" if not description else ("partial" if len(description) < 150 else "full")
    if not cities:
        record["location"] = ""
    record["_jscc_field_provenance"] = {
        "title": "JOB_DETAIL_JSONLD",
        "description": "JOB_DETAIL_JSONLD",
        "location": "JOB_DETAIL_JSONLD",
        **({"date_posted": "JOB_DETAIL_JSONLD"} if posted else {}),
    }
    return record



def _stripe(url, max_details=30, max_seconds=30, diagnostics=None):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"Stripe jobs page HTTP {status}")
    links = _JobLinkCollector(r"/careers/listing/[^/?#]+/\d+")
    links.feed(body.decode("utf-8", errors="replace"))
    links.close()
    if not links.links:
        raise ValueError("Stripe listing contains no valid first-party job links")
    deadline = time.monotonic() + max_seconds

    def read_detail(href):
        link = urljoin(url, href)
        if urlsplit(link).scheme != "https" or urlsplit(link).hostname != "stripe.com":
            return None
        try:
            final_url, html = PublicClient(deadline).get(link)
            return _stripe_details(html, final_url)
        except (ValueError, json.JSONDecodeError, FetchError, OSError):
            return None

    records = {}
    rejected = 0
    with ThreadPoolExecutor(max_workers=3) as pool:
        for record in measured_pool_map(pool, read_detail, links.links[:max_details]):
            if record is None:
                rejected += 1
            else:
                records[record["id"]] = record
    if diagnostics is not None:
        diagnostics["invalid_postings"] = rejected
        diagnostics["unprocessed_postings"] = max(0, len(links.links) - max_details)
    if not records:
        raise ValueError("Stripe listing has no fully parsed job details")
    return list(records.values())


def _bizneo_job_board(base_url, provider, max_pages=25):
    records = {}
    saw_first_page = False
    for page in range(1, max_pages + 1):
        page_url = base_url if page == 1 else f"{base_url}?page={page}"
        status, _kind, body = _fetch(page_url, "text/html,application/xhtml+xml")
        if status != 200:
            if page == 1:
                raise RuntimeError(f"{provider} Bizneo jobs page HTTP {status}")
            break
        parser = _RenderedCareerJobs(r"/jobs/(?!preview(?:[/?#]|$))[^/?#]+")
        parser.feed(body.decode("utf-8", errors="replace"))
        parser.close()
        if page == 1:
            saw_first_page = True
        added = 0
        for href, item in parser.jobs.items():
            title = plain_text(item.get("title") or "")
            context = plain_text(item.get("context") or "")
            if not title:
                continue
            link = urljoin(page_url, href)
            identity = link.rstrip("/").rsplit("/", 1)[-1]
            countries = _country_names_from_text(context)
            record = _record(
                provider, identity, title, provider, context or title, link,
                location=context,
                countries=countries,
                remote=bool(re.search(r"\b(remote|teletrabajo|far-site|hybrid|h[ií]brido)\b", context, re.I)),
            )
            if record["id"] not in records:
                records[record["id"]] = record
                added += 1
        if added == 0:
            break
    if not saw_first_page or not records:
        raise ValueError(f"{provider} Bizneo board contained no extractable job links")
    return list(records.values())


class _JobLinkCollector(HTMLParser):
    def __init__(self, pattern):
        super().__init__(convert_charrefs=True)
        self.pattern = re.compile(pattern, re.I)
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag != "a":
            return
        href = str(dict(attrs).get("href") or "")
        if href and self.pattern.search(href) and href not in self.links:
            self.links.append(href)


class _JobDetailPage(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.in_h1 = False
        self.title_parts = []
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag == "h1":
            self.in_h1 = True

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text:
            return
        self.parts.append(text)
        if self.in_h1:
            self.title_parts.append(text)

    def handle_endtag(self, tag):
        if tag == "h1":
            self.in_h1 = False

    @property
    def title(self):
        return " ".join(self.title_parts).strip()

    @property
    def text(self):
        return " ".join(self.parts)


def _squareone(url, max_details=20):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"Square One Resources jobs page HTTP {status}")
    links = _JobLinkCollector(r"/job/[^/?#]+")
    links.feed(body.decode("utf-8", errors="replace"))
    records = {}
    for href in links.links[:max_details]:
        link = urljoin(url, href)
        detail_status, _detail_kind, detail_body = _fetch(link, "text/html,application/xhtml+xml")
        if detail_status != 200:
            continue
        detail = _JobDetailPage()
        detail.feed(detail_body.decode("utf-8", errors="replace"))
        title = detail.title
        context = detail.text
        if not title:
            continue
        id_match = re.search(r"-(\d{5,})(?:-|$)", link)
        identity = id_match.group(1) if id_match else link.rstrip("/").rsplit("/", 1)[-1]
        employment = [
            label for label in ("Contract", "Permanent", "Temporary", "Freelance")
            if re.search(r"(?<!\w)" + re.escape(label) + r"(?!\w)", context, re.I)
        ]
        records[identity] = _record(
            "Square One Resources", identity, title, "Square One Resources",
            context or title, link,
            date_posted=_relative_date(context),
            location=context,
            countries=_country_names_from_text(context),
            remote=bool(re.search(r"Remote Work\s*-\s*Yes|\bfully remote\b", context, re.I)),
            employment_statuses=employment,
        )
    if not records:
        raise ValueError("Square One Resources jobs page contained no extractable job details")
    return list(records.values())


def _prohuman(url, max_details=30, max_seconds=25):
    deadline = time.monotonic() + max_seconds
    client = PublicClient(deadline)
    final_url, rendered_html, _meta = browser.render(url, deadline, client)
    links = _JobLinkCollector(r"/candidati/jobs/[^/?#]+")
    links.feed(rendered_html)
    records = {}
    for href in links.links[:max_details]:
        link = urljoin(final_url, href)
        try:
            detail_url, detail_html = client.get(link)
        except Exception:
            continue
        detail = _JobDetailPage()
        detail.feed(detail_html)
        title = detail.title
        context = detail.text
        if not title or re.search(r"Rolul este inchis", context, re.I):
            continue
        identity = detail_url.rstrip("/").rsplit("/", 1)[-1]
        employment = [
            label for label in ("Full time", "Part time", "Contract", "Temporary", "Freelance")
            if re.search(r"(?<!\w)" + re.escape(label) + r"(?!\w)", context, re.I)
        ]
        records[identity] = _record(
            "Prohuman", identity, title, "Prohuman APT", context or title, detail_url,
            date_posted=_relative_date(context),
            location=context,
            countries=_country_names_from_text(context),
            remote=bool(re.search(r"\b(remote|hybrid)\b", context, re.I)),
            employment_statuses=employment,
        )
    if not records:
        raise ValueError("Prohuman rendered jobs page contained no open extractable jobs")
    return list(records.values())


def _montreal_date(context):
    match = re.search(r"\bPosted:\s*(\d{2})/(\d{2})/(\d{4})\b", str(context or ""), re.I)
    if not match:
        return None
    try:
        return datetime(
            int(match.group(3)), int(match.group(2)), int(match.group(1)), tzinfo=timezone.utc
        ).isoformat()
    except ValueError:
        return None


def _montreal_associates(url, max_details=40, max_seconds=30):
    deadline = time.monotonic() + max_seconds
    client = PublicClient(deadline)
    final_url, rendered_html, _meta = browser.render(url, deadline, client)
    links = _JobLinkCollector(r"/(?:uk|it|de|es|ca|fr)/candidates/job/[^/?#]+/?")
    links.feed(rendered_html)
    records = {}
    for href in links.links[:max_details]:
        link = urljoin(final_url, href)
        try:
            detail_url, detail_html = client.get(link)
        except Exception:
            continue
        detail = _JobDetailPage()
        detail.feed(detail_html)
        title = detail.title
        context = detail.text
        if not title:
            continue
        ref_match = re.search(r"\b(006P[A-Za-z0-9]+_\d+)\b", context)
        identity = ref_match.group(1) if ref_match else detail_url.rstrip("/").rsplit("/", 1)[-1]
        employment = [
            label for label in ("Contract/Freelance", "Permanent", "Contract", "Freelance", "Temporary")
            if re.search(r"(?<!\w)" + re.escape(label) + r"(?!\w)", context, re.I)
        ]
        records[identity] = _record(
            "Montreal Associates", identity, title, "Montreal Associates", context or title, detail_url,
            date_posted=_montreal_date(context),
            location=context,
            countries=_country_names_from_text(context),
            remote=bool(re.search(r"\b(remote|hybrid)\b", context, re.I)),
            employment_statuses=employment,
        )
    if not records:
        raise ValueError("Montreal Associates rendered job search contained no extractable jobs")
    return list(records.values())


class _EjobsList(HTMLParser):
    JOB_PATH = re.compile(r"/user/locuri-de-munca/[^/?#]+/\d+", re.I)

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = []
        self.current = None
        self.in_job_anchor = False
        self.recent = []

    def _flush(self):
        if self.current:
            title = " ".join(self.current["title_parts"]).strip()
            if title:
                self.current["title"] = title
                self.jobs.append(self.current)
        self.current = None
        self.in_job_anchor = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        href = str(attrs.get("href") or "")
        if tag == "a" and href and self.JOB_PATH.search(href):
            self._flush()
            self.current = {
                "href": href,
                "title_parts": [],
                "after_parts": [],
                "prefix_parts": list(self.recent[-3:]),
            }
            self.in_job_anchor = True

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text:
            return
        self.recent.append(text)
        self.recent = self.recent[-6:]
        if not self.current:
            return
        if self.in_job_anchor:
            self.current["title_parts"].append(text)
        else:
            self.current["after_parts"].append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.in_job_anchor:
            self.in_job_anchor = False

    def close(self):
        super().close()
        self._flush()


_EJOBS_MONTHS = {
    "ian": 1, "feb": 2, "mar": 3, "apr": 4, "mai": 5, "iun": 6,
    "iul": 7, "aug": 8, "sept": 9, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}


def _ejobs_date(text):
    match = re.search(
        r"\b(\d{1,2})\s+(Ian|Feb|Mar|Apr|Mai|Iun|Iul|Aug|Sept|Sep|Oct|Nov|Dec)\.?\s+(\d{4})\b",
        str(text or ""), re.I,
    )
    if not match:
        return None
    month = _EJOBS_MONTHS.get(match.group(2).casefold())
    if not month:
        return None
    try:
        return datetime(int(match.group(3)), month, int(match.group(1)), tzinfo=timezone.utc).isoformat()
    except ValueError:
        return None


def _ejobs_page_url(base_url, page):
    base = str(base_url or "").rstrip("/")
    return base if page == 1 else f"{base}/pagina{page}"


def _ejobs(base_url, max_pages=3):
    records = {}
    for page in range(1, max_pages + 1):
        page_url = _ejobs_page_url(base_url, page)
        status, _kind, body = _fetch(page_url, "text/html,application/xhtml+xml")
        if status != 200:
            raise RuntimeError(f"eJobs results page HTTP {status}")
        parser = _EjobsList()
        parser.feed(body.decode("utf-8", errors="replace"))
        parser.close()
        added = 0
        for item in parser.jobs:
            href = item.get("href") or ""
            title = item.get("title") or ""
            after = [x for x in item.get("after_parts") or [] if x]
            prefix = [x for x in item.get("prefix_parts") or [] if x]
            if not href or not title:
                continue
            link = urljoin(page_url, href)
            id_match = re.search(r"/(\d+)(?:[/?#]|$)", link)
            identity = id_match.group(1) if id_match else link.rstrip("/").rsplit("/", 1)[-1]
            company = after[0] if after else "eJobs"
            context = " ".join(prefix + after[:20])
            record = _record(
                "eJobs", identity, title, company, context or title, link,
                date_posted=_ejobs_date(context),
                location=context,
                countries=_country_names_from_text(context) or ["Romania"],
                remote=bool(re.search(r"\b(remote|de acasa|hibrid|hybrid)\b", context, re.I)),
            )
            if record["id"] not in records:
                records[record["id"]] = record
                added += 1
        if added == 0:
            break
    if not records:
        raise ValueError("eJobs public results contained no extractable jobs")
    return list(records.values())


def _trasys_keyes(url):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"KEYES careers page HTTP {status}")
    parser = _RenderedCareerJobs(r"/o/[^/?#]+")
    parser.feed(body.decode("utf-8", errors="replace"))
    parser.close()
    records = {}
    for href, item in parser.jobs.items():
        title = item.get("title") or ""
        context = item.get("context") or ""
        if not title or not re.search(r"\bTrasys International\b", context, re.I):
            continue
        link = urljoin(url, href)
        identity = link.rstrip("/").rsplit("/", 1)[-1]
        record = _record(
            "Trasys International", identity, title, "Trasys International",
            context or title, link,
            location=context,
            countries=_country_names_from_text(context),
            remote=bool(re.search(r"\b(remote|hybrid)\b", context, re.I)),
        )
        records[record["id"]] = record
    if not records:
        raise ValueError("KEYES careers page contained no Trasys International jobs")
    return list(records.values())


class _DailyRemoteList(HTMLParser):
    JOB_PATH = re.compile(r"/remote-job/[^/?#]+-(\d+)", re.I)

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = []
        self.current = None
        self.in_anchor = False

    def _flush(self):
        if self.current:
            title = " ".join(self.current["title_parts"]).strip()
            if title:
                self.current["title"] = title
                self.jobs.append(self.current)
        self.current = None
        self.in_anchor = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        href = str(attrs.get("href") or "")
        match = self.JOB_PATH.search(href)
        if tag == "a" and match:
            self._flush()
            self.current = {
                "href": href,
                "id": match.group(1),
                "title_parts": [],
                "after_parts": [],
            }
            self.in_anchor = True

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text or not self.current:
            return
        if self.in_anchor:
            self.current["title_parts"].append(text)
        else:
            self.current["after_parts"].append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.in_anchor:
            self.in_anchor = False

    def close(self):
        super().close()
        self._flush()


def _dailyremote_company(context):
    text = " ".join(str(context or "").split())
    if not text:
        return "DailyRemote"
    marker = re.search(
        r"\b(?:Full Time|Part Time|Contract|Freelance|Internship|"
        r"\d+\s+(?:Minutes?|Hours?|Days?|Weeks?|Months?)\s+Ago|Today|Yesterday)\b",
        text,
        re.I,
    )
    company = text[:marker.start()].strip(" ·|-") if marker else text
    return company or "DailyRemote"


def _dailyremote_page_url(base_url, page):
    if page <= 1:
        return base_url
    sep = "&" if "?" in base_url else "?"
    return f"{base_url}{sep}page={page}"


def _dailyremote(base_url, max_pages=3):
    records = {}
    for page in range(1, max_pages + 1):
        page_url = _dailyremote_page_url(base_url, page)
        status, _kind, body = _fetch(page_url, "text/html,application/xhtml+xml")
        if status != 200:
            raise RuntimeError(f"DailyRemote jobs page HTTP {status}")
        parser = _DailyRemoteList()
        parser.feed(body.decode("utf-8", errors="replace"))
        parser.close()
        added = 0
        for item in parser.jobs:
            title = item.get("title") or ""
            href = item.get("href") or ""
            after = [x for x in item.get("after_parts") or [] if x]
            if not title or not href:
                continue
            link = urljoin(page_url, href)
            context = " ".join(after[:24])
            company = _dailyremote_company(context)
            employment = [
                label for label in ("Full Time", "Part Time", "Contract", "Freelance", "Internship")
                if re.search(r"(?<!\w)" + re.escape(label) + r"(?!\w)", context, re.I)
            ]
            countries = _country_names_from_text(context)
            record = _record(
                "DailyRemote", item["id"], title, company, context or title, link,
                date_posted=_relative_date(context),
                location=context,
                countries=countries,
                remote=True,
                employment_statuses=employment,
            )
            if record["id"] not in records:
                records[record["id"]] = record
                added += 1
        if added == 0:
            break
    if not records:
        raise ValueError("DailyRemote project-management page contained no extractable jobs")
    return list(records.values())


_AWORK_TARGET_ROLE = re.compile(
    r"\b(project manager|program manager|programme manager|delivery manager|"
    r"technical project manager|it project manager|scrum master|service manager)\b",
    re.I,
)


def _awork_page_url(base_url, page):
    base = str(base_url or "").rstrip("/")
    return base if page <= 1 else f"{base}/page-{page}"


def _awork_date(context):
    text = str(context or "")
    month_map = {
        "jan":1,"feb":2,"mar":3,"apr":4,"may":5,"mai":5,"jun":6,"iun":6,
        "jul":7,"iul":7,"aug":8,"sep":9,"sept":9,"oct":10,"nov":11,"dec":12,
    }
    match = re.search(
        r"\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Mai|Jun|Iun|Jul|Iul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{4})\b",
        text, re.I,
    )
    if not match:
        return None
    month = month_map.get(match.group(2).casefold())
    try:
        return datetime(int(match.group(3)), month, int(match.group(1)), tzinfo=timezone.utc).isoformat()
    except (TypeError, ValueError):
        return None


def _awork(base_url, max_pages=3):
    records = {}
    for page in range(1, max_pages + 1):
        page_url = _awork_page_url(base_url, page)
        status, _kind, body = _fetch(page_url, "text/html,application/xhtml+xml")
        if status != 200:
            raise RuntimeError(f"awork.ro page HTTP {status}")
        parser = _RenderedCareerJobs(r"/[^/?#]+/id-\d+")
        parser.feed(body.decode("utf-8", errors="replace"))
        parser.close()
        added = 0
        for href, item in parser.jobs.items():
            title = item.get("title") or ""
            context = item.get("context") or ""
            if not title or not _AWORK_TARGET_ROLE.search(title):
                continue
            link = urljoin(page_url, href)
            id_match = re.search(r"/id-(\d+)(?:[/?#]|$)", link)
            identity = id_match.group(1) if id_match else link.rstrip("/").rsplit("/",1)[-1]
            company_match = re.search(r"postat\s+de\s+(.+?)\s+în\s+\d{1,2}\s+[A-Za-z]+\s+\d{4}", context, re.I)
            company = company_match.group(1).strip() if company_match else "awork.ro"
            record = _record(
                "awork.ro", identity, title, company, context or title, link,
                date_posted=_awork_date(context),
                location=context,
                countries=_country_names_from_text(context) or ["Romania"],
                remote=bool(re.search(r"\b(remote|hibrid|hybrid)\b", context, re.I)),
            )
            if record["id"] not in records:
                records[record["id"]] = record
                added += 1
        if added == 0 and page >= 2:
            break
    if not records:
        raise ValueError("awork.ro bounded pages contained no target-role jobs")
    return list(records.values())


def _freelancer_api(payload):
    if not isinstance(payload, dict):
        raise ValueError("Freelancer API response must be an object")
    result = payload.get("result")
    projects = result.get("projects") if isinstance(result, dict) else None
    if not isinstance(projects, list):
        raise ValueError("Freelancer API response missing result.projects[]")
    records = []
    for item in projects:
        if not isinstance(item, dict):
            continue
        project_id = item.get("id")
        title = str(item.get("title") or "").strip()
        if not project_id or not title:
            continue
        description = str(item.get("description") or title).strip()
        seo_url = str(item.get("seo_url") or item.get("url") or "").strip()
        if seo_url.startswith(("http://","https://")):
            source_url = seo_url
        elif seo_url:
            source_url = urljoin("https://www.freelancer.com/projects/", seo_url.lstrip("/"))
        else:
            source_url = f"https://www.freelancer.com/projects/{project_id}"

        budget = item.get("budget") if isinstance(item.get("budget"), dict) else {}
        currency = item.get("currency") if isinstance(item.get("currency"), dict) else {}
        budget_parts = []
        minimum, maximum = budget.get("minimum"), budget.get("maximum")
        code = str(currency.get("code") or "").strip()
        if minimum is not None or maximum is not None:
            budget_parts.append(
                f"Budget {minimum if minimum is not None else '?'}-"
                f"{maximum if maximum is not None else '?'} {code}".strip()
            )

        skills = []
        for job in item.get("jobs") or []:
            if isinstance(job, dict) and job.get("name"):
                skills.append(str(job["name"]).strip())
        if skills:
            budget_parts.append("Skills: " + ", ".join(skills[:20]))

        project_type = str(item.get("type") or "").strip()
        employment = ["Freelance"]
        if project_type:
            employment.append(project_type)

        records.append(_record(
            "Freelancer.com",
            str(project_id),
            title,
            "Freelancer.com",
            " ".join([description] + budget_parts),
            source_url,
            date_posted=_epoch_iso(item.get("submitdate")),
            location="Remote",
            countries=[],
            remote=True,
            employment_statuses=employment,
        ))
    if not records:
        raise ValueError("Freelancer API returned no extractable active projects")
    return records


class _WordpressArchiveJobs(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = []
        self.current = None
        self.in_heading = False
        self.in_anchor = False

    def _flush(self):
        if self.current and self.current.get("href"):
            title = " ".join(self.current.get("title_parts") or []).strip()
            context = " ".join(self.current.get("context_parts") or []).strip()
            if title:
                self.jobs.append({"href": self.current["href"], "title": title, "context": context})
        self.current = None
        self.in_heading = False
        self.in_anchor = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in {"h2", "h3"}:
            self._flush()
            self.current = {"href": None, "title_parts": [], "context_parts": []}
            self.in_heading = True
        elif self.current and self.in_heading and tag == "a" and attrs.get("href"):
            self.current["href"] = attrs["href"]
            self.in_anchor = True

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text or not self.current:
            return
        if self.in_heading:
            self.current["title_parts"].append(text)
        else:
            self.current["context_parts"].append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.in_anchor:
            self.in_anchor = False
        elif tag in {"h2", "h3"} and self.in_heading:
            self.in_heading = False

    def close(self):
        super().close()
        self._flush()


def _wordpress_archive(url, provider):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"{provider} archive HTTP {status}")
    parser = _WordpressArchiveJobs()
    parser.feed(body.decode("utf-8", errors="replace"))
    parser.close()
    records = {}
    for item in parser.jobs:
        title = plain_text(item.get("title") or "")
        context = plain_text(item.get("context") or "")
        if not title:
            continue
        if re.search(
            r"Rolul este inchis|NU mai sunt locuri vacante|TOATE LOCURILE DE MUNCA VACANTE AU FOST OCUPATE",
            context, re.I,
        ):
            continue
        link = urljoin(url, item["href"])
        identity = link.rstrip("/").rsplit("/", 1)[-1]
        records[identity] = _record(
            provider, identity, title, provider, context or title, link,
            date_posted=_relative_date(context),
            location=context,
            countries=_country_names_from_text(context),
            remote=bool(re.search(r"\b(remote|hybrid|online|hibrid)\b", context, re.I)),
        )
    if not records:
        raise ValueError(f"{provider} archive contained no open extractable jobs")
    return list(records.values())


class _BrainsCategoryJobs(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = []
        self.in_heading = False
        self.current_href = None
        self.title_parts = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in {"h2","h3"}:
            self.in_heading = True
            self.current_href = None
            self.title_parts = []
        elif self.in_heading and tag == "a" and attrs.get("href"):
            self.current_href = attrs["href"]

    def handle_data(self, data):
        if self.in_heading:
            text = " ".join(str(data or "").split())
            if text:
                self.title_parts.append(text)

    def handle_endtag(self, tag):
        if tag in {"h2","h3"} and self.in_heading:
            title = " ".join(self.title_parts).strip()
            if self.current_href and title:
                self.jobs.append((self.current_href, title))
            self.in_heading = False
            self.current_href = None
            self.title_parts = []


def _brains(url, max_details=80):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"Brains Consulting jobs category HTTP {status}")
    html = body.decode("utf-8", errors="replace")
    links = _JobLinkCollector(
        r"(?:https?://www\.brainsconsulting\.ro)?/(?!category/|tag/|author/|page/|despre-noi/|servicii/|candidati/|cursuri/|blog/|contact/?$|$)[^/?#]+/?$"
    )
    links.feed(html)
    records = {}
    for href in links.links[:max_details]:
        link = urljoin(url, href)
        try:
            detail_status, _detail_kind, detail_body = _fetch(link, "text/html,application/xhtml+xml")
        except Exception:
            continue
        if detail_status != 200:
            continue
        detail = _JobDetailPage()
        detail.feed(detail_body.decode("utf-8", errors="replace"))
        title = detail.title
        context = detail.text
        if not title or not re.search(r"Brains Consulting|BRAINS CONSULTING|recruteaz", context, re.I):
            continue
        if re.search(
            r"Rolul este inchis|NU mai sunt locuri vacante|TOATE LOCURILE DE MUNCA VACANTE AU FOST OCUPATE",
            context, re.I,
        ):
            continue
        identity = link.rstrip("/").rsplit("/", 1)[-1]
        records[identity] = _record(
            "Brains Consulting", identity, title, "Brains Consulting", context or title, link,
            location=context,
            countries=_country_names_from_text(context),
            remote=bool(re.search(r"\b(remote|hybrid|online|hibrid)\b", context, re.I)),
        )
    if not records:
        raise ValueError("Brains Consulting category contained no open extractable jobs")
    return list(records.values())

class PlainText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


def plain_text(value):
    parser = PlainText()
    parser.feed(str(value or ""))
    return " ".join(" ".join(parser.parts).split())


def source_supported(name):
    return str(name or "") in PUBLIC_BOARD_SOURCES


def browser_required(name):
    return str(name or "") in BROWSER_REQUIRED_SOURCES


def _fetch(url, accept):
    request = Request(url, headers={"Accept": accept, "User-Agent": USER_AGENT})
    with urlopen(request, timeout=30) as response:
        body = response.read(MAX_BYTES + 1)
        status = getattr(response, "status", 200)
        content_type = response.headers.get("Content-Type", "")
    if len(body) > MAX_BYTES:
        raise ValueError("Public board response exceeds 12 MiB limit")
    return status, content_type, body


def _post_json(url, payload):
    data = json.dumps(payload).encode("utf-8")
    request = Request(
        url,
        data=data,
        method="POST",
        headers={"Accept":"application/json","Content-Type":"application/json","User-Agent":USER_AGENT},
    )
    with urlopen(request, timeout=30) as response:
        body=response.read(MAX_BYTES+1)
        status=getattr(response,"status",200)
    if len(body)>MAX_BYTES:
        raise ValueError("Public board response exceeds 12 MiB limit")
    if status!=200:
        raise RuntimeError(f"Public board endpoint HTTP {status}")
    return json.loads(body.decode("utf-8",errors="replace"))

def _softgarden_feed(payload, provider, feed_url):
    if not isinstance(payload, dict):
        raise ValueError("Softgarden feed must be a JSON object")
    elements = payload.get("dataFeedElement") or payload.get("itemListElement") or payload.get("jobs")
    if not isinstance(elements, list):
        raise ValueError("Softgarden feed must contain dataFeedElement[]")
    records = []
    for index, raw in enumerate(elements):
        item = raw.get("item") if isinstance(raw, dict) and isinstance(raw.get("item"), dict) else raw
        if not isinstance(item, dict):
            continue
        title = item.get("title") or item.get("name")
        url = item.get("url") or item.get("sameAs")
        identifier = item.get("identifier")
        if isinstance(identifier, dict):
            identity = identifier.get("value") or identifier.get("name")
        else:
            identity = identifier
        identity = str(identity or url or index)
        if not title or not url:
            continue

        company = provider
        hiring = item.get("hiringOrganization")
        if isinstance(hiring, dict) and hiring.get("name"):
            company = str(hiring.get("name"))

        locations = item.get("jobLocation")
        if isinstance(locations, dict):
            locations = [locations]
        locations = locations if isinstance(locations, list) else []
        location_parts = []
        countries = []
        for loc in locations:
            if not isinstance(loc, dict):
                continue
            address = loc.get("address") if isinstance(loc.get("address"), dict) else {}
            city = str(address.get("addressLocality") or "").strip()
            region = str(address.get("addressRegion") or "").strip()
            country_raw = str(address.get("addressCountry") or "").strip()
            country = None
            if country_raw:
                code = engine.COUNTRY_NAME_TO_CODE.get(country_raw.lower()) or (country_raw.upper() if len(country_raw)==2 else None)
                country = engine.COUNTRY_NAMES.get(code, country_raw) if code else country_raw
                if country not in countries:
                    countries.append(country)
            label = ", ".join(x for x in (city, region, country) if x)
            if label and label not in location_parts:
                location_parts.append(label)

        description = plain_text(item.get("description") or item.get("descriptionHtml") or "")
        job_location_type = str(item.get("jobLocationType") or "").upper()
        remote = "TELECOMMUTE" in job_location_type or bool(re.search(r"\bremote\b", " ".join(location_parts), re.I))
        records.append(_record(
            provider, identity, str(title), company, description or str(title), str(url),
            date_posted=item.get("datePosted"),
            location="; ".join(location_parts),
            countries=countries,
            remote=remote,
            employment_statuses=engine.list_values(item.get("employmentType")),
        ))
    if not records:
        raise ValueError(f"{provider} Softgarden feed contained no extractable jobs")
    return records


def _eures(payload):
    if not isinstance(payload,dict) or not isinstance(payload.get("jvs"),list):
        raise ValueError("EURES response must contain jvs[]")
    records=[]
    for item in payload["jvs"]:
        if not isinstance(item,dict) or not item.get("id") or not item.get("title"):
            continue
        employer=item.get("employer") if isinstance(item.get("employer"),dict) else {}
        location_map=item.get("locationMap") if isinstance(item.get("locationMap"),dict) else {}
        codes=[str(code).upper() for code in location_map if str(code).upper() in engine.COUNTRY_NAMES]
        countries=[engine.COUNTRY_NAMES[code] for code in codes]
        description=item.get("description")
        translations=item.get("translations") if isinstance(item.get("translations"),dict) else {}
        en=translations.get("en") if isinstance(translations.get("en"),dict) else {}
        description=description or en.get("description") or item.get("title")
        title=en.get("title") or item.get("title")
        records.append(_record(
            "EURES",item["id"],title,employer.get("name") or "EURES",description,
            f"https://europa.eu/eures/portal/jv-se/jv-details/{item['id']}?lang=en",
            date_posted=_epoch_iso(item.get("creationDate")),
            location=", ".join(countries),countries=countries,remote=False,
            employment_statuses=item.get("positionScheduleCodes") or [],
        ))
    return records

def _country_names_from_text(value):
    text = str(value or "")
    names = []
    for name in engine.COUNTRY_NAME_TO_CODE:
        if re.search(r"(?<!\w)" + re.escape(name) + r"(?!\w)", text, re.I):
            canonical = engine.COUNTRY_NAMES.get(engine.COUNTRY_NAME_TO_CODE[name], name)
            if canonical not in names:
                names.append(canonical)
    return names


def _epoch_iso(value):
    try:
        raw = float(value)
        if raw > 100_000_000_000:
            raw /= 1000.0
        return datetime.fromtimestamp(raw, tz=timezone.utc).isoformat()
    except (TypeError, ValueError, OSError):
        return None


def _pangian_feed(body, url):
    records = _rss(body, "Pangian", url)
    if not records:
        raise ValueError("Pangian feed contained no current job records; outage/empty state is not authoritative")
    return records


def _rss_date(value):
    if not value:
        return None
    try:
        return parsedate_to_datetime(value).astimezone(timezone.utc).isoformat()
    except (TypeError, ValueError, OverflowError):
        return str(value)


def _record(provider, identity, title, company, description, url, *,
            date_posted=None, location="", countries=None, remote=False,
            employment_statuses=None):
    title = plain_text(title)
    company = plain_text(company) or provider
    description = plain_text(description) or title
    url = str(url or "").strip()
    if not title or not url:
        raise ValueError(f"Malformed {provider} listing: missing title/url")
    countries = list(dict.fromkeys(countries or []))
    return {
        "id": f"{re.sub(r'[^a-z0-9]+','-',provider.casefold()).strip('-')}:{identity}",
        "job_title": title,
        "company": company,
        "description": description[:100000],
        "date_posted": date_posted,
        "remote": bool(remote),
        "work_arrangement": "remote" if remote else "",
        "countries": countries,
        "location": plain_text(location) or ("Worldwide" if remote else ""),
        "employment_statuses": engine.list_values(employment_statuses),
        "source_url": url,
        "sources": [{"provider": provider}],
    }


def _remoteok(payload):
    records = []
    if not isinstance(payload, list):
        raise ValueError("Remote OK response must be an array")
    for item in payload:
        if not isinstance(item, dict) or not item.get("id") or not item.get("position") or not item.get("url"):
            continue
        location = item.get("location") or "Worldwide"
        record = _record(
            "Remote OK", item["id"], item["position"], item.get("company"),
            item.get("description"), item.get("url") or item.get("apply_url"),
            date_posted=item.get("date"), location=location,
            countries=_country_names_from_text(location), remote=True,
            employment_statuses=item.get("tags") or [],
        )
        record["_jscc_field_provenance"] = {
            "title": "PUBLIC_API_FIELD",
            **({"description": "PUBLIC_API_FIELD"} if item.get("description") else {}),
            **({"location": "PUBLIC_API_FIELD"} if item.get("location") else {}),
            **({"date_posted": "PUBLIC_API_FIELD"} if item.get("date") else {}),
        }
        records.append(record)
    return records


def _himalayas(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("jobs"), list):
        raise ValueError("Himalayas response must contain jobs[]")
    records = []
    for item in payload["jobs"]:
        if not isinstance(item, dict):
            continue
        url = item.get("applicationLink") or item.get("guid")
        identity = item.get("guid") or url or item.get("title")
        restrictions = item.get("locationRestrictions") or []
        records.append(_record(
            "Himalayas", identity, item.get("title"), item.get("companyName"),
            item.get("description") or item.get("excerpt"), url,
            date_posted=_epoch_iso(item.get("pubDate")),
            location=", ".join(map(str, restrictions)) or "Worldwide",
            countries=[str(x) for x in restrictions if str(x).strip()],
            remote=True, employment_statuses=item.get("employmentType"),
        ))
    return records


def _workingnomads(payload):
    if not isinstance(payload, list):
        raise ValueError("Working Nomads response must be an array")
    records = []
    for item in payload:
        if not isinstance(item, dict) or not item.get("url"):
            continue
        identity = re.sub(r"\D", "", str(item.get("url"))) or str(item.get("url"))
        location = item.get("location") or "Remote"
        records.append(_record(
            "Working Nomads", identity, item.get("title"), item.get("company_name"),
            item.get("description"), item.get("url"),
            date_posted=item.get("pub_date"), location=location,
            countries=_country_names_from_text(location), remote=True,
            employment_statuses=item.get("category_name"),
        ))
    return records


def _jobgether(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("jobs"), list):
        raise ValueError("Jobgether response must contain jobs[]")
    records = []
    for item in payload["jobs"]:
        if not isinstance(item, dict):
            continue
        remote_text = str(item.get("remote") or "")
        is_remote = "remote" in remote_text.casefold()
        location = item.get("location") or remote_text
        records.append(_record(
            "Jobgether", item.get("id") or item.get("url"), item.get("title"),
            item.get("company"), item.get("description") or item.get("title"), item.get("url"),
            date_posted=item.get("postedAt"), location=location,
            countries=_country_names_from_text(location), remote=is_remote,
            employment_statuses=item.get("contractType"),
        ))
    return records


def _landingjobs(payload):
    if not isinstance(payload, list):
        raise ValueError("Landing.Jobs response must be an array")
    records = []
    for item in payload:
        if not isinstance(item, dict) or not item.get("id"):
            continue
        title = item.get("title") or item.get("job_title")
        if not title:
            continue
        country = item.get("country_name") or item.get("country_code") or ""
        city = item.get("city") or ""
        location = ", ".join(x for x in (city, country) if x)
        remote = bool(item.get("remote") or item.get("work_from_home"))
        url = item.get("url") or item.get("application_url") or f"https://landing.jobs/jobs/{item['id']}"
        records.append(_record(
            "Landing.Jobs", item["id"], title,
            item.get("company_name") or item.get("company") or "Landing.Jobs",
            item.get("role_description") or item.get("description") or title, url,
            date_posted=item.get("published_at") or item.get("created_at"),
            location=location or ("Worldwide" if remote else ""),
            countries=[country] if country else [], remote=remote,
            employment_statuses=item.get("type"),
        ))
    return records


def _rss_text(element, names):
    for name in names:
        direct = element.find(name)
        if direct is not None and direct.text:
            return direct.text
        for child in list(element):
            if child.tag.rsplit("}", 1)[-1] == name and child.text:
                return child.text
    return None


def _sanitize_xml_entities(payload):
    text = payload.decode("utf-8", errors="replace") if isinstance(payload, (bytes, bytearray)) else str(payload)
    allowed = {"amp", "lt", "gt", "quot", "apos"}
    def replace(match):
        name = match.group(1)
        if name in allowed:
            return match.group(0)
        value = html5.get(name + ";")
        if value is None:
            return " "
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return re.sub(r"&([A-Za-z][A-Za-z0-9]+);", replace, text)


def _rss(payload, provider, feed_url):
    try:
        root = ET.fromstring(_sanitize_xml_entities(payload))
    except ET.ParseError as exc:
        raise ValueError(f"{provider} RSS/XML parse error: {exc}") from exc
    entries = [x for x in root.iter() if x.tag.rsplit("}", 1)[-1] in {"item", "entry"}]
    records = []
    for index, item in enumerate(entries):
        title = (_rss_text(item, ["title"]) or "").strip()
        link = (_rss_text(item, ["link"]) or "").strip()
        if not link:
            for child in list(item):
                if child.tag.rsplit("}", 1)[-1] == "link" and child.attrib.get("href"):
                    link = str(child.attrib["href"]).strip()
                    break
        if not title or not link:
            continue
        description = _rss_text(item, ["description", "summary", "content"]) or title
        company = _rss_text(item, ["company", "companyName", "author"]) or provider
        location = _rss_text(item, ["location", "locationRestriction", "city", "country"]) or "Remote"
        date = _rss_text(item, ["pubDate", "published", "updated"])
        identity = _rss_text(item, ["guid", "id"]) or link or str(index)
        try:
            records.append(_record(
                provider, identity, title, company, description, urljoin(feed_url, link),
                date_posted=_rss_date(date), location=location,
                countries=_country_names_from_text(location), remote=True,
            ))
        except ValueError:
            # One malformed feed item must not invalidate an otherwise usable public feed.
            continue
    return records


class _EuCareersTable(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows = []
        self.headers = []
        self.header_parts = None
        self.in_row = False
        self.in_cell = False
        self.cell_parts = []
        self.cell_link = None
        self.cells = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "tr":
            self.in_row = True
            self.cells = []
        elif self.in_row and tag == "th":
            self.header_parts = []
        elif self.in_row and tag == "td":
            self.in_cell = True
            self.cell_parts = []
            self.cell_link = None
        elif self.in_cell and tag == "a" and attrs.get("href") and self.cell_link is None:
            self.cell_link = attrs["href"]

    def handle_data(self, data):
        if self.header_parts is not None:
            self.header_parts.append(data)
        elif self.in_cell:
            self.cell_parts.append(data)

    def handle_endtag(self, tag):
        if tag == "th" and self.header_parts is not None:
            self.headers.append(" ".join(" ".join(self.header_parts).split()).casefold())
            self.header_parts = None
        elif tag == "td" and self.in_cell:
            self.cells.append((" ".join(" ".join(self.cell_parts).split()), self.cell_link))
            self.in_cell = False
        elif tag == "tr" and self.in_row:
            if len(self.cells) >= 7:
                self.rows.append(self.cells)
            self.in_row = False


def _eu_date(value):
    value = str(value or "").strip().split(" - ", 1)[0]
    try:
        return datetime.strptime(value, "%d/%m/%Y").replace(tzinfo=timezone.utc).isoformat()
    except ValueError:
        return None


def _eu_careers(base_url):
    records = {}
    alternate = base_url == "https://eu-careers.europa.eu/en/temporary-agents-other-institutions-vacancies"
    client = PublicClient(time.monotonic() + 30) if alternate else None
    for page in range(10):
        sep = "&" if "?" in base_url else "?"
        url = f"{base_url}{sep}order=created&sort=desc&page={page}"
        if alternate:
            final, html = client.get(url)
            if final != url:
                raise ValueError("EU Careers unexpected vacancy listing redirect")
        else:
            status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
            if status != 200:
                raise HTTPError(url, status, f"EU Careers public vacancy page HTTP {status}", {}, None)
            html = body.decode("utf-8", errors="replace")
        parser = _EuCareersTable()
        parser.feed(html)
        if alternate and parser.headers != ["title", "contract type", "grade", "institution/eu body", "location(s)", "deadline", "post date"]:
            raise ValueError("EU Careers unverified alternate table headings")
        if not parser.rows:
            if alternate and page == 0:
                raise ValueError("EU Careers alternate vacancy list has no verified rows")
            break
        added = 0
        for cells in parser.rows:
            title, href = cells[0]
            if not title or not href:
                continue
            domains = "" if alternate else cells[1][0]
            contract = cells[1][0] if alternate else ""
            grade = cells[2][0]
            institution = cells[3][0] or "EU Careers / EPSO"
            location = cells[4][0]
            published = cells[6 if alternate else 5][0]
            deadline = cells[5 if alternate else 6][0]
            link = urljoin(base_url, href)
            if alternate:
                parts = urlsplit(link)
                if (parts.scheme != "https" or parts.netloc != "eu-careers.europa.eu"
                        or parts.query or parts.fragment
                        or not re.fullmatch(r"/en/job-opportunities/[^/]+/[^/]+/?", parts.path)):
                    continue
                if _eu_date(published) is None or _eu_date(deadline) is None:
                    raise ValueError("EU Careers unverified vacancy dates")
            identity = link.rstrip("/").rsplit("/", 1)[-1] or link
            record = _record(
                "EU Careers / EPSO", identity, title, institution,
                (f"Contract: {contract}. Grade: {grade}. Deadline: {deadline}." if alternate
                 else f"Domains: {domains}. Grade: {grade}. Deadline: {deadline}."),
                link, date_posted=_eu_date(published), location=location,
                countries=_country_names_from_text(location), remote=False,
                employment_statuses=[contract] if contract else ([grade] if grade else []),
            )
            records[record["id"]] = record
            added += 1
        if added == 0:
            if alternate and page == 0:
                raise ValueError("EU Careers alternate list contains no trusted vacancies")
            break
    return list(records.values())


class _RemoteCoList(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = {}
        self.anchor = None
        self.anchor_parts = []
        self.heading = None
        self.heading_parts = []
        self.last_job = None
        self.recent = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        href = attrs.get("href")
        if tag == "a" and href and "/job-details/" in href:
            self.anchor = href
            self.anchor_parts = []
        if tag in {"h4", "h5"}:
            self.heading = tag
            self.heading_parts = []

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text:
            return
        self.recent.append(text)
        self.recent = self.recent[-12:]
        if self.anchor is not None:
            self.anchor_parts.append(text)
        if self.heading is not None:
            self.heading_parts.append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.anchor is not None:
            title = " ".join(self.anchor_parts).strip()
            if title:
                context = " ".join(self.recent[-8:])
                self.jobs.setdefault(self.anchor, {"title": title, "company": None, "context": context})
                self.last_job = self.anchor
            self.anchor = None
            self.anchor_parts = []
        if tag == self.heading:
            value = " ".join(self.heading_parts).strip()
            if self.last_job and value and not self.jobs[self.last_job]["company"]:
                self.jobs[self.last_job]["company"] = value
            self.heading = None
            self.heading_parts = []


def _relative_date(text):
    now = datetime.now(timezone.utc)
    value = str(text or "")
    if re.search(r"\bToday\b", value, re.I):
        return now.isoformat()
    if re.search(r"\bYesterday\b", value, re.I):
        return (now.replace(hour=12, minute=0, second=0, microsecond=0) - timedelta(days=1)).isoformat()
    match = re.search(r"\b(\d+)\s+hours?\s+ago\b", value, re.I)
    if match:
        return (now - timedelta(hours=int(match.group(1)))).isoformat()
    match = re.search(r"\b(\d+)\s+days?\s+ago\b", value, re.I)
    if match:
        return (now - timedelta(days=int(match.group(1)))).isoformat()
    match = re.search(r"\b(\d+)\s+weeks?\s+ago\b", value, re.I)
    if match:
        return (now - timedelta(weeks=int(match.group(1)))).isoformat()
    return None


def _remote_co(url):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"Remote.co public jobs page HTTP {status}")
    parser = _RemoteCoList()
    parser.feed(body.decode("utf-8", errors="replace"))
    records = []
    for href, item in parser.jobs.items():
        title = item.get("title")
        if not title:
            continue
        link = urljoin(url, href)
        identity = href.rstrip("/").rsplit("/", 1)[-1]
        records.append(_record(
            "Remote.co", identity, title, item.get("company") or "Remote.co",
            item.get("context") or title, link,
            date_posted=_relative_date(item.get("context")), location="Remote",
            remote=True,
        ))
    return records


def _remotive(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("jobs"), list):
        raise ValueError("Remotive response must contain jobs[]")
    records = []
    for item in payload["jobs"]:
        if not isinstance(item, dict):
            continue
        location = item.get("candidate_required_location") or "Remote"
        identity = item.get("id") or item.get("url")
        if not identity or not item.get("title") or not item.get("url"):
            continue
        records.append(_record(
            "Remotive", identity, item.get("title"),
            item.get("company_name") or "Remotive",
            item.get("description") or item.get("title"), item.get("url"),
            date_posted=item.get("publication_date"), location=location,
            countries=_country_names_from_text(location), remote=True,
            employment_statuses=item.get("job_type"),
        ))
    return records



def _landing_jobs_api(base_url):
    records = {}
    roots = [str(base_url or "").rstrip("/")]
    if not roots[0].endswith(".json"):
        roots.append(roots[0] + ".json")
    selected_root = None

    for offset in range(0, 201, 50):
        body = None
        last_error = None
        candidates = [selected_root] if selected_root else roots
        for root in candidates:
            if not root:
                continue
            sep = "&" if "?" in root else "?"
            try:
                status, _kind, candidate_body = _fetch(
                    f"{root}{sep}limit=50&offset={offset}",
                    "application/json",
                )
            except Exception as exc:
                last_error = exc
                continue
            if status == 200:
                selected_root = root
                body = candidate_body
                break
            last_error = RuntimeError(f"Landing.Jobs public API HTTP {status}")
        if body is None:
            if last_error:
                raise last_error
            raise RuntimeError("Landing.Jobs public API unavailable")

        payload = json.loads(body.decode("utf-8", errors="replace"))
        page = _landingjobs(payload)
        for record in page:
            records[record["id"]] = record
        if not isinstance(payload, list) or len(payload) < 50:
            break
    return list(records.values())


class _EuRemoteJobsList(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = {}
        self.anchor = None
        self.anchor_parts = []
        self.current_href = None
        self.context_parts = []

    def _flush_context(self):
        if self.current_href and self.current_href in self.jobs:
            self.jobs[self.current_href]["context"] = " ".join(self.context_parts[-24:])
        self.context_parts = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        href = attrs.get("href")
        if tag == "a" and href and re.search(r"/job/[^/?#]+", href):
            self._flush_context()
            self.anchor = href
            self.current_href = href
            self.anchor_parts = []

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text:
            return
        if self.anchor is not None:
            self.anchor_parts.append(text)
        if self.current_href:
            self.context_parts.append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.anchor is not None:
            title = " ".join(self.anchor_parts).strip()
            if title and title.casefold() not in {"apply", "read more", "view job"}:
                self.jobs.setdefault(self.anchor, {"title": title, "context": ""})
            self.anchor = None
            self.anchor_parts = []

    def close(self):
        super().close()
        self._flush_context()


def _eu_remote_jobs(base_url, feed_url):
    # Prefer the site's feed when it contains usable items. Some edge/CDN paths
    # return 202 while still carrying a feed body, so status alone is not failure.
    try:
        status, _kind, body = _fetch(
            feed_url,
            "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
        )
        if status in {200, 202}:
            try:
                records = _rss(body, "EU Remote Jobs", feed_url)
            except ValueError:
                records = []
            if records:
                return records
    except Exception:
        pass

    status, _kind, body = _fetch(base_url, "text/html,application/xhtml+xml")
    if status not in {200, 202}:
        raise RuntimeError(f"EU Remote Jobs public page HTTP {status}")
    parser = _EuRemoteJobsList()
    parser.feed(body.decode("utf-8", errors="replace"))
    parser.close()
    records = []
    for href, item in parser.jobs.items():
        title = item.get("title")
        if not title:
            continue
        context = item.get("context") or title
        link = urljoin(base_url, href)
        identity = link.rstrip("/").rsplit("/", 1)[-1] or link
        records.append(_record(
            "EU Remote Jobs", identity, title, "EU Remote Jobs", context, link,
            date_posted=_relative_date(context),
            location="Europe", countries=[], remote=True,
        ))
    if not records:
        raise ValueError("EU Remote Jobs page contained no extractable job links")
    return records


class _SoftServeJobs(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = {}
        self.current_href = None
        self.title_parts = []
        self.context_parts = []
        self.in_anchor = False

    def _flush(self):
        if self.current_href:
            title = " ".join(self.title_parts).strip()
            context = " ".join(self.context_parts[-16:]).strip()
            if title:
                self.jobs[self.current_href] = {"title": title, "context": context}
        self.current_href = None
        self.title_parts = []
        self.context_parts = []
        self.in_anchor = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        href = attrs.get("href") or ""
        if tag == "a" and re.search(r"/en-us/vacancies/[^/?#]+-\d+/?(?:[?#].*)?$", href):
            self._flush()
            self.current_href = href
            self.in_anchor = True

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text or not self.current_href:
            return
        if self.in_anchor:
            self.title_parts.append(text)
        else:
            self.context_parts.append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.in_anchor:
            self.in_anchor = False

    def close(self):
        super().close()
        self._flush()


def _softserve_page_url(base_url, page):
    base = str(base_url or "").rstrip("/")
    return base if page == 1 else f"{base}/page-{page}"


def _softserve(base_url, max_pages=10, max_seconds=30):
    deadline = time.monotonic() + max_seconds
    client = PublicClient(deadline)
    records = {}
    for page_no in range(1, max_pages + 1):
        final_url, html = client.get(_softserve_page_url(base_url, page_no))
        parser = _SoftServeJobs()
        parser.feed(html)
        parser.close()
        added = 0
        for href, item in parser.jobs.items():
            title = item.get("title") or ""
            context = item.get("context") or ""
            if not title:
                continue
            link = urljoin(final_url, href)
            identity = link.rstrip("/").rsplit("/", 1)[-1]
            record = _record(
                "SoftServe", identity, title, "SoftServe", context or title, link,
                location=context, countries=_country_names_from_text(context),
                remote=bool(re.search(r"\bremote\b", context, re.I)),
            )
            if record["id"] not in records:
                records[record["id"]] = record
                added += 1
        if added == 0:
            break
    if not records:
        raise ValueError("SoftServe Romania page contained no extractable job links")
    return list(records.values())


class _EpamJobs(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = {}
        self.current_href = None
        self.title_parts = []
        self.context_parts = []
        self.in_anchor = False

    def _flush(self):
        if self.current_href:
            title = " ".join(self.title_parts).strip()
            context = " ".join(self.context_parts[-20:]).strip()
            if title:
                self.jobs[self.current_href] = {"title": title, "context": context}
        self.current_href = None
        self.title_parts = []
        self.context_parts = []
        self.in_anchor = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        href = attrs.get("href") or ""
        if tag == "a" and re.search(r"/en/vacancy/[^?#]+", href):
            self._flush()
            self.current_href = href
            self.in_anchor = True

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text or not self.current_href:
            return
        if self.in_anchor:
            self.title_parts.append(text)
        else:
            self.context_parts.append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.in_anchor:
            self.in_anchor = False

    def close(self):
        super().close()
        self._flush()


class _EpamNextData(HTMLParser):
    """Read the first-party, server-rendered EPAM Next.js jobs listing."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.in_next_data = False
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag == "script" and dict(attrs).get("id") == "__NEXT_DATA__":
            self.in_next_data = True

    def handle_data(self, data):
        if self.in_next_data:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == "script":
            self.in_next_data = False


def _epam_embedded(html, base_url, diagnostics=None):
    parser = _EpamNextData()
    parser.feed(html)
    if not parser.parts:
        return None
    payload = json.loads("".join(parser.parts))
    props = (payload.get("props") or {}).get("pageProps") or {}
    listing = props.get("jobs")
    if not isinstance(listing, dict) or not isinstance(listing.get("jobs"), list):
        raise ValueError("EPAM Next.js public listing missing jobs array")
    jobs = listing["jobs"]
    records = {}
    rejected = 0
    for raw in jobs:
        if not isinstance(raw, dict):
            rejected += 1
            continue
        if raw.get("is_hidden") is True or raw.get("is_expired") is True:
            continue
        title = str(raw.get("name") or "").strip()
        identity = str(raw.get("unique_id") or raw.get("uid") or "").strip()
        seo = raw.get("seo")
        relative = seo.get("url") if isinstance(seo, dict) else ""
        if not (title and identity and isinstance(relative, str)
                and relative.startswith("/en/vacancy/")
                and not relative.startswith("//")
                and not any(ch in relative for ch in ("?", "#", "\\", "\r", "\n"))):
            rejected += 1
            continue
        link = urljoin(base_url, relative)
        if not link.startswith("https://careers.epam.com/en/vacancy/"):
            rejected += 1
            continue
        countries = [
            str(item.get("name") or "").strip()
            for item in (raw.get("country") or [])
            if isinstance(item, dict) and str(item.get("name") or "").strip()
        ] if isinstance(raw.get("country"), list) else []
        city = str(raw.get("city") or "").strip()
        remote = str(raw.get("vacancy_type") or "").casefold() == "remote"
        description = plain_text(raw.get("description") or "")
        if not description:
            rejected += 1
            continue
        record = _record(
            "EPAM", identity, title, "EPAM", description, link,
            location=city, countries=countries, remote=remote,
        )
        record["_jscc_field_provenance"] = {"title":"ATS_FIELD","description":"ATS_FIELD", **({"location":"ATS_FIELD"} if city else {})}
        records[record["id"]] = record
    if diagnostics is not None:
        diagnostics["invalid_postings"] = rejected
    if not records and not (not jobs and listing.get("total") == 0):
        raise ValueError("EPAM Next.js public listing had no valid extractable jobs")
    return list(records.values())


def _epam(url, max_seconds=20, diagnostics=None):
    deadline = time.monotonic() + max_seconds
    client = PublicClient(deadline)
    final_url, html = client.get(url)
    embedded = _epam_embedded(html, final_url, diagnostics)
    if embedded is not None:
        return embedded
    # Keep the legacy rendered route only when the official server does not
    # expose Next.js listing data. Browser safety/robots gates are unchanged.
    final_url, rendered_html, _meta = browser.render(url, deadline, client)
    parser = _EpamJobs()
    parser.feed(rendered_html)
    parser.close()
    records = {}
    for href, item in parser.jobs.items():
        title = item.get("title") or ""
        context = item.get("context") or ""
        if not title:
            continue
        link = urljoin(final_url, href)
        identity = link.rstrip("/").rsplit("/", 1)[-1]
        record = _record(
            "EPAM", identity, title, "EPAM", context or title, link,
            location=context, countries=_country_names_from_text(context),
            remote=bool(re.search(r"\bremote\b", context, re.I)),
        )
        records[record["id"]] = record
    if not records:
        raise ValueError("EPAM rendered Romania page contained no extractable job links")
    return list(records.values())


class _SocGenJobs(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = {}
        self.current_href = None
        self.anchor_parts = []
        self.context_parts = []
        self.in_anchor = False

    def _flush(self):
        if self.current_href:
            title = " ".join(self.anchor_parts).strip()
            context = " ".join(self.context_parts[-20:]).strip()
            if title:
                self.jobs[self.current_href] = {"title": title, "context": context}
        self.current_href = None
        self.anchor_parts = []
        self.context_parts = []
        self.in_anchor = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        href = attrs.get("href") or ""
        if tag == "a" and re.search(r"/en/job-offers/[^?#]+", href):
            self._flush()
            self.current_href = href
            self.in_anchor = True

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text or not self.current_href:
            return
        if self.in_anchor:
            self.anchor_parts.append(text)
        else:
            self.context_parts.append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.in_anchor:
            self.in_anchor = False

    def close(self):
        super().close()
        self._flush()


def _socgen(url, max_seconds=30, diagnostics=None):
    deadline = time.monotonic() + max_seconds
    client = PublicClient(deadline)
    final_url, html = client.get(url)
    parser = _SocGenJobs()
    parser.feed(html)
    parser.close()
    records = {}
    rejected = 0
    for href, item in parser.jobs.items():
        title = item.get("title") or ""
        context = item.get("context") or ""
        if not title:
            continue
        link = urljoin(final_url, href)
        identity = link.rstrip("/").rsplit("/", 1)[-1]
        countries = _country_names_from_text(context)
        location = context
        try:
            record = _record(
                "Societe Generale", identity, title, "Societe Generale",
                context or title, link,
                location=location, countries=countries,
                remote=bool(re.search(r"\b(remote|hybrid|telework)\b", context, re.I)),
            )
        except ValueError:
            # An individual invalid posting must not discard other valid jobs.
            # Record the loss for the parent CollectionResult partial outcome.
            rejected += 1
            continue
        records[record["id"]] = record
    if diagnostics is not None:
        diagnostics["invalid_postings"] = rejected
    if not records:
        raise ValueError("Societe Generale all-jobs page contained no extractable job links")
    return list(records.values())


class _EuroBrusselsList(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = {}
        self.current_href = None
        self.current_title = []
        self.current_parts = []
        self.in_job_anchor = False

    def _flush(self):
        if self.current_href:
            title = " ".join(self.current_title).strip()
            parts = [" ".join(str(x).split()) for x in self.current_parts if " ".join(str(x).split())]
            if title:
                self.jobs[self.current_href] = {"title": title, "parts": parts}
        self.current_href = None
        self.current_title = []
        self.current_parts = []
        self.in_job_anchor = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        href = attrs.get("href")
        if tag == "a" and href and re.search(r"/job_display/\d+/", href):
            self._flush()
            self.current_href = href
            self.current_title = []
            self.current_parts = []
            self.in_job_anchor = True

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text or not self.current_href:
            return
        if self.in_job_anchor:
            self.current_title.append(text)
        else:
            self.current_parts.append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.in_job_anchor:
            self.in_job_anchor = False

    def close(self):
        super().close()
        self._flush()


def _eurobrussels(url):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"EuroBrussels jobs page HTTP {status}")
    parser = _EuroBrusselsList()
    parser.feed(body.decode("utf-8", errors="replace"))
    parser.close()
    records = []
    for href, item in parser.jobs.items():
        title = item.get("title") or ""
        parts = item.get("parts") or []
        if not title:
            continue
        context = " ".join(parts[:24])
        company = parts[0] if parts else "EuroBrussels"
        location = parts[1] if len(parts) > 1 else ""
        link = urljoin(url, href)
        identity_match = re.search(r"/job_display/(\d+)/", link)
        identity = identity_match.group(1) if identity_match else link.rstrip("/").rsplit("/", 1)[-1]
        records.append(_record(
            "EuroBrussels", identity, title, company, context or title, link,
            date_posted=_relative_date(context),
            location=location,
            countries=_country_names_from_text(location),
            remote=bool(re.search(r"\bremote\b", context, re.I)),
        ))
    if not records:
        raise ValueError("EuroBrussels page contained no extractable job listings")
    return records


class _NextVenturesJobs(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = []
        self.current = None
        self.in_heading = False
        self.heading_parts = []
        self.heading_links = set()
        self.anchor_href = None

    def _flush(self):
        if self.current and self.current.get("ref") and self.current.get("title"):
            self.jobs.append(self.current)
        self.current = None
        self.in_heading = False
        self.heading_parts = []
        self.heading_links = set()

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.anchor_href = dict(attrs).get("href")
            if self.in_heading and self.anchor_href:
                self.heading_links.add(self.anchor_href)
        if tag in {"h2","h3","h4","h5"} and self.current:
            self.in_heading = True
            self.heading_parts = []
            self.heading_links = {self.anchor_href} if self.anchor_href else set()

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text:
            return
        match = re.search(r"\bRef\s*:\s*#?\s*(\d+)\b", text, re.I)
        if match:
            self._flush()
            self.current = {"ref": match.group(1), "title": "", "context": []}
            return
        if not self.current:
            return
        if self.in_heading:
            self.heading_parts.append(text)
        else:
            self.current["context"].append(text)

    def handle_endtag(self, tag):
        if tag in {"h2","h3","h4","h5"} and self.in_heading:
            title = " ".join(self.heading_parts).strip()
            if title:
                self.current["title"] = title
                self.current["heading_links"] = list(self.heading_links)
            self.in_heading = False
            self.heading_parts = []
            self.heading_links = set()
        if tag == "a":
            self.anchor_href = None

    def close(self):
        super().close()
        self._flush()


def _nextventures_detail_url(item, listing_url):
    """Use only the actual same-origin job-heading hyperlink, never guess a slug."""
    candidates = set()
    for href in item.get("heading_links") or []:
        try:
            link = urljoin(listing_url, href)
            p = urlsplit(link)
            if (p.scheme == "https" and p.hostname == urlsplit(listing_url).hostname == "next-ventures.com"
                    and not p.username and not p.password and not p.port
                    and not p.query and not p.fragment
                    and re.fullmatch(r"/jobs/[a-z0-9]+(?:-[a-z0-9]+)*/?", p.path)
                    and p.path.rstrip("/").rsplit("/", 1)[-1] not in {"category","type","location","locations","search","page"}):
                candidates.add(link)
        except (ValueError, TypeError):
            continue
    return next(iter(candidates)) if len(candidates) == 1 else None


def _nextventures(url):
    status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"Next Ventures jobs page HTTP {status}")
    parser = _NextVenturesJobs()
    parser.feed(body.decode("utf-8", errors="replace"))
    parser.close()
    if not parser.jobs and url == "https://next-ventures.com/jobs/":
        # Public search form route; one bounded fallback, not an access bypass.
        status, _kind, body = _fetch(url + "?cmd=submit", "text/html,application/xhtml+xml")
        if status != 200:
            raise HTTPError(url, status, f"Next Ventures search HTTP {status}", {}, None)
        parser = _NextVenturesJobs()
        parser.feed(body.decode("utf-8", errors="replace"))
        parser.close()
    records = []
    for item in parser.jobs:
        ref = item["ref"]
        title = item["title"]
        context = " ".join(item.get("context") or [])
        countries = _country_names_from_text(context)
        employment = []
        for label in ("Contract","Permanent","Temporary","Freelance"):
            if re.search(r"(?<!\w)" + re.escape(label) + r"(?!\w)", context, re.I):
                employment.append(label)
        records.append(_record(
            "Next Ventures", ref, title, "Next Ventures", context or title,
            _nextventures_detail_url(item, url) or f"{url}#ref-{ref}",
            location=context,
            countries=countries,
            remote=bool(re.search(r"\bremote\b", context, re.I)),
            employment_statuses=employment,
        ))
    if not records:
        raise ValueError("Next Ventures jobs page contained no extractable Ref listings")
    return records


class _AtosJobsTable(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows = []
        self.in_row = False
        self.in_cell = False
        self.cells = []
        self.parts = []
        self.job_href = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "tr":
            self.in_row = True
            self.cells = []
            self.job_href = None
        elif self.in_row and tag == "td":
            self.in_cell = True
            self.parts = []
        elif self.in_row and tag == "a" and attrs.get("href") and "/job/" in attrs["href"] and self.job_href is None:
            self.job_href = attrs["href"]

    def handle_data(self, data):
        if self.in_cell:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == "td" and self.in_cell:
            self.cells.append(" ".join(" ".join(self.parts).split()))
            self.in_cell = False
        elif tag == "tr" and self.in_row:
            if self.job_href and self.cells:
                self.rows.append((self.job_href, list(self.cells)))
            self.in_row = False


def _atos_date(value):
    text = " ".join(str(value or "").split())
    for fmt in ("%b %d, %Y", "%d %b %Y", "%Y-%m-%d"):
        try:
            return datetime.strptime(text, fmt).replace(tzinfo=timezone.utc).isoformat()
        except ValueError:
            continue
    return None


class _RmkJobLinks(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = {}
        self.anchor = None
        self.anchor_parts = []
        self.current_href = None
        self.context_parts = []

    def _flush_context(self):
        if self.current_href and self.current_href in self.jobs:
            self.jobs[self.current_href]["context"] = " ".join(self.context_parts[-24:])
        self.context_parts = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        href = attrs.get("href")
        if tag == "a" and href and "/job/" in href:
            self._flush_context()
            self.anchor = href
            self.current_href = href
            self.anchor_parts = []

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text:
            return
        if self.anchor is not None:
            self.anchor_parts.append(text)
        if self.current_href:
            self.context_parts.append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.anchor is not None:
            title = " ".join(self.anchor_parts).strip()
            if title:
                self.jobs.setdefault(self.anchor, {"title": title, "context": ""})
            self.anchor = None
            self.anchor_parts = []

    def close(self):
        super().close()
        self._flush_context()


def _rmk_page_url(base_url, startrow):
    base = str(base_url or "").split("?", 1)[0]
    if startrow:
        base = base.rstrip("/") + f"/{startrow}/"
    sep = "&" if "?" in base else "?"
    return f"{base}{sep}q=&sortColumn=referencedate&sortDirection=desc"


def _rmk_records_from_html(html, base_url, provider, company):
    parser = _AtosJobsTable()
    parser.feed(html)
    link_parser = _RmkJobLinks()
    link_parser.feed(html)
    link_parser.close()

    candidates = []
    for href, cells in parser.rows:
        candidates.append((
            href,
            cells[0] if cells else "",
            cells[1] if len(cells) > 1 else "",
            cells[2] if len(cells) > 2 else "",
        ))
    if not candidates:
        for href, item in link_parser.jobs.items():
            context = item.get("context") or ""
            date_match = re.search(
                r"\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},\s+\d{4}\b",
                context,
                re.I,
            )
            candidates.append((
                href,
                item.get("title") or "",
                context,
                date_match.group(0) if date_match else "",
            ))

    records = {}
    for href, title, location, published in candidates:
        if not title or not href:
            continue
        link = urljoin(base_url, href)
        identity = link.rstrip("/").rsplit("/", 1)[-1] or link
        countries = _country_names_from_text(location)
        if not countries:
            match = re.search(r"(?:,|\s)\s*([A-Z]{2})(?:\b|$)", location)
            if match and match.group(1) in engine.COUNTRY_NAMES:
                countries = [engine.COUNTRY_NAMES[match.group(1)]]
        record = _record(
            provider, identity, title, company, title, link,
            date_posted=_atos_date(published), location=location,
            countries=countries,
            remote=bool(re.search(r"\bremote\b", f"{title} {location}", re.I)),
        )
        records[record["id"]] = record
    return list(records.values())


def _rmk_jobs(base_url, provider, company):
    records = {}
    for startrow in range(0, 251, 50):
        url = _rmk_page_url(base_url, startrow)
        status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
        if status != 200:
            raise RuntimeError(f"{provider} jobs page HTTP {status}")
        page_records = _rmk_records_from_html(
            body.decode("utf-8", errors="replace"), base_url, provider, company
        )
        added = 0
        for record in page_records:
            if record["id"] not in records:
                records[record["id"]] = record
                added += 1
        if added == 0:
            break
        if len(page_records) < 50:
            break
    return list(records.values())


def _rmk_tile_jobs(base_url, provider, company, max_rows=500):
    origin = str(base_url or "").split("/viewalljobs", 1)[0].rstrip("/")
    records = {}
    for startrow in range(0, max_rows, 10):
        url = (
            f"{origin}/tile-search-results/?"
            f"q=&sortColumn=referencedate&sortDirection=desc&startrow={startrow}"
        )
        status, _kind, body = _fetch(url, "text/html,application/xhtml+xml")
        if status != 200:
            raise RuntimeError(f"{provider} RMK tile endpoint HTTP {status}")
        page_records = _rmk_records_from_html(
            body.decode("utf-8", errors="replace"), origin + "/", provider, company
        )
        added = 0
        for record in page_records:
            if record["id"] not in records:
                records[record["id"]] = record
                added += 1
        if added == 0:
            break
        if len(page_records) < 10:
            break
    return list(records.values())


def _rmk_browser_jobs(base_url, provider, company, max_seconds=22):
    deadline = time.monotonic() + max_seconds
    client = PublicClient(deadline)
    records = {}
    for startrow in range(0, 251, 50):
        url = _rmk_page_url(base_url, startrow)
        _final_url, rendered_html, _meta = browser.render(url, deadline, client)
        page_records = _rmk_records_from_html(rendered_html, base_url, provider, company)
        added = 0
        for record in page_records:
            if record["id"] not in records:
                records[record["id"]] = record
                added += 1
        if added == 0:
            break
        if len(page_records) < 50:
            break
    return list(records.values())


def _atos(base_url):
    return _rmk_jobs(base_url, "Atos", "Atos")


def _worldline(base_url):
    records = _rmk_tile_jobs(base_url, "Worldline", "Worldline")
    if records:
        return records
    records = _rmk_jobs(base_url, "Worldline", "Worldline")
    if records:
        return records
    raise ValueError("Worldline public RMK endpoints reported vacancies but exposed no extractable jobs")

class _Jobs4ItHome(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.jobs = {}
        self.anchor = None
        self.anchor_parts = []
        self.current_href = None
        self.context_parts = []

    def _flush_context(self):
        if self.current_href and self.current_href in self.jobs:
            self.jobs[self.current_href]["context"] = " ".join(self.context_parts[-24:])
        self.context_parts = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        href = attrs.get("href")
        if tag == "a" and href and re.search(r"/job/[^/?#]+/?(?:[?#].*)?$", href):
            self._flush_context()
            self.anchor = href
            self.current_href = href
            self.anchor_parts = []

    def handle_data(self, data):
        text = " ".join(str(data or "").split())
        if not text:
            return
        if self.anchor is not None:
            self.anchor_parts.append(text)
        if self.current_href:
            self.context_parts.append(text)

    def handle_endtag(self, tag):
        if tag == "a" and self.anchor is not None:
            title = " ".join(self.anchor_parts).strip()
            if title and title.casefold() not in {"apply now", "bookmark it", "see all recent jobs"}:
                self.jobs.setdefault(self.anchor, {"title": title, "context": ""})
            self.anchor = None
            self.anchor_parts = []

    def close(self):
        super().close()
        self._flush_context()


def _jobs4it_date(value):
    text = " ".join(str(value or "").split())
    match = re.search(
        r"\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}\b",
        text,
        re.I,
    )
    if not match:
        return None
    try:
        return datetime.strptime(match.group(0), "%B %d, %Y").replace(tzinfo=timezone.utc).isoformat()
    except ValueError:
        return None


def _jobs4it(base_url):
    status, _kind, body = _fetch(base_url, "text/html,application/xhtml+xml")
    if status != 200:
        raise RuntimeError(f"Jobs4IT public jobs page HTTP {status}")
    parser = _Jobs4ItHome()
    parser.feed(body.decode("utf-8", errors="replace"))
    parser.close()
    records = {}
    for href, item in parser.jobs.items():
        title = item.get("title")
        if not title:
            continue
        context = item.get("context") or title
        link = urljoin(base_url, href)
        identity = link.rstrip("/").rsplit("/", 1)[-1] or link
        countries = _country_names_from_text(context)
        remote = bool(re.search(r"\bremote\b", context, re.I))
        location = ", ".join(countries) or ("Remote" if remote else "")
        employment = []
        for label in ("Freelance", "Full Time", "Part Time", "Contract", "Permanent", "Temporary", "Internship"):
            if re.search(r"(?<!\w)" + re.escape(label) + r"(?!\w)", context, re.I):
                employment.append(label)
        record = _record(
            "UpcoMinds", identity, title, "UpcoMinds", context, link,
            date_posted=_jobs4it_date(context), location=location,
            countries=countries, remote=remote, employment_statuses=employment,
        )
        records[record["id"]] = record
    if not records:
        raise ValueError("Jobs4IT page contained no extractable job links")
    return list(records.values())


def _taleo_post_json(url, payload):
    body = json.dumps(payload).encode("utf-8")
    request = Request(
        url,
        data=body,
        headers={
            "Accept": "application/json",
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            "tz": "GMT+00:00",
            "User-Agent": USER_AGENT,
        },
        method="POST",
    )
    with urlopen(request, timeout=30) as response:
        raw = response.read(MAX_BYTES + 1)
        status = getattr(response, "status", 200)
    if len(raw) > MAX_BYTES:
        raise ValueError("Taleo response exceeds 12 MiB limit")
    if status != 200:
        raise RuntimeError(f"Taleo job-board endpoint HTTP {status}")
    return json.loads(raw.decode("utf-8", errors="replace"))


def _taleo_location(value):
    text = str(value or "").strip()
    if text.startswith("["):
        try:
            parsed = json.loads(text)
            if isinstance(parsed, list):
                text = "; ".join(str(item) for item in parsed if str(item).strip())
        except json.JSONDecodeError:
            pass
    return text


def _nato_taleo(url, portal="101430233", section="2", diagnostics=None):
    endpoint = (
        "https://nato.taleo.net/careersection/rest/jobboard/searchjobs"
        f"?lang=en&portal={portal}"
    )
    records = {}
    invalid = 0
    incomplete = False
    page = 1
    while page <= 20:
        payload = {
            "multilineEnabled": False,
            "sortingSelection": {
                "sortBySelectionParam": "3",
                "ascendingSortingOrder": "false",
            },
            "fieldData": {
                "fields": {"KEYWORD": "", "JOB_TITLE": "", "JOB_NUMBER": ""},
                "valid": True,
            },
            "filterSelectionParam": {
                "searchFilterSelections": [
                    {"id": "POSTING_DATE", "selectedValues": []},
                    {"id": "LOCATION", "selectedValues": []},
                    {"id": "JOB_FIELD", "selectedValues": []},
                    {"id": "JOB_SCHEDULE", "selectedValues": []},
                ]
            },
            "advancedSearchFiltersSelectionParam": {
                "searchFilterSelections": [
                    {"id": "ORGANIZATION", "selectedValues": []},
                    {"id": "LOCATION", "selectedValues": []},
                    {"id": "JOB_FIELD", "selectedValues": []},
                    {"id": "URGENT_JOB", "selectedValues": []},
                    {"id": "EMPLOYEE_STATUS", "selectedValues": []},
                ]
            },
            "pageNo": page,
        }
        data = _taleo_post_json(endpoint, payload)
        rows = data.get("requisitionList")
        if not isinstance(rows, list):
            raise ValueError("NATO Taleo response missing requisitionList[]")
        for item in rows:
            if not isinstance(item, dict):
                invalid += 1
                continue
            job_number = str(item.get("jobId") or item.get("contestNo") or "").strip()
            columns = item.get("column") or []
            if not job_number or not isinstance(columns, list) or not columns:
                invalid += 1
                continue
            title = plain_text(columns[0]) if isinstance(columns[0], str) else ""
            if not title:
                invalid += 1
                continue
            location = _taleo_location(columns[1] if len(columns) > 1 else "")
            published = plain_text(columns[2] if len(columns) > 2 else "")
            link = (
                f"https://nato.taleo.net/careersection/{section}/jobdetail.ftl"
                f"?job={job_number}&lang=en"
            )
            record = _record(
                "NATO Careers", job_number, title, "NATO", title, link,
                date_posted=_atos_date(published), location=location,
                countries=_country_names_from_text(location.replace("-", " ")),
                remote=bool(re.search(r"\bremote\b", location, re.I)),
            )
            record["_jscc_field_provenance"] = {
                "title": "LISTING_CARD",
                "description": "LISTING_CARD",
                **({"location": "LISTING_CARD"} if location else {}),
                **({"date_posted": "LISTING_CARD"} if record.get("date_posted") else {}),
            }
            records[record["id"]] = record

        paging = data.get("pagingData") or {}
        total = int(paging.get("totalCount") or len(records))
        page_size = int(paging.get("pageSize") or max(1, len(rows)))
        if not rows or page * page_size >= total:
            break
        page += 1
    if page > 20:
        incomplete = True
    if diagnostics is not None:
        diagnostics['invalid_postings'] = invalid
        diagnostics['pagination_incomplete'] = incomplete

    if not records:
        raise ValueError("NATO Taleo API returned no extractable job rows")
    return list(records.values())


# 48 structural-risk routes from the canonical 2026-11-12 source audit,
# plus the confirmed Crossover listing contamination. Do not infer that
# every row from these providers is corrupt.
CONTEXT_RISK_SOURCES = frozenset((
    "Hipo",
    "EuroBrussels",
    "eFinancialCareers",
    "Remote.co",
    "Wellfound",
    "Flexa",
    "No Fluff Jobs",
    "Just Join IT",
    "awork.ro",
    "JustRemote",
    "DailyRemote",
    "PowerToFly",
    "Dynamite Jobs",
    "Torre",
    "Techjobs.be",
    "FlexJobs",
    "SkipTheDrive",
    "Freelancermap",
    "PeoplePerHour",
    "Hubstaff Talent",
    "Altia",
    "Vector Synergy",
    "Serco Europe",
    "Societe Generale",
    "Worldpay / Global Payments",
    "Mantu",
    "Cegeka",
    "Computacenter",
    "SoftServe",
    "EPAM",
    "Eviden",
    "HARMAN",
    "Prohuman",
    "GitHub",
    "RED Global",
    "Salt",
    "Square One Resources",
    "Source Group International",
    "Montreal Associates",
    "Brains Consulting",
    "Next Ventures",
    "Lawrence Harvey",
    "Proactive.IT",
    "W Talent",
    "KEYES / NRB",
    "Trasys International",
    "Thaleria",
    "Fujitsu Belgium",
    "Crossover",
    "NATO Careers",
))
CONTEXT_LOCATION_KINDS = frozenset((
    "linked_jobs", "rendered_links", "heading_list", "rendered_heading_list",
    "hipo", "awork", "dailyremote", "bizneo", "socgen", "softserve", "epam",
    "prohuman", "squareone", "montreal_associates", "brains", "nextventures",
    "wordpress_archive", "trasys_keyes",
))


def _single_detail_jobposting(html, expected_title, source=None, *, labelled_mode=None):
    # Only one individually fetched posting may supply fields. Nested schema.org
    # variants are allowed, but multiple JobPosting nodes remain ambiguous.
    from job_search_web import Page, objects, is_type, as_list
    page = Page(html)
    jobs = [node for document in page.documents for node in objects(document)
            if is_type(node, "JobPosting")]
    if len(jobs) != 1:
        return None
    job = jobs[0]
    title = plain_text(job.get("title"))
    description = plain_text(job.get("description"))
    if source == "Hipo":
        # Hipo places the long posting text in educationRequirements.
        # Retain the summary and the explicit requirements, not surrounding page text.
        requirements = plain_text(job.get("educationRequirements"))
        if requirements and requirements not in description:
            description = requirements if description in requirements else "\n\n".join(filter(None, (description, requirements)))
    def title_key(value):
        value = plain_text(value)
        if source in {"No Fluff Jobs", "Next Ventures"}:
            import unicodedata
            value = unicodedata.normalize("NFKC", value).translate(str.maketrans({"–": "-", "—": "-", "−": "-"}))
        return " ".join(value.casefold().split())
    if not title or title_key(title) != title_key(expected_title) or not description:
        return None
    organizations = [plain_text(x.get("name")) for x in as_list(job.get("hiringOrganization"))
                     if isinstance(x, dict) and x.get("name")]
    organizations = list(dict.fromkeys(x for x in organizations if x))
    company = organizations[0] if len(organizations) == 1 else ""
    def area(value):
        if isinstance(value, dict):
            value = value.get("name") or value.get("identifier")
        text = plain_text(value)
        return engine.COUNTRY_NAMES.get(text.upper(), text) if len(text) == 2 else text
    labels, office_countries = [], []
    for location in as_list(job.get("jobLocation")):
        if not isinstance(location, dict):
            continue
        for address in as_list(location.get("address")):
            if not isinstance(address, dict):
                continue
            country = area(address.get("addressCountry"))
            region = plain_text(address.get("addressRegion")).strip(" ,")
            if source == "Hipo" and not country and region.upper() in engine.COUNTRY_NAMES and len(region) == 2:
                country, region = area(region), ""
            label = ", ".join(x for x in (plain_text(address.get("addressLocality")).strip(" ,"),
                                          region, country) if x)
            if label and label not in labels:
                labels.append(label)
            if country and country not in office_countries:
                office_countries.append(country)
    modes = {str(x).strip().casefold().replace("_", "-") for x in as_list(job.get("jobLocationType"))}
    if modes & {"hybrid"}:
        mode = "hybrid"
    elif modes & {"telecommute", "remote"}:
        mode = "remote"
    elif modes & {"onsite", "on-site", "on site", "office"}:
        mode = "onsite"
    else:
        mode = ""
    structured_mode = mode
    # Hipo uses TELECOMMUTE even for postings explicitly labelled Hybrid.
    # Resolve mode before assigning office versus applicant geography.
    if source == "Hipo" and labelled_mode in {"remote", "hybrid", "onsite"}:
        mode = labelled_mode
    restrictions = list(dict.fromkeys(area(x) for x in as_list(job.get("applicantLocationRequirements")) if area(x)))
    # Office addresses are not evidence of where a remote applicant may work.
    countries = restrictions if mode == "remote" else office_countries
    provenance = {"title": "JOB_DETAIL_JSONLD", "description": "JOB_DETAIL_JSONLD"}
    location = "; ".join(labels) or ("Remote" if mode == "remote" else "")
    if location:
        provenance["location"] = "JOB_DETAIL_JSONLD"
    if job.get("datePosted"):
        provenance["date_posted"] = "JOB_DETAIL_JSONLD"
    result = {"job_title": title, "description": description[:100000],
              "description_completeness": "full", "location": location,
              "countries": countries, "country_codes": [],
              "remote": mode == "remote", "hybrid": mode == "hybrid",
              "work_arrangement": mode, "work_mode": mode,
              "employment_statuses": engine.list_values(job.get("employmentType")),
              "date_posted": job.get("datePosted"),
              "date_updated": job.get("dateModified"),
              "_jscc_field_provenance": provenance}
    if source == "Hipo" and labelled_mode in {"remote", "hybrid", "onsite"}:
        provenance["work_mode"] = "JOB_DETAIL_HTML"
        result["work_mode_evidence"] = {"jsonld": structured_mode or None, "html": labelled_mode}
    if restrictions and mode == "remote":
        result["remote_locations"] = restrictions
    if mode == "remote" or source == "Wellfound":
        from geography_reference import recognize_country
        result["office_country_codes"] = sorted({code for value in office_countries
                                                  if (code := recognize_country(value))})
    if company:
        result["company"] = company
        provenance["company"] = "JOB_DETAIL_JSONLD"
    salary = job.get("baseSalary")
    if isinstance(salary, dict):
        amount = salary.get("value")
        if isinstance(amount, dict):
            numeric = {"minimum": amount.get("minValue"), "maximum": amount.get("maxValue"),
                       "amount": amount.get("value"), "currency": salary.get("currency"),
                       "period": amount.get("unitText")}
        else:
            numeric = {"amount": amount, "currency": salary.get("currency")}
        if any(isinstance(numeric.get(key), (int, float)) and not isinstance(numeric.get(key), bool)
               for key in ("amount", "minimum", "maximum")):
            result["salary"] = numeric
    return result

class _DetailBlocks(HTMLParser):
    """Read bounded visible blocks, without scripts, controls or page navigation."""
    BLOCKS = {"h1", "h2", "h3", "h4", "p", "div", "section", "li", "td", "th", "dt", "dd", "br", "tr"}
    SKIP = {"script", "style", "noscript", "nav", "footer", "button", "svg"}
    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.blocks, self.parts, self.hidden = [], [], []
        self.heading = None
        self.feed(html)
        self.close()
        self.flush()
    def flush(self):
        text = " ".join(" ".join(self.parts).split())
        if text:
            self.blocks.append((self.heading or "", text))
        self.parts = []
    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self.flush()
            self.hidden.append(tag)
            return
        if self.hidden:
            return
        if tag in self.BLOCKS:
            self.flush()
        if tag in {"h1","h2","h3","h4"}:
            self.heading = tag
    def handle_endtag(self, tag):
        if self.hidden:
            if self.hidden[-1] == tag:
                self.hidden.pop()
            return
        if tag in self.BLOCKS:
            self.flush()
        if tag == self.heading:
            self.heading = None
    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def _labelled_detail(html, expected_title, name):
    """Source-specific fallback for explicit labelled fields on an exact posting.
    Do not treat a listing page or arbitrary surrounding prose as a job record."""
    if name not in {"Hipo", "Societe Generale"}:
        return None
    import unicodedata
    def clean(text):
        return " ".join("".join(c for c in text if unicodedata.category(c) != "Cf"
                                and not 0xFE00 <= ord(c) <= 0xFE0F).split())
    def fold(text):
        return "".join(c for c in unicodedata.normalize("NFKD", clean(text).casefold())
                       if not unicodedata.combining(c))
    blocks = [(tag, clean(text)) for tag, text in _DetailBlocks(html).blocks]
    headings = [i for i,(tag,text) in enumerate(blocks) if tag == "h1"]
    if len(headings) != 1 or fold(blocks[headings[0]][1]) != fold(plain_text(expected_title)):
        return None
    index = headings[0]
    labels = {"angajator", "domeniu", "tip job", "nivel job", "orase", "actualizat la",
              "remote work", "reference", "start date", "publication date"}
    sections = {"cerinte", "responsabilitati", "alte informatii", "beneficii"} if name == "Hipo" else {
        "responsibilities", "profile required", "why join us", "business insight"}
    groups, values = [], {}
    current = None
    for tag,text in blocks[index+1:]:
        key = fold(text).rstrip(":")
        if tag in {"h1","h2","h3","h4"}:
            current = key if key in sections else None
            if current:
                groups.append([text, []])
            continue
        if current:
            # Description comes only from explicitly headed job sections.
            groups[-1][1].append(text)
            continue
        if groups:
            continue
        for label in labels:
            match = re.match(r"^" + re.escape(label) + r"\s*:\s*(.*)$", key)
            if match:
                values[label] = text.split(":", 1)[1].strip() if ":" in text else ""
                break
        else:
            if key in labels:
                values[key] = ""
            elif values and not values[next(reversed(values))]:
                values[next(reversed(values))] = text
    description = "\n\n".join(title + "\n" + "\n".join(parts) for title,parts in groups if parts)
    if not description and name != "Hipo":
        return None
    provenance = {"title":"JOB_DETAIL_HTML"}
    result = {"job_title":clean(expected_title), "_jscc_field_provenance":provenance}
    if description:
        result.update(description=description[:100000], description_completeness="full")
        provenance["description"] = "JOB_DETAIL_HTML"
    header = "\n".join(text for _,text in blocks[index+1:next((i for i in range(index+1,len(blocks))
                           if fold(blocks[i][1]) in sections),len(blocks))])
    if name == "Hipo":
        company = values.get("angajator")
        location = values.get("orase")
        raw_mode = fold(values.get("remote work") or "")
        if raw_mode not in {"remote", "hybrid", "on-site", "onsite", "on site"}:
            match_mode = re.search(r"(?im)^\s*Remote work\s*:?\s*(On-site|On site|Onsite|Hybrid|Remote)\s*$", header)
            raw_mode = fold(match_mode[1]) if match_mode else ""
        employment = values.get("tip job")
        updated = values.get("actualizat la") or ""
        match = re.fullmatch(r"(\d{2})-(\d{2})-(\d{4})", updated)
        if match:
            try:
                result["date_updated"] = datetime(int(match[3]),int(match[2]),int(match[1])).date().isoformat()
            except ValueError:
                pass
        # Hipo explicitly labels the date as an update, never publication.
        result["date_posted"] = None
        countries = ["Romania"] if location and fold(location) in {"bucuresti","bucharest"} else []
    else:
        company = "Societe Generale"
        location = None
        raw_mode = ""
        employment = None
        countries = []
        # Only exact header fields, never description text.
        for line in header.splitlines():
            match = re.fullmatch(r"\s*([^,\n]+),\s*([^,\n]+?)\s+(Hybrid|Remote|On-site|Onsite)\s*",line,re.I)
            if match:
                location = match[1] + ", " + match[2]
                raw_mode = fold(match[3])
                countries = [match[2]] if match[2].casefold() in engine.COUNTRY_NAME_TO_CODE else []
        mode_lines = [fold(x) for x in header.splitlines() if fold(x) in {"hybrid","remote","on-site","onsite"}]
        if not raw_mode and len(set(mode_lines)) == 1:
            raw_mode = mode_lines[0]
        if not location:
            for line in header.splitlines():
                match = re.fullmatch(r"([^,\n]+),\s*([^,\n]+)",line)
                if match and match[2].strip().casefold() in engine.COUNTRY_NAME_TO_CODE:
                    location, countries = line, [match[2].strip()]
                    break
        match = re.search(r"\bPublication date\s*:?\s*(\d{4})[/-](\d{2})[/-](\d{2})\b",header,re.I)
        if match:
            try:
                result["date_posted"] = datetime(int(match[1]),int(match[2]),int(match[3])).date().isoformat()
                provenance["date_posted"] = "JOB_DETAIL_HTML"
            except ValueError:
                pass
        if re.search(r"(?im)^Internship(?:\s|$)",header):
            employment = "Internship"
    if company:
        result["company"] = company
        provenance["company"] = "JOB_DETAIL_HTML"
    if location:
        result.update(location=location,countries=countries,country_codes=[])
        provenance["location"] = "JOB_DETAIL_HTML"
    mode = {"remote":"remote","hybrid":"hybrid","on-site":"onsite","on site":"onsite","onsite":"onsite"}.get(raw_mode)
    if mode:
        result.update(work_arrangement=mode,work_mode=mode,remote=mode=="remote",hybrid=mode=="hybrid")
        provenance["work_mode"] = "JOB_DETAIL_HTML"
    if employment:
        result["employment_statuses"] = [employment]
    return result



def _wellfound_applicant_geography(html, expected_title, detail):
    """Recognize the explicit applicant label on an identity-verified detail.
    No extra requests, city guesses, listing adjacency or incidental prose.
    """
    from geography_reference import recognize_country, recognize_scope
    if not detail:
        return
    blocks = _DetailBlocks(html).blocks
    headings = [i for i, (tag, _) in enumerate(blocks) if tag == "h1"]
    title = plain_text(expected_title).casefold()
    company = plain_text(detail.get("company")).casefold()
    accepted = {title}
    if company:
        accepted.add(title + " at " + company)
    if len(headings) != 1 or plain_text(blocks[headings[0]][1]).casefold() not in accepted:
        return
    header = []
    for tag, value in blocks[headings[0] + 1:]:
        text = plain_text(value)
        if tag in {"h1", "h2", "h3", "h4"} and not re.fullmatch(r"Hires remotely in\s*:?", text, re.I):
            break
        header.append(text)
    labels = []
    for index, value in enumerate(header):
        match = re.fullmatch(r"Hires remotely in\s*:?\s*(.*)", value, re.I)
        if not match:
            continue
        place = match[1].strip()
        if not place and index + 1 < len(header):
            place = header[index + 1].strip()
        if place:
            labels.append(place)
    if not labels:
        return
    if detail.get("work_mode") not in {"remote", ""}:
        return
    if detail.get("work_mode") != "remote" and not any(re.fullmatch(r"Remote only", value, re.I) for value in header):
        return
    recognized = set()
    for label in labels:
        country = recognize_country(label)
        scope = recognize_scope(label)
        recognized.add(("Country", country) if country else (scope, None))
    candidate = next(iter(recognized)) if len(recognized) == 1 else ("unknown", None)
    scope, country = candidate
    if scope == "Country" and not country:
        scope = "unknown"
    existing = detail.get("remote_locations") or []
    if existing:
        previous = set()
        for value in existing:
            code = recognize_country(value)
            previous.add(("Country", code) if code else (recognize_scope(value), None))
        if previous != {candidate}:
            scope, country = "unknown", None
    if scope not in {"Country", "Worldwide", "EU", "Europe", "EMEA", "LATAM"}:
        scope, country = "unknown", None
    detail.update(work_mode="remote", work_arrangement="remote", remote=True, hybrid=False,
                  countries=[country] if country else [], country_codes=[country] if country else [],
                  remote_scope=scope, remote_locations=[country or scope] if scope != "unknown" else [],
                  remote_eligibility_evidence={"field": "Hires remotely in", "labels": labels,
                                               "structured_restrictions": existing})
    detail["_jscc_field_provenance"]["remote_scope"] = "JOB_DETAIL_HTML"
    detail["_jscc_field_provenance"]["work_mode"] = "JOB_DETAIL_HTML" if "Remote only" in header else detail["_jscc_field_provenance"].get("work_mode", "JOB_DETAIL_JSONLD")


def protect_context_records(records, name, kind, listing_url, *, max_details=4, max_seconds=10, config=None, detail_diagnostics=None):
    """Try only bounded same-origin individual detail URLs; otherwise keep
    the title/identity and make unverified fields unknown, never reuse card prose.
    """
    if name not in CONTEXT_RISK_SOURCES:
        return records, 0
    result = []
    unresolved = 0
    deadline = time.monotonic() + max_seconds
    listing = urlsplit(listing_url)
    attempted = 0
    import shared_corpus_repository as shared_corpus
    # Prioritize matching title families for scarce detail requests. This is
    # only scheduling: retain all rows, unknown titles, and downstream scope gates.
    families = set((config or {}).get("target_role_families") or [])
    members = set((config or {}).get("target_role_subfamilies") or [])
    def priority(record):
        classification = shared_corpus._role_classification(plain_text(record.get("job_title")))
        family = classification["role_family"]
        if family in families and (not members or members.intersection(classification["role_subfamily"])):
            return 0
        return 1 if family == "UNKNOWN" else 2
    ordered = sorted(records, key=priority) if families else records
    stop_reason = None
    for raw in ordered:
        record = dict(raw)
        if (record.get("_jscc_field_provenance") or {}).get("description") in {"ATS_FIELD", "JOB_DETAIL_JSONLD", "JOB_DETAIL_HTML"}:
            result.append(record)
            continue
        link = str(record.get("source_url") or "")
        try:
            parts = urlsplit(link)
            same_detail = (parts.scheme == "https" and parts.hostname == listing.hostname
                           and not parts.username and not parts.password and not parts.port
                           and not parts.fragment and parts.path.rstrip("/") != listing.path.rstrip("/"))
        except ValueError:
            same_detail = False
        detail = None
        reason = ("UNTRUSTED_DETAIL_URL" if not same_detail else stop_reason or
                  ("DETAIL_TIME_BUDGET" if time.monotonic() >= deadline else
                   "DETAIL_REQUEST_CAP" if attempted >= max_details else "DETAIL_PARSE_UNVERIFIED"))
        if same_detail and stop_reason is None and attempted < max_details and time.monotonic() < deadline:
            attempted += 1
            try:
                final, html = PublicClient(deadline).get(link)
                target = urlsplit(final)
                if (target.scheme, target.netloc, target.path, target.query) == (parts.scheme, parts.netloc, parts.path, parts.query):
                    labelled = _labelled_detail(html, record.get("job_title"), name) if name == "Hipo" else None
                    detail = _single_detail_jobposting(html, record.get("job_title"), name,
                                                       labelled_mode=labelled.get("work_mode") if labelled else None)
                    if name == "Wellfound":
                        _wellfound_applicant_geography(html, record.get("job_title"), detail)
                    if not detail and name != "Hipo":
                        labelled = _labelled_detail(html, record.get("job_title"), name)
                    if detail and labelled and name == "Hipo":
                        # Work mode was resolved before selecting geography. The
                        # HTML city/office label is not remote applicant evidence.
                        provenance = detail["_jscc_field_provenance"]
                        if labelled.get("countries") and not detail.get("countries") and detail.get("work_mode") != "remote":
                            detail.update(location=labelled["location"], countries=labelled["countries"], country_codes=[])
                            provenance["location"] = "JOB_DETAIL_HTML"
                        if len(labelled.get("description", "")) > len(detail.get("description", "")):
                            detail["description"] = labelled["description"]
                            provenance["description"] = "JOB_DETAIL_HTML"
                        if labelled.get("date_updated"):
                            detail["date_updated"] = labelled["date_updated"]
                            if detail.get("date_posted") == labelled["date_updated"]:
                                detail["date_posted"] = None
                                provenance.pop("date_posted", None)
                    elif not detail:
                        detail = labelled if labelled and labelled.get("description") else None
            except FetchError as exc:
                status = exc.status_code
                reason = ("AUTH_REQUIRED" if status == 401 else "RATE_LIMITED" if status == 429 else
                          "ACCESS_DENIED" if status == 403 or exc.kind == "blocked" else
                          "HTTP_SERVER_ERROR" if isinstance(status, int) and status >= 500 else
                          "HTTP_CLIENT_ERROR" if isinstance(status, int) and status >= 400 else "DETAIL_FETCH_ERROR")
                if reason in {"AUTH_REQUIRED", "RATE_LIMITED", "ACCESS_DENIED"}:
                    stop_reason = reason
            except TimeoutError:
                reason = "DETAIL_TIMEOUT"
            except OSError:
                reason = "DETAIL_FETCH_ERROR"
            except (ValueError, TypeError):
                reason = "DETAIL_PARSE_UNVERIFIED"
        if detail:
            record.update(detail)
            if detail.get("company"):
                record["company_provenance"] = detail["_jscc_field_provenance"].get("company", "UNKNOWN")
            elif name in {"Just Join IT", "SkipTheDrive", "Wellfound", "Hipo", "No Fluff Jobs"}:
                record["company"] = "Nespecificata"
                record["company_provenance"] = "UNKNOWN"
        else:
            unresolved += 1
            if detail_diagnostics is not None:
                detail_diagnostics[reason] = detail_diagnostics.get(reason, 0) + 1
            context = str(record.get("description") or "")
            location = str(record.get("location") or "")
            # Preserve only an explicitly isolated per-posting description.
            # Generic adjacency context remains untrusted and is cleared.
            explicit_preview = (record.get("description_provenance") == "public_job_card_description"
                                and record.get("description_completeness") in {"partial", "summary"}
                                and context and context.casefold() != str(record.get("job_title") or "").casefold()
                                and not shared_corpus.SHARE_MARKUP.search(context)
                                and name != "Crossover")
            if not explicit_preview:
                record["description"] = ""
            record["date_posted"] = None
            provenance = {"title": "LISTING_CARD", "description": "LISTING_CARD"}
            if kind in CONTEXT_LOCATION_KINDS or location == context or shared_corpus.SALARY_MARKUP.search(location):
                record.update(location="", countries=[], remote=False, work_arrangement="", employment_statuses=[])
                provenance["location"] = "LISTING_CARD"
            elif location:
                provenance["location"] = "LISTING_CARD"
            if name in {"Just Join IT", "SkipTheDrive", "Wellfound", "Hipo", "No Fluff Jobs"} or (kind in {"linked_jobs", "rendered_links"} and str(record.get("company") or "").casefold() == name.casefold()):
                record["company"] = "Nespecificata"
                record["company_provenance"] = "UNKNOWN"
            if name == "Crossover":
                # The confirmed salary-in-company/list-context route does not
                # establish a separate employer. Preserve source identity only.
                # No salary or employer attribution from adjacency: the
                # list context can contain fields from the next card.
                record.pop("salary_display", None)
                record["company"] = name
            record["_jscc_field_provenance"] = provenance
        result.append(record)
    return result, unresolved


def scoped_public_query(name, config):
    # Remotive and EURES existing transports support keyword search. Only
    # use one term when it covers the entire requested role union; otherwise
    # do not invent multi-term OR semantics or increase provider calls.
    terms = scope_search_terms(config)
    return terms[0] if name in {"Remotive", "EURES", "Himalayas"} and len(terms) == 1 else None


def himalayas_native_query(config):
    if not (config or {}).get("_jscc_targeted_collection"):
        return {}
    term=scoped_public_query("Himalayas",config)
    country=remote_eligibility_country(config,engine.REGION_COUNTRIES,set(engine.COUNTRY_NAMES))
    # The provider includes worldwide jobs when country is specified. Do not
    # set exclude_worldwide, or fan out across several countries/role terms.
    return {**({"q":term} if term else {}),**({"country":country} if country else {})}


def scoped_freelancer_url(url, config):
    """Use the existing provider OR query field, not a new transport."""
    if not (config or {}).get("_jscc_targeted_collection"):
        return url
    terms = engine.configured_titles(config)
    if not terms:
        raise ValueError("Scoped Freelancer collection requires canonical role terms")
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    query["or_search_query"] = " ".join(terms)
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


from web_transport import measure_public_collection

@measure_public_collection
def collect(source, config=None):
    name = str(source.get("name") or "")
    spec = PUBLIC_BOARD_SOURCES.get(name)
    if not spec:
        raise ValueError(f"Unsupported public-board source: {name}")
    kind, url = spec["kind"], spec["url"]
    partial_diagnostics = {}
    scope_evidence = None
    if kind == "softgarden_feed":
        status, _content_type, body = _fetch(url, "application/json")
        if status != 200:
            raise RuntimeError(f"{name} public feed HTTP {status}")
        records = _softgarden_feed(json.loads(body.decode("utf-8", errors="replace")), name, url)
    elif kind == "eures":
        term = scoped_public_query(name, config)
        keywords = ([{"keyword": term, "specificSearchCode": "EVERYWHERE"}] if term else
                    [] if (config or {}).get("_jscc_targeted_collection") else
                    [{"keyword": "project manager", "specificSearchCode": "EVERYWHERE"}])
        payload = _post_json(url, {
            "resultsPerPage": 50, "page": 1, "sortSearch": "MOST_RECENT",
            "keywords": keywords,
            "publicationPeriod": None, "occupationUris": [], "skillUris": [],
            "requiredExperienceCodes": [], "positionScheduleCodes": [], "sectorCodes": [],
            "educationAndQualificationLevelCodes": [], "positionOfferingCodes": [],
            "locationCodes": [], "euresFlagCodes": [], "otherBenefitsCodes": [],
            "requiredLanguages": [], "minNumberPost": None,
            "sessionId": "jscc-global-collection", "requestLanguage": "en",
        })
        records = _eures(payload)
        if term:scope_evidence={'requests':[{'keywords':[term],'page':1,'resultsPerPage':50}],'applied_dimensions':['keywords']}
    elif kind == "eu_careers":
        records = _eu_careers(url)
    elif kind == "remote_co":
        records = _remote_co(url)
    elif kind == "atos":
        records = _atos(url)
    elif kind == "worldline":
        records = _worldline(url)
    elif kind == "jobs4it":
        records = _jobs4it(url)
    elif kind == "landingjobs":
        records = _landing_jobs_api(url)
    elif kind == "eu_remote":
        records = _eu_remote_jobs(url, spec["feed_url"])
    elif kind == "nato_taleo":
        records = _nato_taleo(url, spec.get("portal", "101430233"), spec.get("section", "2"), diagnostics=partial_diagnostics)
    elif kind == "eurobrussels":
        records = _eurobrussels(url)
    elif kind == "socgen":
        records = _socgen(url, diagnostics=partial_diagnostics)
    elif kind == "softserve":
        records = _softserve(url)
    elif kind == "epam":
        records = _epam(url, diagnostics=partial_diagnostics)
    elif kind == "hirexa":
        records = _hirexa(url)
    elif kind == "rendered_links":
        records = _rendered_career_board(url, name, spec["job_path"])
    elif kind == "heading_list":
        records = _heading_list_board(url, name, default_remote=spec.get("default_remote", False), default_country=spec.get("default_country"))
    elif kind == "rendered_heading_list":
        records = _rendered_heading_list_board(url, name, default_remote=spec.get("default_remote", False), default_country=spec.get("default_country"))
    elif kind == "hipo":
        records = _hipo(url)
    elif kind == "float_careers":
        records = _float_careers(url)
    elif kind == "eviden":
        records = _eviden(url)
    elif kind == "arc":
        records = _arc(url)
    elif kind == "nextventures":
        records = _nextventures(url)
    elif kind == "bizneo":
        records = _bizneo_job_board(url, name)
    elif kind == "linked_jobs":
        if name == "Luxoft":
            records = _luxoft(url, diagnostics=partial_diagnostics)
        elif name == "Stripe":
            records = _stripe(url, diagnostics=partial_diagnostics)
        else:
            records = _linked_job_board(url, name, spec["job_path"])
    elif kind == "squareone":
        records = _squareone(url)
    elif kind == "prohuman":
        records = _prohuman(url)
    elif kind == "brains":
        records = _brains(url)
    elif kind == "wordpress_archive":
        records = _wordpress_archive(url, name)
    elif kind == "montreal_associates":
        records = _montreal_associates(url)
    elif kind == "ejobs":
        records = _ejobs(url)
    elif kind == "trasys_keyes":
        records = _trasys_keyes(url)
    elif kind == "dailyremote":
        records = _dailyremote(url)
    elif kind == "awork":
        records = _awork(url)
    elif kind == "freelancer_api":
        url = scoped_freelancer_url(url, config)
        if (config or {}).get("_jscc_targeted_collection"):
            scope_evidence={"requests":[{"or_search_query":engine.configured_titles(config)}],"applied_dimensions":["or_search_query"]}
        status, _content_type, body = _fetch(url, "application/json")
        if status != 200:
            raise RuntimeError(f"Freelancer public API HTTP {status}")
        records = _freelancer_api(json.loads(body.decode("utf-8", errors="replace")))
    else:
        term = scoped_public_query(name, config)
        if kind == "remotive" and term:
            url += ("&" if "?" in url else "?") + urlencode({"search": term})
            scope_evidence={"requests":[{"search":term}],"applied_dimensions":["search"]}
        elif kind == "himalayas":
            native=himalayas_native_query(config)
            params={**native,"sort":"recent","page":1} if native else {"limit":20}
            if native:
                url="https://himalayas.app/jobs/api/search?"+urlencode(params)
            scope_evidence={"requests":[params],"applied_dimensions":sorted(native),
                "plan_reason":"SINGLE_REMOTE_ELIGIBILITY_COUNTRY" if native.get("country") else "ROLE_ONLY" if native else "ENUMERATION_SINGLE_REQUEST"}
        accept = "application/json" if kind not in {"rss", "pangian_rss"} else "application/rss+xml, application/atom+xml, application/xml, text/xml, */*"
        status, _content_type, body = _fetch(url, accept)
        if status != 200:
            raise RuntimeError(f"{name} public endpoint HTTP {status}")
        if kind == "rss":
            records = _rss(body, name, url)
        elif kind == "pangian_rss":
            records = _pangian_feed(body, url)
        else:
            payload = json.loads(body.decode("utf-8", errors="replace"))
            parser = {
                "remoteok": _remoteok,
                "himalayas": _himalayas,
                "workingnomads": _workingnomads,
                "jobgether": _jobgether,
                "landingjobs": _landingjobs,
                "remotive": _remotive,
            }[kind]
            records = parser(payload)
            if kind=="himalayas" and isinstance(payload,dict):
                # Count is an estimate; a full page or continuation cannot prove
                # exhaustion. Keep the existing single-call budget explicit.
                scope_evidence["listing_cap_reached"]=bool(payload.get("nextCursor") or payload.get("hasMore") is True or len(payload.get("jobs") or [])>=20)
                scope_evidence["listing_valid"]=len(records)
    unresolved = 0
    detail_diagnostics = {}
    if name in CONTEXT_RISK_SOURCES:
        # Preserve same-origin and time limits; expand detail budget only for confirmed defect sources.
        if name in {"Just Join IT", "RED Global", "Next Ventures"}:
            # Historical cohorts contained 50, 10 and 12 rows respectively.
            # Bound enrichment independently of the generic four-detail cap.
            max_details, max_seconds = {"Just Join IT": (50, 60), "RED Global": (10, 30), "Next Ventures": (12, 30)}[name]
            records, unresolved = protect_context_records(records, name, kind, url, max_details=max_details, max_seconds=max_seconds, config=config, detail_diagnostics=detail_diagnostics)
        elif name in {"Hipo", "SkipTheDrive", "Wellfound", "No Fluff Jobs", "Societe Generale"}:
            records, unresolved = protect_context_records(records, name, kind, url, max_details=30, max_seconds=25, config=config, detail_diagnostics=detail_diagnostics)
        else:
            records, unresolved = protect_context_records(records, name, kind, url, config=config, detail_diagnostics=detail_diagnostics)
    result = [engine.CollectionResult("public_board", kind, True, records, len(records))]
    if scope_evidence is not None:
        result[0].provider_scope_details=scope_evidence
        if scope_evidence.get("listing_cap_reached"):
            result.append(engine.CollectionResult("public_board","bounded_search_partial",False,[],0,
                "Himalayas listing may continue beyond the existing single-request cap",
                error_code="CONNECTOR_ERROR",failure_stage="fetch"))
    if unresolved:
        for reason, count in sorted(detail_diagnostics.items()):
            stage = "parse" if reason in {"DETAIL_PARSE_UNVERIFIED", "UNTRUSTED_DETAIL_URL"} else "fetch"
            result.append(engine.CollectionResult(
                "public_board", "unverified_detail", False, [], 0,
                f"{count} job(s) have unverified individual detail fields: {reason}",
                error_code=reason, failure_stage=stage,
                http_status={"AUTH_REQUIRED": 401, "ACCESS_DENIED": 403, "RATE_LIMITED": 429}.get(reason),
            ))
    invalid = partial_diagnostics.get("invalid_postings", 0) + partial_diagnostics.get("unprocessed_postings", 0)
    if invalid:
        result.append(engine.CollectionResult(
            "public_board", kind, False, [], 0,
            f"Skipped {invalid} malformed {name} posting(s)",
            error_code="SCHEMA_ERROR", failure_stage="parse",
        ))
    if partial_diagnostics.get("pagination_incomplete"):
        result.append(engine.CollectionResult("public_board", "pagination_cap", False, [], 0,
            "Provider listing incomplete at existing page budget", error_code="CONNECTOR_ERROR", failure_stage="fetch"))
    return result
