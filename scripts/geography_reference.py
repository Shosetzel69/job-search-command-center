"""Canonical geography recognition, independent of selectable preferences.
Exact dedicated fields only. No inference from arbitrary job descriptions.
Candidate WP2 foundation; runtime callers are integrated in a later slice.
"""
from functools import lru_cache
import json
from pathlib import Path
import unicodedata

REFERENCE_PATH = Path(__file__).resolve().parents[1] / "shared" / "geography-reference.json"

def _key(value):
    return " ".join(unicodedata.normalize("NFKC", value).lower().split()) if isinstance(value, str) else ""

@lru_cache(maxsize=1)
def _load():
    data = json.loads(REFERENCE_PATH.read_text(encoding="utf-8"))
    countries = data["countries"]
    if data["version"] != "geo-evidence-v1" or len(countries) != 249:
        raise ValueError("Invalid geography reference")
    names = {}
    for name, code in [(name, code) for code, name in countries.items()] + list(data["aliases"].items()):
        if code not in countries:
            raise ValueError("Invalid country alias")
        key = _key(name)
        if key in names and names[key] != code:
            raise ValueError("Ambiguous country alias")
        names[key] = code
    scopes = {}
    for scope, labels in data["scope_aliases"].items():
        for label in labels:
            key = _key(label)
            if key in scopes and scopes[key] != scope:
                raise ValueError("Ambiguous scope alias")
            scopes[key] = scope
    for codes in data["regions"].values():
        if len(set(codes)) != len(codes) or not set(codes).issubset(countries):
            raise ValueError("Invalid region membership")
    return countries, names, scopes, data["regions"]

def recognize_country(value):
    """Recognize an exact country name or uppercase ISO alpha-2 code."""
    if not isinstance(value, str):
        return None
    countries, names, _, _ = _load()
    text = value.strip()
    if text in countries:
        return text
    return names.get(_key(text))

def recognize_scope(value):
    return _load()[2].get(_key(value), "unknown")

def region_members(scope):
    return frozenset(_load()[3].get(scope, []))

# All candidate countries must satisfy target, exclusion and authorization
# in the SAME country. A regional applicant scope is not an office address.
def remote_geography_decision(scope, country_codes, targets=(), excluded=(), authorized=(),
                              target_restricted=False, excluded_regions=()):
    scope = recognize_scope(scope)
    known, _, _, _ = _load()
    codes = {code for code in country_codes if code in known}
    targets, excluded, authorized = set(targets), set(excluded), set(authorized)
    if scope.upper() in {str(region).upper() for region in excluded_regions} and scope != "unknown":
        return {"state": "INELIGIBLE", "code": "REMOTE_SCOPE_EXCLUDED"}
    if scope == "unknown":
        return {"state": "UNKNOWN", "code": "GEOGRAPHY_UNKNOWN"}
    if scope == "Worldwide":
        candidates = set(known)
    elif scope in {"EU", "Europe", "EMEA", "LATAM"}:
        candidates = set(region_members(scope))
    else:
        candidates = codes
    if codes and scope != "Country":
        if not codes.issubset(candidates):
            return {"state": "UNKNOWN", "code": "GEOGRAPHY_UNKNOWN"}
        candidates = codes
    if not candidates or (target_restricted and not targets):
        return {"state": "UNKNOWN", "code": "GEOGRAPHY_UNKNOWN"}
    allowed = candidates - excluded
    if not allowed:
        return {"state": "INELIGIBLE", "code": "GEOGRAPHY_EXCLUDED"}
    if targets:
        allowed &= targets
        if not allowed:
            return {"state": "INELIGIBLE", "code": "OUTSIDE_TARGET_GEOGRAPHY"}
    if authorized and not allowed.intersection(authorized):
        return {"state": "INELIGIBLE", "code": "REMOTE_AUTHORIZATION_INCOMPATIBLE"}
    return {"state": "ELIGIBLE", "code": None}
