"""Product DEV worker installation binding, independent of destructive maintenance."""
import json

_LEGACY_JOB = "jscc-search-dev"
_LEGACY_BUCKET = "jscc-dev-runtime-828902654738"
_KEYS = {"project", "bucket", "job", "region"}


def dev_product_runtime(env):
    if env.get("APP_ENV") != "dev":
        return False
    if "JSCC_DEV_INSTALLATION" not in env:
        if env.get("CLOUD_RUN_JOB") == _LEGACY_JOB and env.get("GCP_RUNTIME_BUCKET") == _LEGACY_BUCKET:
            return True
        if env.get("CLOUD_RUN_JOB"):
            raise RuntimeError("DEV installation identity mismatch")
        return False
    try:
        expected = json.loads(env["JSCC_DEV_INSTALLATION"])
    except (TypeError, ValueError):
        raise RuntimeError("DEV installation identity mismatch") from None
    if (not isinstance(expected, dict) or set(expected) != _KEYS
            or any(not isinstance(value, str) or not value or value.strip() != value
                   for value in expected.values())
            or expected["project"] in {"jscc-prod", "jscc-test"}
            or expected["project"] != env.get("GCP_PROJECT_ID")
            or expected["region"] != env.get("GCP_REGION")
            or expected["job"] != env.get("CLOUD_RUN_JOB")
            or expected["bucket"] != env.get("GCP_RUNTIME_BUCKET")):
        raise RuntimeError("DEV installation identity mismatch")
    return True
