# GCP-01 / #424: build-only Cloud Run Job image foundation.
# Cloud Run Service HTTP adaptation is deliberately deferred to M2; this image
# packages the existing search runtime without changing application behavior.
# Reuse the exact Node FIT evaluator in the existing worker; no new service.
FROM node:22-bookworm-slim AS optimized-evaluator
WORKDIR /app
COPY command-api/package.json ./command-api/package.json
RUN cd command-api && npm install --omit=dev --ignore-scripts --no-audit --no-fund

FROM mcr.microsoft.com/playwright/python:v1.55.0-noble

ARG GIT_SHA
LABEL org.opencontainers.image.source="https://github.com/Shosetzel69/job-search-command-center" \
      org.opencontainers.image.revision="${GIT_SHA}"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    JSCC_RUNTIME_MODE=container \
    JSCC_JOB_BUILD_SHA=${GIT_SHA}

WORKDIR /app

COPY requirements-search.txt ./
RUN python3 -m pip install --no-cache-dir --disable-pip-version-check -r requirements-search.txt

# Product runtime only: explicitly list Python modules, excluding tests and
# engineering/control-plane directories. Preserve all provider connectors.
COPY scripts/dev_installation.py \
    scripts/diagnostics.py \
    scripts/dq01_wp6_adapters.py \
    scripts/dq01_wp6_dispatch.py \
    scripts/finalize_source_registry.py \
    scripts/gcp_dev_run_supervisor.py \
    scripts/gcp_finalize_run.py \
    scripts/gcp_nile_protocol_probe.py \
    scripts/gcp_source_snapshot.py \
    scripts/geography_reference.py \
    scripts/job_identity.py \
    scripts/job_search.py \
    scripts/job_search_apify.py \
    scripts/job_search_ashby.py \
    scripts/job_search_bamboohr.py \
    scripts/job_search_breezyhr.py \
    scripts/job_search_eightfold.py \
    scripts/job_search_eightfold_public.py \
    scripts/job_search_greenhouse.py \
    scripts/job_search_jobicy.py \
    scripts/job_search_lever.py \
    scripts/job_search_optimized.py \
    scripts/job_search_phenom.py \
    scripts/job_search_pinpoint.py \
    scripts/job_search_public_boards.py \
    scripts/job_search_recruitee.py \
    scripts/job_search_runner.py \
    scripts/job_search_smartrecruiters.py \
    scripts/job_search_softgarden.py \
    scripts/job_search_successfactors.py \
    scripts/job_search_traefik.py \
    scripts/job_search_web.py \
    scripts/job_search_workable.py \
    scripts/job_search_workday.py \
    scripts/job_search_zoho_recruit.py \
    scripts/nomenclatures.py \
    scripts/retrieve_provider_queries.py \
    scripts/role_taxonomy.py \
    scripts/shared_corpus_import.py \
    scripts/shared_corpus_repository.py \
    scripts/source_orchestration.py \
    scripts/source_validation.py \
    scripts/web_browser.py \
    scripts/web_transport.py \
    scripts/zoho_detail.py \
    scripts/zoho_public_jobs.py \
    ./scripts/
COPY --from=optimized-evaluator /usr/local/bin/node /usr/local/bin/node
COPY --from=optimized-evaluator /app/command-api/node_modules ./command-api/node_modules/
COPY command-api/package.json ./command-api/package.json
COPY command-api/src/ ./command-api/src/
COPY command-api/scripts/db-evaluation-migrate-013.mjs command-api/scripts/refresh-optimized-nile.mjs command-api/scripts/refresh-private-nile.mjs ./command-api/scripts/
COPY shared/ ./shared/
COPY data/sources.json data/source-categories.json data/nomenclatures.json data/dq01-wp6-candidates.json ./data/

RUN python3 -m py_compile \
    scripts/geography_reference.py \
    scripts/job_search.py \
    scripts/job_search_optimized.py \
    scripts/job_search_apify.py \
    scripts/job_search_runner.py \
    scripts/shared_corpus_repository.py \
    scripts/shared_corpus_import.py \
    scripts/source_orchestration.py \
    scripts/gcp_source_snapshot.py \
    scripts/gcp_dev_run_supervisor.py \
    scripts/job_search_public_boards.py \
    scripts/job_search_web.py \
    scripts/web_browser.py \
    scripts/web_transport.py

ENTRYPOINT ["python3", "scripts/job_search_runner.py"]
