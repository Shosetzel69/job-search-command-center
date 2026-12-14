import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import job_search_apify as apify
import job_search_optimized as optimized
import shared_corpus_repository as repository


NOW = datetime(2026, 10, 1, 12, 0, tzinfo=timezone.utc)
ROOT = Path(__file__).resolve().parents[1]


class FakeCursor:
    def __init__(self, rows=None):
        self.rows = list(rows or [])
        self.queries = []
        self.rowcount = 0

    def execute(self, sql, params=None):
        self.queries.append((" ".join(sql.split()), params))
        self.rowcount = 0
        return self

    def fetchone(self):
        return self.rows.pop(0) if self.rows else None

    def fetchall(self):
        rows, self.rows = self.rows, []
        return rows


class SharedCorpusProjectionTests(unittest.TestCase):
    def quality_record(self, **updates):
        record = {
            "_jscc_source_id": "src-quality",
            "_jscc_source_name": "Luxoft",
            "_jscc_run_id": "run-quality-1",
            "id": "req-28810",
            "title": "Technical Analyst - Data, Integration and APIs",
            "company": "Luxoft",
            "description": "Work with API design and integration quality.",
            "location": "Bucharest, Romania",
            "source_url": "https://career.luxoft.com/jobs/technical-analyst-28810",
            "_jscc_field_provenance": {
                "title": "JOB_DETAIL_JSONLD",
                "description": "JOB_DETAIL_JSONLD",
                "location": "JOB_DETAIL_JSONLD",
                "date_posted": "JOB_DETAIL_JSONLD",
            },
        }
        record.update(updates)
        return record

    def test_quality_verified_short_description_and_multisite_location_pass(self):
        record = self.quality_record(
            description="Own API delivery.",
            location="Toronto; Atlanta; Chicago; New York; Seattle; South San Francisco HQ",
        )
        assessment = repository.assess_record_quality(record)
        self.assertEqual(assessment["verdict"], "VALID")
        self.assertEqual(assessment["issues"], [])
        self.assertEqual(assessment["field_provenance"]["description"], "JOB_DETAIL_JSONLD")
        self.assertEqual(assessment["source_id"], "src-quality")
        self.assertEqual(assessment["run_id"], "run-quality-1")
        self.assertEqual(len(assessment["posting_key"]), 20)

    def test_quality_rejects_real_social_widget_contamination(self):
        record = self.quality_record(
            title="Technical Analyst Facebook Twitter LinkedIn Mail Add to favorites Share",
            description="Facebook Twitter LinkedIn Mail Add to favorites Share",
        )
        assessment = repository.assess_record_quality(record)
        self.assertEqual(assessment["verdict"], "INVALID")
        self.assertIn("TITLE_UI_CHROME", assessment["issues"])
        self.assertIn("DESCRIPTION_UI_CHROME", assessment["issues"])
        self.assertIsNone(repository.prepare_posting(record))

    def test_quality_missing_or_copied_description_is_not_trusted(self):
        missing = self.quality_record(description="")
        duplicated = self.quality_record(description="Technical Analyst - Data, Integration and APIs")
        cross_card = self.quality_record(
            description="Solutions Architect Toronto",
            _jscc_field_provenance={
                "title": "JOB_DETAIL_JSONLD",
                "description": "LISTING_CARD",
                "location": "LISTING_CARD",
            },
        )
        for record, issue in (
            (missing, "DESCRIPTION_EMPTY"),
            (duplicated, "DESCRIPTION_EQUALS_TITLE"),
            (cross_card, "DESCRIPTION_CARD_CONTEXT"),
        ):
            with self.subTest(issue=issue):
                result = repository.assess_record_quality(record)
                self.assertEqual(result["verdict"], "INCOMPLETE")
                self.assertIn(issue, result["issues"])
                posting = repository.prepare_posting(record)
                self.assertEqual(posting.payload["job_quality"]["verdict"], "INCOMPLETE")
                self.assertEqual(posting.payload.get("description"), record["description"])

    def test_quality_detects_salary_as_location_and_suppresses_source_lifecycle(self):
        contaminated = self.quality_record(
            title="Guide II K-3",
            description="School program lead",
            location="$120,000 USD/year ($60 USD/hour)",
        )
        result = repository.assess_record_quality(contaminated)
        self.assertEqual(result["verdict"], "INVALID")
        self.assertIn("LOCATION_CONTAINS_SALARY", result["issues"])
        self.assertIsNone(repository.prepare_posting(contaminated))

        class Result:
            ok = True
            connector = "public_board"
            records = [contaminated]

        postings, skipped, incomplete, global_gap = repository.project_collection([Result()])
        self.assertEqual(postings, [])
        self.assertEqual(skipped, 1)
        self.assertEqual(incomplete, {"src-quality"})
        self.assertFalse(global_gap)

    def test_quality_future_date_unknown_and_unsafe_url_invalid(self):
        dated = self.quality_record(date_posted="2999-01-01T00:00:00Z")
        assessment = repository.assess_record_quality(
            dated, now=datetime(2026, 11, 13, tzinfo=timezone.utc),
        )
        self.assertEqual(assessment["verdict"], "INCOMPLETE")
        self.assertIn("DATE_FUTURE", assessment["issues"])
        posting = repository.prepare_posting(dated)
        self.assertIsNone(posting.posted_at)
        self.assertNotIn("date_posted", posting.payload)

        unsafe = self.quality_record(source_url="https://user:secret@career.luxoft.com/jobs/28810")
        bad = repository.assess_record_quality(unsafe)
        self.assertEqual(bad["verdict"], "INVALID")
        self.assertIn("URL_UNSAFE", bad["issues"])
        self.assertNotIn("secret", str(bad))
        self.assertIsNone(repository.prepare_posting(unsafe))

    def test_quality_malformed_provenance_is_unknown_not_an_exception(self):
        bad = self.quality_record(_jscc_field_provenance={"description": ["ATS_FIELD"]})
        result = repository.assess_record_quality(bad)
        self.assertEqual(result["verdict"], "INCOMPLETE")
        self.assertEqual(result["field_provenance"]["description"], "UNKNOWN")
        self.assertIn("DESCRIPTION_PROVENANCE_UNKNOWN", result["issues"])

    def test_missing_location_and_listing_title_are_not_fully_verified(self):
        missing = repository.assess_record_quality(self.quality_record(location=""))
        self.assertEqual(missing["verdict"], "INCOMPLETE")
        self.assertIn("LOCATION_EMPTY", missing["issues"])
        listing = self.quality_record()
        listing["_jscc_field_provenance"]["title"] = "LISTING_CARD"
        self.assertIn("TITLE_LISTING_ONLY", repository.assess_record_quality(listing)["issues"])

    def test_quality_unknown_provenance_is_never_claimed_valid(self):
        record = self.quality_record()
        record.pop("_jscc_field_provenance")
        result = repository.assess_record_quality(record)
        self.assertEqual(result["verdict"], "INCOMPLETE")
        self.assertIn("DESCRIPTION_PROVENANCE_UNKNOWN", result["issues"])
        posting = repository.prepare_posting(record)
        self.assertEqual(posting.payload["job_quality"]["field_provenance"]["title"], "UNKNOWN")
        self.assertEqual(posting.payload["job_quality"]["run_id"], "run-quality-1")

    def test_shared_collection_envelope_is_profile_independent(self):
        config = {
            "target_role_families": ["PROJECT_DELIVERY_MANAGEMENT"],
            "target_role_subfamilies": ["project_management"],
            "target_country_codes": ["RO"],
            "excluded_country_codes": ["DE"],
            "work_modes": {"remote": False},
            "excluded_company_patterns": ["owner-secret"],
            "rate_min_eur_day": 999,
            "collection_freshness_hours": 24,
            "source_strategy": "shared",
        }
        shared = repository.shared_collection_config(config)
        self.assertEqual(
            shared["target_role_families"],
            [
                "PROJECT_DELIVERY_MANAGEMENT",
                "SERVICE_OPERATIONS_MANAGEMENT",
                "PRODUCT_AGILE",
                "BUSINESS_ANALYSIS_TRANSFORMATION",
                "CUSTOMER_PROFESSIONAL_SERVICES",
                "TECHNICAL_LEADERSHIP_ARCHITECTURE",
            ],
        )
        self.assertIn("project_management", shared["target_role_subfamilies"])
        self.assertIn("product_owner", shared["target_role_subfamilies"])
        self.assertNotIn("role_groups", shared)
        self.assertEqual(shared["target_country_codes"], [])
        self.assertEqual(shared["excluded_country_codes"], [])
        self.assertNotIn("work_modes", shared)
        self.assertNotIn("excluded_company_patterns", shared)
        self.assertNotIn("rate_min_eur_day", shared)
        self.assertEqual(shared["collection_freshness_hours"], 24)
        self.assertEqual(shared["source_strategy"], "shared")
        self.assertTrue(shared["_jscc_shared_collection"])

    def test_shared_jobspipe_query_count_is_constant(self):
        config = repository.shared_collection_config({
            "collection_freshness_hours": 24,
            "jobspipe_incremental_overlap_minutes": 2,
            "jobspipe_apify_max_items_per_run": 5000,
        })
        specs = optimized.build_query_specs(config, {}, NOW)
        self.assertEqual(list(specs), ["global_scope"])
        self.assertNotIn("job_country_code_or", specs["global_scope"])
        self.assertNotIn("remote", specs["global_scope"])
        self.assertEqual(optimized.allocate_budget({"global_scope": 1000}, 14), {"global_scope": 14})
        apify_specs = apify._query_specs(config)
        self.assertEqual(len(apify_specs), 1)
        self.assertEqual(apify_specs[0][0], "global_scope")
        self.assertNotIn("countries", apify_specs[0][1])
        self.assertNotIn("remote", apify_specs[0][1])

    def test_external_id_precedes_url_and_personal_fields_are_not_persisted(self):
        with patch.object(repository, "_role_family", return_value=("PROJECT_DELIVERY_MANAGEMENT", "matched")):
            posting = repository.prepare_posting({
                "_jscc_source_id": "src-1",
                "_jscc_source_name": "Example",
                "id": "external-42",
                "title": "Technical Project Manager",
                "company": "Example",
                "url": "https://jobs.example/42?utm_source=test",
                "fit": 91,
                "status": "new",
                "pros": ["x"],
                "risks": ["y"],
            })
        self.assertEqual(posting.identity_kind, "EXTERNAL_ID")
        self.assertEqual(posting.identity_value, "external-42")
        self.assertEqual(posting.canonical_url, "https://jobs.example/42")
        for field in repository.PERSONAL_FIELDS:
            self.assertNotIn(field, posting.payload)

    def test_shared_projection_persists_versioned_classification_basis(self):
        posting = repository.prepare_posting({
            "_jscc_source_id": "src-1",
            "_jscc_source_name": "Example",
            "id": "external-77",
            "title": "Technical Project Manager",
            "company": "Example",
            "country_codes": ["RO"],
            "work_mode": "remote",
            "contract_type": "contract",
            "remote_scope": "EU",
            "description": "Bank governance delivery",
        })
        self.assertEqual(posting.role_family, "PROJECT_DELIVERY_MANAGEMENT")
        self.assertEqual(
            posting.role_subfamily,
            ("project_management",),
        )
        self.assertEqual(posting.contract_type, "contract")
        self.assertEqual(posting.remote_scope, "EU")
        alias = repository.prepare_posting({
            "_jscc_source_id": "src-1",
            "_jscc_source_name": "Example",
            "id": "external-78",
            "title": "Technical Project Manager",
            "company": "Example",
            "work_mode": "remote",
            "remote_scope": "worldwide",
        })
        self.assertEqual(alias.remote_scope, "Worldwide")
        conflict = repository.prepare_posting({
            "_jscc_source_id": "src-1", "id": "conflict-1", "title": "Technical Project Manager",
            "company": "Example", "work_mode": "remote", "country_codes": ["RO"],
            "description": "Candidates must reside in Brazil.",
            "_jscc_field_provenance": {"description": "JOB_DETAIL_HTML"},
        })
        self.assertEqual(conflict.remote_scope, "unknown")
        self.assertEqual(conflict.country_codes, ())
        self.assertEqual(conflict.payload["unresolved_remote_country_codes"], ["RO"])
        self.assertEqual(posting.classification_status, "matched")
        self.assertEqual(posting.classification_confidence, 1.0)
        self.assertEqual(posting.classification_version, repository._taxonomy()["taxonomy_version"])
        self.assertEqual(len(posting.evaluation_basis_hash), 64)

        repeated = repository.prepare_posting({
            "_jscc_source_id": "src-1",
            "_jscc_source_name": "Example",
            "id": "external-77",
            "title": "Technical Project Manager",
            "company": "Example",
            "country_codes": ["RO"],
            "work_mode": "remote",
            "contract_type": "contract",
            "remote_scope": "EU",
            "description": "Bank governance delivery",
        })
        self.assertEqual(posting.evaluation_basis_hash, repeated.evaluation_basis_hash)

    def test_work_mode_uses_canonical_nomenclature(self):
        with patch.object(repository, "_nomenclatures", return_value={
            "domains": {
                "work_modes": {
                    "values": [
                        {"code": "remote", "label": "Remote", "aliases": [], "active": True},
                        {"code": "hybrid", "label": "Hibrid", "aliases": ["Hybrid"], "active": True},
                        {"code": "onsite", "label": "Onsite", "aliases": ["On-site"], "active": True},
                    ]
                }
            }
        }):
            self.assertEqual(repository._work_mode({"work_mode": "Hybrid"}), "hybrid")
            self.assertEqual(repository._work_mode({"mode": "Onsite"}), "onsite")
            self.assertEqual(repository._work_mode({"work_mode": "provider-special"}), "unknown")
            self.assertEqual(repository._work_mode({"work_mode": "hybrid", "remote": True}), "hybrid")
            self.assertEqual(repository._work_mode({"remote": True, "hybrid": True}), "unknown")

    def test_url_is_fallback_identity(self):
        with patch.object(repository, "_role_family", return_value=("UNKNOWN", "unknown")):
            posting = repository.prepare_posting({
                "_jscc_source_id": "src-1",
                "_jscc_source_name": "Example",
                "title": "Project Coordinator",
                "company": "Example",
                "url": "https://jobs.example/42",
            })
        self.assertEqual(posting.identity_kind, "CANONICAL_URL")
        self.assertEqual(posting.identity_value, "https://jobs.example/42")

    def test_record_without_identity_is_rejected(self):
        with patch.object(repository, "_role_family", return_value=("UNKNOWN", "unknown")):
            posting = repository.prepare_posting({
                "_jscc_source_id": "src-1",
                "_jscc_source_name": "Example",
                "title": "Project Manager",
                "company": "Example",
            })
        self.assertIsNone(posting)


class SharedCorpusRepositoryTests(unittest.TestCase):
    def posting(self, source_id="src-a", external_id="req-1", url="https://jobs.example/1"):
        return repository.SharedPosting(
            source_id=source_id,
            source_name=source_id,
            external_job_id=external_id,
            canonical_url=url,
            identity_kind="EXTERNAL_ID",
            identity_value=external_id,
            title="Project Manager",
            company="Example",
            location="Bucharest",
            country_codes=("RO",),
            work_mode="hybrid",
            role_family="PROJECT_DELIVERY_MANAGEMENT",
            posted_at=NOW,
            repost_of_external_job_id=None,
            payload={"job_quality": {"verdict": "VALID"}},
        )

    def test_new_source_posting_creates_canonical_job(self):
        cursor = FakeCursor([None, None])
        posting = self.posting()
        job_id, created = repository._upsert_posting(cursor, posting, "run-1", NOW)
        self.assertTrue(created)
        self.assertEqual(job_id, repository._job_id(posting))
        sql = "\n".join(query for query, _ in cursor.queries)
        self.assertIn("INSERT INTO canonical_jobs", sql)
        self.assertIn("INSERT INTO source_postings", sql)

    def test_new_requisition_id_same_source_is_not_auto_repost(self):
        cursor = FakeCursor([None, None])
        posting = self.posting(external_id="req-new")
        _, created = repository._upsert_posting(cursor, posting, "run-2", NOW)
        self.assertTrue(created)
        insert = next((params for query, params in cursor.queries if "INSERT INTO source_postings" in query), None)
        self.assertIsNotNone(insert)
        self.assertIsNone(insert[12])

    def test_explicit_repost_resolves_only_existing_same_source_predecessor(self):
        predecessor_id = "00000000-0000-0000-0000-000000000060"
        cursor = FakeCursor([(predecessor_id,)])
        posting = self.posting(source_id="src-a", external_id="req-new")
        posting = repository.SharedPosting(
            **{**posting.__dict__, "repost_of_external_job_id": "req-old"}
        )
        resolved = repository._resolve_repost(cursor, posting)
        self.assertEqual(resolved, predecessor_id)
        query, params = cursor.queries[0]
        self.assertIn("FROM source_postings", query)
        self.assertIn("identity_kind = 'EXTERNAL_ID'", query)
        self.assertEqual(params, ("src-a", "req-old"))

    def test_ids_are_deterministic_for_same_posting(self):
        posting = self.posting()
        self.assertEqual(repository._posting_id(posting), repository._posting_id(posting))
        self.assertEqual(repository._job_id(posting), repository._job_id(posting))
        same_url_other_source = self.posting(source_id="src-b", external_id="req-b")
        same_source_new_req = self.posting(source_id="src-a", external_id="req-2")
        self.assertNotEqual(repository._job_id(posting), repository._job_id(same_url_other_source))
        self.assertNotEqual(repository._job_id(posting), repository._job_id(same_source_new_req))
        self.assertNotEqual(repository._posting_id(posting), repository._posting_id(same_url_other_source))

    def test_external_id_promotes_existing_same_source_url_identity(self):
        existing_posting = "00000000-0000-0000-0000-000000000070"
        existing_job = "00000000-0000-0000-0000-000000000071"
        cursor = FakeCursor([None, (existing_posting, existing_job)])
        job_id, created = repository._upsert_posting(
            cursor,
            self.posting(source_id="src-a", external_id="req-promoted"),
            "run-promote",
            NOW,
        )
        self.assertFalse(created)
        self.assertEqual(job_id, existing_job)
        identity_update = next(
            (params for query, params in cursor.queries if "SET identity_kind = 'EXTERNAL_ID'" in query),
            None,
        )
        self.assertEqual(identity_update, ("req-promoted", "req-promoted", existing_posting))
        self.assertFalse(any("INSERT INTO source_postings" in query for query, _ in cursor.queries))

    def test_missing_external_id_reuses_unique_same_source_url_without_demotion(self):
        existing_posting = "00000000-0000-0000-0000-000000000080"
        existing_job = "00000000-0000-0000-0000-000000000081"
        cursor = FakeCursor([None, (existing_posting, existing_job)])
        posting = self.posting(source_id="src-a", external_id=None)
        posting = repository.SharedPosting(
            **{**posting.__dict__, "identity_kind": "CANONICAL_URL", "identity_value": posting.canonical_url}
        )
        job_id, created = repository._upsert_posting(cursor, posting, "run-fallback", NOW)
        self.assertFalse(created)
        self.assertEqual(job_id, existing_job)
        update_sql = next(
            query for query, _ in cursor.queries
            if "SET source_name" in query
        )
        self.assertIn("external_job_id = COALESCE", update_sql)
        self.assertFalse(any("INSERT INTO source_postings" in query for query, _ in cursor.queries))

    def test_exact_cross_source_url_reuses_canonical_job(self):
        existing_job = "00000000-0000-0000-0000-000000000099"
        cursor = FakeCursor([None, None, (existing_job,)])
        job_id, created = repository._upsert_posting(
            cursor,
            self.posting(source_id="src-b", external_id="req-b"),
            "run-3",
            NOW,
        )
        self.assertTrue(created)
        self.assertEqual(job_id, existing_job)
        sql = "\n".join(query for query, _ in cursor.queries)
        self.assertNotIn("INSERT INTO canonical_jobs", sql)

    def test_projection_gap_suppresses_lifecycle_for_affected_source(self):
        class Result:
            ok = True
            connector = "example"
            records = [{
                "_jscc_source_id": "src-a",
                "_jscc_source_name": "Example",
                "title": "Project Manager",
                "company": "Example",
            }]

        postings, skipped, incomplete, global_gap = repository.project_collection([Result()])
        self.assertEqual(postings, [])
        self.assertEqual(skipped, 1)
        self.assertEqual(incomplete, {"src-a"})
        self.assertFalse(global_gap)

    def test_non_mapping_projection_gap_is_global_fail_safe(self):
        class Result:
            ok = True
            connector = "example"
            records = ["not-a-record"]

        postings, skipped, incomplete, global_gap = repository.project_collection([Result()])
        self.assertEqual(postings, [])
        self.assertEqual(skipped, 1)
        self.assertEqual(incomplete, set())
        self.assertTrue(global_gap)

    def test_only_complete_sources_advance_lifecycle(self):
        plan = [
            {"source_id": "src-a", "outcome": "success"},
            {"source_id": "src-b", "outcome": "success_empty"},
            {"source_id": "src-c", "outcome": "partial"},
            {"source_id": "src-d", "outcome": "failed"},
            {"source_id": "src-e", "outcome": "blocked"},
        ]
        self.assertEqual(repository._complete_source_ids(plan), {"src-a", "src-b"})

    def test_database_binding_is_fail_closed(self):
        expected, _ = repository.expected_database({
            "APP_ENV": "dev",
            "NILE_DATABASE_URL": "postgresql://u:p@db.example/jobsearch_dev",
        })
        self.assertEqual(expected, "jobsearch_dev")
        with self.assertRaisesRegex(repository.SharedCorpusError, "mismatch"):
            repository.expected_database({
                "APP_ENV": "dev",
                "NILE_DATABASE_URL": "postgresql://u:p@db.example/jobsearch_prod",
            })

    def test_cloud_runtime_without_db_binding_fails(self):
        with self.assertRaisesRegex(repository.SharedCorpusError, "NILE_DATABASE_URL"):
            repository.persist_collection(
                [],
                [],
                run_id="run",
                now=NOW,
                env={"APP_ENV": "dev", "JSCC_RUNTIME_MODE": "container"},
            )

    def test_local_without_db_binding_is_explicit_noop(self):
        result = repository.persist_collection([], [], run_id="run", now=NOW, env={})
        self.assertEqual(result["status"], "local_not_configured")

    def test_persist_collection_preserves_exact_connection_string_and_db_identity(self):
        seen = {}
        cursor = FakeCursor([("jobsearch_dev",), (False,)])

        class CursorContext:
            def __enter__(self):
                return cursor

            def __exit__(self, exc_type, exc, tb):
                return False

        class Connection:
            def cursor(self):
                return CursorContext()

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

        def connect(connection_string):
            seen["connection_string"] = connection_string
            return Connection()

        url = "postgresql://user:p%20x@db.example/jobsearch_dev?sslmode=require"
        result = repository.persist_collection(
            [],
            [],
            run_id="run-db",
            now=NOW,
            env={"APP_ENV": "dev", "NILE_DATABASE_URL": url},
            connect=connect,
        )
        self.assertEqual(result["status"], "persisted")
        self.assertEqual(seen["connection_string"], url)

    def test_dev_progress_updates_only_existing_running_row(self):
        from contextlib import nullcontext
        class ProgressCursor(FakeCursor):
            def execute(self, sql, params=None):
                super().execute(sql, params)
                if sql.lstrip().startswith("UPDATE"):
                    self.rowcount = count
                return self
        class Connection:
            def cursor(self):
                return nullcontext(cursor)
        env = {"APP_ENV":"dev","NILE_DATABASE_URL":"postgresql://u:p@db.example/jobsearch_dev"}
        snapshot = {"run_id":"owned-run","status":"in_progress","records_inspected":12}
        count = 1
        cursor = ProgressCursor([("jobsearch_dev",)])
        repository.persist_run_progress(snapshot,env=env,connect=lambda _:nullcontext(Connection()))
        sql, params = cursor.queries[-1]
        self.assertIn("WHERE run_id=%s AND status='running'",sql)
        self.assertEqual(params[1:],(12,"owned-run"))
        count = 0
        cursor = ProgressCursor([("jobsearch_dev",)])
        with self.assertRaisesRegex(repository.SharedCorpusError,"owned running row"):
            repository.persist_run_progress(snapshot,env=env,connect=lambda _:nullcontext(Connection()))
        cursor = ProgressCursor([("jobsearch_dev",),(snapshot,)])
        self.assertEqual(repository.read_operational_run("owned-run",env=env,connect=lambda _:nullcontext(Connection())),snapshot)

    def test_incomplete_posting_retains_existing_content(self):
        posting = self.posting()
        posting = repository.SharedPosting(**{
            **posting.__dict__, "payload": {"job_quality": {"verdict": "INCOMPLETE"}},
        })
        cursor = FakeCursor([("post-1", "job-1")])
        self.assertEqual(repository._upsert_posting(cursor, posting, "run", NOW), ("job-1", False))
        updates = [sql for sql, _ in cursor.queries if sql.startswith("UPDATE")]
        self.assertEqual(len(updates), 2)
        self.assertTrue(all("last_seen_at" in sql for sql in updates))
        self.assertTrue(all("payload =" not in sql and "location =" not in sql for sql in updates))

    def test_incomplete_cross_source_posting_does_not_replace_canonical_content(self):
        posting = self.posting(source_id="src-b")
        posting = repository.SharedPosting(**{
            **posting.__dict__, "payload": {"job_quality": {"verdict": "INCOMPLETE"}},
        })
        cursor = FakeCursor([None, None, ("job-1",)])
        self.assertEqual(repository._upsert_posting(cursor, posting, "run", NOW), ("job-1", True))
        update = next(sql for sql, _ in cursor.queries if sql.startswith("UPDATE canonical_jobs"))
        self.assertNotIn("payload =", update)

    def test_canonical_upsert_versions_only_on_semantic_basis_change(self):
        cursor = FakeCursor([("post-1", "job-1")])
        posting = self.posting()
        posting = repository.SharedPosting(
            **{
                **posting.__dict__,
                "classification_version": "2026.09.25-1",
                "evaluation_basis_hash": "a" * 64,
            }
        )
        repository._upsert_posting(cursor, posting, "run-version", NOW)
        update_sql = next(
            query for query, _ in cursor.queries
            if "UPDATE canonical_jobs" in query
        )
        self.assertIn(
            "WHEN evaluation_basis_hash IS DISTINCT FROM %s THEN job_version + 1",
            update_sql,
        )
        params = next(
            params for query, params in cursor.queries
            if "UPDATE canonical_jobs" in query
        )
        self.assertEqual(params[0], "a" * 64)
        self.assertEqual(params[14], "a" * 64)

    def test_lifecycle_sql_is_two_stage_and_sets_90_day_retention(self):
        cursor = FakeCursor()
        repository._advance_lifecycle(cursor, {"src-a"}, "run-life", NOW)
        sql = "\n".join(query for query, _ in cursor.queries)
        self.assertIn("WHEN lifecycle_status = 'ACTIVE' THEN 'UNCONFIRMED'", sql)
        self.assertIn("WHEN lifecycle_status = 'UNCONFIRMED' THEN 'INACTIVE'", sql)
        self.assertIn("interval '90 days'", sql)
        self.assertIn("seen_run_id IS DISTINCT FROM", sql)

    def test_migration_encodes_identity_lifecycle_and_retention_contracts(self):
        sql = (ROOT / "command-api/migrations/002_shared_job_corpus.sql").read_text(encoding="utf-8")
        self.assertIn("UNIQUE(source_id, identity_kind, identity_value)", sql)
        self.assertIn("'ACTIVE', 'UNCONFIRMED', 'INACTIVE'", sql)
        self.assertIn("retention_until", sql)
        self.assertIn("repost_of_posting_id uuid,", sql)
        self.assertIn("CHECK (repost_of_posting_id IS NULL OR repost_of_posting_id <> posting_id)", sql)
        self.assertNotIn("ALTER TABLE public.source_postings", sql)
        self.assertNotIn("source_postings_repost_fk", sql)
        self.assertIn("work_mode IN ('remote', 'hybrid', 'onsite', 'unknown')", sql)
        self.assertIn("identity_value = external_job_id", sql)
        self.assertIn("identity_value = canonical_url", sql)
        self.assertIn("ON DELETE RESTRICT", sql)


if __name__ == "__main__":
    unittest.main()

class RetrieveCoverageSnapshotTests(unittest.TestCase):
    def test_snapshot_preserves_missing_and_observed_scope(self):
        now = datetime(2026, 11, 14, tzinfo=timezone.utc)
        key = "a" * 64
        missing = "b" * 64
        cursor = FakeCursor([({"collection_freshness_hours": 24},), (key, "run-1", now, 5, 2)])
        result = repository._coverage_snapshot(cursor, {"scopes": [{"scope_key": key}, {"scope_key": missing}]}, now)
        self.assertEqual([x["state"] for x in result], ["SUFFICIENT", "INSUFFICIENT"])
        self.assertEqual(result[0]["last_usable_run_id"], "run-1")
        self.assertIsNone(result[1]["last_usable_run_id"])


class CanonicalPublicationCountTests(unittest.TestCase):
    def test_canonical_publication_uses_exact_run_and_preferred_posting_order(self):
        cursor = FakeCursor([("src-a",2),("src-b",1)])
        counts = repository._canonical_publication_counts(cursor,"run-42")
        self.assertEqual(counts,{"src-a":2,"src-b":1})
        sql,params = cursor.queries[0]
        self.assertEqual(params,("run-42",))
        self.assertIn("SELECT DISTINCT job_id",sql)
        self.assertIn("seen_run_id=%s",sql)
        self.assertIn("last_seen_at DESC, posting_id ASC",sql)
        self.assertIn("j.lifecycle_status='ACTIVE'",sql)


class ContractEvidenceRegressionTests(unittest.TestCase):
    def test_workload_only_does_not_prove_permanent_contract(self):
        for raw in ["full-time", "FULL_TIME", "Full Time", "part-time"]:
            with self.subTest(raw=raw):
                self.assertEqual(repository._contract_type({"employment_statuses":[raw],"contract_type":"permanent"}),"unknown")
        self.assertEqual(repository._contract_type({"employment_statuses":["FULL_TIME","Permanent"]}),"permanent")
        self.assertEqual(repository._contract_type({"employment_statuses":["FULL_TIME","B2B"]}),"contract")

    def test_remote_ok_mixed_tags_do_not_prove_permanent(self):
        raw = {"id":"remote-ok:42", "employment_statuses":["project management","full time","agile"], "contract_type":"permanent"}
        self.assertTrue(repository._workload_only(raw))
        self.assertEqual(repository._contract_type(raw),"unknown")
        for tag, expected in [("permanent","permanent"),("B2B","contract"),("freelance","freelance")]:
            evidence = {**raw, "contract_type":"unknown", "employment_statuses":[*raw["employment_statuses"],tag]}
            self.assertFalse(repository._workload_only(evidence))
            self.assertEqual(repository._contract_type(evidence),expected)
