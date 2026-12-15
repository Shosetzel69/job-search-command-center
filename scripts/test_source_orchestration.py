import copy
import json
import os
import tempfile
import unittest
from contextlib import ExitStack
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError
from unittest.mock import patch, MagicMock

import job_search as engine
import job_search_jobicy as jobicy
import job_search_optimized as optimized
import job_search_runner as runner
import source_orchestration as orchestration
from job_identity import deduplicate

NOW = datetime(2026, 9, 6, 16, tzinfo=timezone.utc)
CONFIG = {"schema_version": "1.0", "source_strategy": "all active sources equally",
          "jobspipe_mode": "apify", "freshness_hours": 24,
          "target_regions": [], "target_country_codes": ["RO"],
          "excluded_regions": [], "excluded_country_codes": [],
          "target_role_families": ["PROJECT_DELIVERY_MANAGEMENT"],
          "target_role_subfamilies": ["project_management"]}
CATALOG = {"sources": [
    {"name": "JobsPipe", "url": "https://jobspipe.dev/", "active": True},
    {"name": "Jobicy", "url": "https://jobicy.com/", "active": True},
    {"name": "Unimplemented", "url": "ftp://example.com/jobs", "active": True},
    {"name": "Inactive", "url": "https://inactive.example/", "active": False},
]}


def record(provider="jobspipe", id="1"):
    return {"id": id, "title": "IT Project Manager", "company": "Example",
            "location": "Worldwide", "remote": True, "description": "IT delivery",
            "date_posted": NOW.isoformat(), "sources": [{"provider": provider}],
            "source_url": f"https://{provider}.example/jobs/{id}"}


class OrchestrationTests(unittest.TestCase):
    def test_remote_in_europe_is_provider_alias(self):
        catalog = {"sources": [
            {"id": "wwr", "name": "We Work Remotely", "url": "https://weworkremotely.com/", "active": True},
            {"id": "rie", "name": "Remote in Europe", "url": "https://remoteineurope.com/", "active": True},
        ]}
        plan = orchestration.build_plan(catalog)
        alias = next(item for item in plan if item["source_id"] == "rie")
        self.assertEqual(alias["status"], "skipped")
        self.assertEqual(alias["outcome"], "skipped")
        self.assertEqual(alias["provider_alias"], "We Work Remotely")
        orchestration.finalize_source_outcomes(plan, "alias-unit")

    def test_access_control_sources_are_policy_excluded(self):
        for name in ("Arc.dev", "Welcome to the Jungle", "CGI"):
            self.assertTrue(orchestration.policy_excluded({"name": name}))

    def test_dq01_review_holds_are_dev_only_and_prevent_collection(self):
        rows = [{"id": sid, "name": reason.split(":", 1)[0],
                 "url": "https://example.com/jobs", "active": True,
                 "validation_status": "validated", "approval_status": "approved"}
                for sid, reason in orchestration.DEV_SOURCE_REVIEW_HOLDS.items()]
        snapshot = {"sources": rows}
        before = copy.deepcopy(snapshot)
        self.assertEqual(len(rows), 13)
        with patch.dict(os.environ, {"APP_ENV": "dev"}):
            plan = orchestration.build_plan(snapshot)
        self.assertTrue(all(x["status"] == "inactive" and not x["active"]
                            and x["outcome"] == "validation_pending" for x in plan))
        self.assertEqual(snapshot, before)
        with patch.dict(os.environ, {"APP_ENV": "prod"}):
            prod_plan = orchestration.build_plan({"sources": [rows[0]]})
        self.assertEqual(prod_plan[0]["status"], "pending")
        with patch.dict(os.environ, {"APP_ENV": "dev"}):
            control = orchestration.build_plan({"sources":[{"id":"src-07fe3d5c",
                "name":"Infinity Quest","url":"https://www.i-q.net/","active":True}]})
        self.assertEqual(control[0]["status"], "pending")

    def test_generic_ats_roots_are_deferred_providers(self):
        catalog = {"sources": [
            {"id": "r", "name": "Recruitee", "url": "https://recruitee.com/", "active": True},
            {"id": "b", "name": "BambooHR", "url": "https://www.bamboohr.com/", "active": True},
            {"id": "e", "name": "Eightfold", "url": "https://eightfold.ai/", "active": True},
        ]}
        plan = orchestration.build_plan(catalog)
        self.assertEqual([item["outcome"] for item in plan], ["deferred_provider", "deferred_provider", "deferred_provider"])

    def test_dev_admin_zoho_activation_is_operational_and_no_implicit_pilot_expansion(self):
        import os
        catalog = json.loads((engine.ROOT / "data/sources.json").read_text(encoding="utf-8"))
        labels = ("HR Plus", "MADIFF", "Matritel", "MyEmployment")
        selected = [copy.deepcopy(next(row for row in catalog["sources"] if row["name"] == label))
                    for label in labels]
        with patch.dict(os.environ, {"APP_ENV": "dev", "JSCC_DEV_OSF_ENABLED": "0"}):
            original = orchestration.build_plan({"sources": selected})
            self.assertTrue(all(item["status"] == "inactive" for item in original))
            self.assertTrue(all(item["records"] == 0 for item in original))
            for source in selected:
                source.update(validation_status="validated", approval_status="approved", active=True)
            admitted = orchestration.build_plan({"sources": selected})
            self.assertEqual([item["source"] for item in admitted], list(labels))
            for item in admitted:
                self.assertEqual(item["status"], "pending")
                self.assertTrue(item["active"])
                self.assertEqual(item["connector"], "zoho_recruit")
                self.assertEqual(item["connector_config"]["career_url"], next(
                    row["url"] for row in selected if row["name"] == item["source"]))
            with patch.object(orchestration.zoho_recruit, "collect_result", return_value=[
                    engine.CollectionResult("zoho_recruit", "public", True, [], 0)]) as collect:
                results, _, _ = orchestration.collect_api_sources(
                    {"jobspipe_mode": "disabled"}, {"usage": {}}, NOW, [admitted[0]])
                self.assertTrue(results[0].ok)
                self.assertEqual(collect.call_args.args[0], selected[0]["url"])
            selected[0]["active"] = False
            self.assertEqual(orchestration.build_plan({"sources": [selected[0]]})[0]["status"], "inactive")
            selected[1]["approval_status"] = "pending"
            self.assertEqual(orchestration.build_plan({"sources": [selected[1]]})[0]["status"], "inactive")
        for env_name in ("test", "prod"):
            with patch.dict(os.environ, {"APP_ENV": env_name, "JSCC_DEV_OSF_ENABLED": "1"}):
                no_promotion = orchestration.build_plan({"sources": selected})
            self.assertTrue(all(item["status"] == "inactive" for item in no_promotion))

    def test_dynamic_public_zoho_route_for_new_admin_source_requires_dev_governance(self):
        import os
        source = {
            "id": "src-new-public-board", "name": "New Public Employer",
            "url": "https://new-tenant.zohorecruit.com/careers",
            "active": True, "validation_status": "validated", "approval_status": "approved",
        }
        with patch.dict(os.environ, {"APP_ENV": "dev"}):
            ready = orchestration.build_plan({"sources": [source]})[0]
            self.assertEqual(ready["connector"], "zoho_recruit")
            self.assertEqual(ready["status"], "pending")
            self.assertEqual(ready["connector_config"]["career_url"], source["url"])
            for invalid in [
                "http://new-tenant.zohorecruit.com/careers",
                "https://new-tenant.zohorecruit.com/private",
                "https://new-tenant.zohorecruit.com/careers?token=secret",
                "https://evil@new-tenant.zohorecruit.com/careers",
                "https://new-tenant.zohorecruit.com:444/careers",
            ]:
                with self.subTest(invalid=invalid):
                    bad = orchestration.build_plan({"sources": [{**source, "url":invalid}]})[0]
                    self.assertEqual(bad["status"], "inactive")
            for field, value in [("active", False), ("validation_status", "pending"),
                                 ("approval_status", "pending")]:
                blocked = orchestration.build_plan({"sources": [{**source, field:value}]})[0]
                self.assertEqual(blocked["status"], "inactive", field)
        with patch.dict(os.environ, {"APP_ENV": "prod"}):
            self.assertEqual(orchestration.build_plan({"sources": [source]})[0]["status"], "inactive")

    def test_admin_zoho_never_enables_credential_gated_route(self):
        import os
        item = {"name": "Credential Zoho", "id": "src-credential-test",
                "url": "https://credential-tenant.zohorecruit.com/careers",
                "active": True, "validation_status": "validated",
                "approval_status": "approved"}
        route = {"connector": "zoho_recruit", "career_url": item["url"],
                 "enabled": False, "disabled_reason": "connector_requires_credentials"}
        with patch.dict(os.environ, {"APP_ENV":"dev"}), patch.dict(
                orchestration.ATS_ROUTES, {"Credential Zoho": route}):
            result = orchestration.build_plan({"sources":[item]})[0]
        self.assertEqual(result["status"], "inactive")
        self.assertEqual(result["outcome"], "blocked_credentials")

    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        root = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        for module, name, filename in [(engine, "JOBS_PATH", "jobs.json"),
            (engine, "STATUS_PATH", "run-status.json"), (engine, "CONFIG_PATH", "search-config.json"),
            (optimized, "STATE_PATH", "state.json"), (runner, "HISTORY_PATH", "run-history.json"),
            (orchestration, "SOURCES_PATH", "sources.json")]:
            self.stack.enter_context(patch.object(module, name, root / filename))
        engine.CONFIG_PATH.write_text(json.dumps(CONFIG))
        orchestration.SOURCES_PATH.write_text(json.dumps(CATALOG))
        self.apify = self.stack.enter_context(patch.object(orchestration.apify, "collect", return_value=[engine.CollectionResult("jobspipe-apify", "target", True, [record()], 1)]))
        self.jobicy = self.stack.enter_context(patch.object(orchestration.jobicy, "collect", return_value=[engine.CollectionResult("jobicy", "latest_200", True, [record("Jobicy", "2")], 1)]))
        self.direct = self.stack.enter_context(patch.object(orchestration.optimized, "collect_incremental"))

    def run_search(self, config=None):
        code = orchestration.run(config or CONFIG, NOW)
        runner.append_run_history()
        runner.stamp_jobs_provenance()
        return code, json.loads(engine.STATUS_PATH.read_text())

    def test_all_active_sources_run_and_history_reports_real_coverage(self):
        code, status = self.run_search()
        self.assertEqual(code, 0)
        self.apify.assert_called_once()
        self.jobicy.assert_called_once()
        self.assertEqual(status["sources_configured"], 4)
        self.assertEqual(status["sources_active"], 3)
        self.assertEqual(status["sources_processed"], 2)
        self.assertEqual(status["sources_attempted"], 2)
        self.assertEqual(status["sources_succeeded"], 2)
        self.assertEqual(status["sources_unsupported"], 1)
        self.assertEqual(status["sources_inactive"], 1)
        results = {item["source"]: item for item in status["source_results"]}
        self.assertEqual(results["JobsPipe"]["outcome"], "success")
        self.assertEqual(results["Jobicy"]["outcome"], "success")
        self.assertEqual(results["Unimplemented"]["outcome"], "failed")
        self.assertEqual(results["Unimplemented"]["error_code"], "CONFIG_ERROR")
        self.assertEqual(results["Unimplemented"]["failure_stage"], "preflight")
        self.assertEqual(results["Inactive"]["outcome"], "disabled_config")
        self.assertTrue(all(len(item["source_execution_id"]) == 24 for item in status["source_results"]))
        self.assertEqual(status["source_outcome_schema_version"], "1.0")
        self.assertEqual(status["status"], "completed_with_errors")
        self.assertEqual(json.loads(engine.JOBS_PATH.read_text())["results"], 1)
        history = json.loads(runner.HISTORY_PATH.read_text())["runs"][0]
        self.assertEqual(history["sources_attempted"], 2)
        self.assertEqual(history["source_strategy"], CONFIG["source_strategy"])
        jobs = json.loads(engine.JOBS_PATH.read_text())
        self.assertEqual(jobs["run_id"], status["run_id"])
        self.assertEqual(jobs["run_status"], status["status"])
        runner.validate_history()
        engine.validate_output()

    def test_dev_nile_only_never_generates_or_reads_jobs_snapshot(self):
        evidence = {"status": "persisted", "records_projected": 2, "records_skipped": 0,
                    "postings_created": 1, "postings_updated": 1,
                    "canonical_publication_by_preferred_source": {"jobicy": 1},
                    "lifecycle_advanced": 0}
        runtime = {"APP_ENV": "dev", "CLOUD_RUN_JOB": "jscc-search-dev",
                   "GCP_RUNTIME_BUCKET": "jscc-dev-runtime-828902654738"}
        with patch.dict(os.environ, runtime), patch.object(
                orchestration.shared_corpus, "persist_collection", return_value=evidence), patch.object(
                orchestration.shared_corpus, "persist_run_progress") as progress, patch.object(
                orchestration.shared_corpus, "persist_operational_run", return_value={"status":"persisted"}) as persist, patch.object(
                orchestration.shared_corpus, "read_operational_run", side_effect=lambda run_id:json.loads(engine.STATUS_PATH.read_text())), patch.object(
                engine, "process_records", side_effect=AssertionError("legacy processing")), patch.object(
                optimized, "merge_with_existing", side_effect=AssertionError("legacy merge")):
            code = orchestration.run(CONFIG, NOW)
            runner.persist_terminal_evidence()
            status = json.loads(engine.STATUS_PATH.read_text())
            progress.assert_called()
            persist.assert_called_once()
            self.assertFalse(runner.HISTORY_PATH.exists())
            self.assertEqual(code, 0)
            self.assertFalse(engine.JOBS_PATH.exists())
            self.assertEqual(status["jobs_published"], 1)
            self.assertEqual(status["records_inspected"], 2)
            self.assertEqual(status["excluded"], 0)
            self.assertEqual(status["canonical_publication"]["canonical_jobs_published_this_run"], 1)
            runner.validate_history()
            runner.validate_dev_output()
            self.assertFalse(runner.stamp_jobs_provenance())

    def test_dev_nile_only_rejects_unmeasured_publication(self):
        runtime = {"APP_ENV": "dev", "CLOUD_RUN_JOB": "jscc-search-dev",
                   "GCP_RUNTIME_BUCKET": "jscc-dev-runtime-828902654738"}
        with patch.dict(os.environ, runtime), patch.object(
                orchestration.shared_corpus, "persist_collection", return_value={"status": "local_not_configured"}), patch.object(
                orchestration.shared_corpus, "persist_run_progress"):
            with self.assertRaisesRegex(RuntimeError, "publication evidence unavailable"):
                orchestration.run(CONFIG, NOW)
            self.assertFalse(engine.JOBS_PATH.exists())

    def test_shared_corpus_receives_tagged_records_and_status(self):
        evidence = {
            "status": "persisted",
            "records_projected": 2,
            "records_skipped": 0,
            "postings_created": 2,
            "postings_updated": 0,
            "lifecycle_advanced": 0,
            "complete_sources": 2,
        }
        with patch.object(orchestration.shared_corpus, "persist_collection", return_value=evidence) as persist:
            _, status = self.run_search()

        collection, plan = persist.call_args.args[:2]
        tagged = [
            record
            for result in collection
            if result.ok
            for record in result.records
        ]
        self.assertTrue(tagged)
        self.assertTrue(all(record.get("_jscc_source_id") for record in tagged))
        self.assertTrue(all(record.get("_jscc_source_name") for record in tagged))
        self.assertEqual(status["shared_corpus"], evidence)
        self.assertTrue(any(item.get("outcome") == "success" for item in plan))

    def test_failure_is_isolated(self):
        self.apify.side_effect = RuntimeError("provider unavailable")
        code, status = self.run_search()
        self.assertEqual(code, 0)
        self.assertEqual(status["sources_failed"], 1)
        self.assertEqual(status["failed_sources"], ["JobsPipe"])
        jobs_pipe = next(item for item in status["source_results"] if item["source"] == "JobsPipe")
        self.assertEqual(jobs_pipe["outcome"], "failed")
        self.assertEqual(jobs_pipe["error_code"], "CONNECTOR_ERROR")
        self.assertEqual(jobs_pipe["failure_stage"], "fetch")
        self.assertEqual(status["jobs_published"], 1)
        self.assertEqual(json.loads(engine.JOBS_PATH.read_text())["jobs"][0]["source"], "Jobicy")

    def test_partial_queries_preserve_usable_records_without_hard_failure(self):
        self.apify.return_value.append(engine.CollectionResult("jobspipe-apify", "remote", False, [], 0, "timeout"))
        _, status = self.run_search()
        self.assertEqual(status["sources_attempted"], 2)
        self.assertEqual(status["sources_failed"], 0)
        self.assertEqual(status["sources_partial"], 1)
        jobs_pipe = next(item for item in status["source_results"] if item["source"] == "JobsPipe")
        self.assertEqual(jobs_pipe["outcome"], "partial")
        self.assertEqual(jobs_pipe["records"], 1)
        self.assertEqual(jobs_pipe["subresult_failure_counts"], {"fetch:CONNECTOR_ERROR:-": 1})
        self.assertEqual(status["records_inspected"], 2)

    def test_disabled_jobspipe_does_not_disable_other_sources(self):
        _, status = self.run_search({**CONFIG, "jobspipe_mode": "disabled"})
        self.apify.assert_not_called()
        self.direct.assert_not_called()
        self.jobicy.assert_called_once()
        self.assertEqual(status["sources"], ["Jobicy"])
        self.assertEqual(status["sources_skipped"], 1)
        # F520-06: disabled transport is retained as a catalog skip but
        # is NEVER part of the executable progress denominator.
        progress = status["progress"]
        self.assertEqual(progress["sources_total"], 1)
        self.assertEqual(progress["sources_processed"], 1)
        self.assertEqual(progress["sources_good"], 1)
        self.assertEqual(progress["sources_skipped"], 0)
        self.assertEqual(progress["sources_skipped_preflight"], 1)
        self.assertEqual(progress["percent"], 100)
        jobs_pipe = next(item for item in status["source_results"] if item["source"] == "JobsPipe")
        self.assertEqual(jobs_pipe["outcome"], "disabled_config")

    def test_catalog_inactive_and_deleted_provider_do_not_call(self):
        catalog = copy.deepcopy(CATALOG)
        catalog["sources"][0]["active"] = False
        catalog["sources"] = [source for source in catalog["sources"] if source["name"] != "Jobicy"]
        orchestration.SOURCES_PATH.write_text(json.dumps(catalog))
        _, status = self.run_search()
        self.apify.assert_not_called()
        self.jobicy.assert_not_called()
        self.assertEqual(status["sources_attempted"], 0)

    def test_policy_excluded_monster_is_never_attempted_even_if_catalog_active(self):
        catalog = copy.deepcopy(CATALOG)
        catalog["sources"].append({"name": "Monster", "url": "https://www.monster.com/jobs/", "active": True})
        plan = orchestration.build_plan(catalog)
        monster = next(item for item in plan if item["source"] == "Monster")
        self.assertFalse(monster["active"])
        self.assertEqual(monster["status"], "inactive")
        self.assertEqual(monster["outcome"], "excluded_policy")
        self.assertTrue(monster["policy_excluded"])
        self.assertIn("project source policy", monster["error"])

    def test_non_enumerable_matching_platforms_are_policy_excluded(self):
        catalog = {"sources": [
            {"name": "Head Hunting IT", "url": "https://www.headhuntingit.com/", "active": True},
            {"name": "Malt", "url": "https://www.malt.com/", "active": True},
        ]}
        plan = orchestration.build_plan(catalog)
        self.assertEqual([item["outcome"] for item in plan], ["excluded_policy", "excluded_policy"])
        self.assertTrue(all(item["status"] == "inactive" for item in plan))
        self.assertTrue(all(item["policy_excluded"] for item in plan))

    def test_direct_quota_guard_does_not_block_jobicy(self):
        state = optimized.load_state(NOW)
        state["usage"]["provider_quota_exhausted_month"] = "2026-09"
        optimized.save_state(state)
        _, status = self.run_search({**CONFIG, "jobspipe_mode": "direct"})
        self.direct.assert_not_called()
        self.jobicy.assert_called_once()
        self.assertEqual(status["sources_attempted"], 1)
        jobs_pipe = next(item for item in status["source_results"] if item["source"] == "JobsPipe")
        self.assertEqual(jobs_pipe["outcome"], "skipped")

    def test_empty_collection_result_is_structured_failure(self):
        item = {"source": "Example", "source_id": "x", "status": "pending", "records": 0,
                "error": None, "failure_reason": None, "http_status": None}
        orchestration.record_results(item, [])
        self.assertEqual(item["status"], "failed")
        self.assertEqual(item["outcome"], "failed")
        self.assertEqual(item["error_code"], "CONNECTOR_ERROR")
        self.assertEqual(item["failure_stage"], "fetch")

    def test_success_empty_is_distinct_from_failure(self):
        self.apify.return_value = [engine.CollectionResult("jobspipe-apify", "target", True, [], 0)]
        self.jobicy.return_value = [engine.CollectionResult("jobicy", "latest_200", True, [], 0)]
        _, status = self.run_search()
        outcomes = {item["source"]: item["outcome"] for item in status["source_results"]}
        self.assertEqual(outcomes["JobsPipe"], "success_empty")
        self.assertEqual(outcomes["Jobicy"], "success_empty")

    def test_generic_web_no_extractable_is_diagnostic_not_hard_error(self):
        item = {"source":"Example","source_id":"x","status":"pending","records":0,
                "error":None,"failure_reason":"HTML accessible but no extractor",
                "http_status":200,"web_outcome":"no_extractable_jobs"}
        result = engine.CollectionResult("web:x","no_extractable_jobs",False,[],0,
                                         "HTML accessible but no extractor",
                                         error_code="CONNECTOR_ERROR",failure_stage="fetch",http_status=200)
        orchestration.record_results(item,[result])
        self.assertEqual(item["status"],"completed")
        self.assertEqual(item["outcome"],"no_extractable_jobs")
        self.assertEqual(item["records"],0)
        self.assertIsNone(item["error_code"])

    def test_blocked_web_retrieve_is_distinct_from_failed_and_zero_jobs(self):
        item = {"source":"Example","source_id":"x","status":"pending","records":0,
                "error":None,"failure_reason":"Disallowed by robots.txt",
                "http_status":403,"web_outcome":"blocked"}
        result = engine.CollectionResult("web:x","blocked",False,[],0,
                                         "Disallowed by robots.txt",
                                         error_code="ACCESS_" + "DENIED",failure_stage="fetch",http_status=403)
        orchestration.record_results(item,[result])
        self.assertEqual(item["status"],"completed")
        self.assertEqual(item["outcome"],"blocked")
        self.assertEqual(item["records"],0)
        self.assertEqual(item["http_status"],403)

    def test_public_board_sources_get_unique_dedicated_routes(self):
        catalog = {"sources":[
            {"id":"a","name":"Remote OK","url":"https://remoteok.com/","active":True},
            {"id":"b","name":"Himalayas","url":"https://himalayas.app/jobs","active":True},
        ]}
        plan = orchestration.build_plan(catalog)
        self.assertEqual([item["connector"] for item in plan],["public_board","public_board"])
        self.assertTrue(all(item["status"]=="pending" for item in plan))

    def test_http_429_is_structured_without_parsing_message(self):
        self.apify.side_effect = HTTPError("https://example.invalid", 429, "quota", {}, None)
        _, status = self.run_search()
        jobs_pipe = next(item for item in status["source_results"] if item["source"] == "JobsPipe")
        self.assertEqual(jobs_pipe["outcome"], "failed")
        self.assertEqual(jobs_pipe["error_code"], "RATE_LIMITED")
        self.assertEqual(jobs_pipe["failure_stage"], "fetch")
        self.assertEqual(jobs_pipe["http_status"], 429)

    def test_explicit_failure_metadata_wins_over_human_message(self):
        item = {"source": "Example", "source_id": "x", "status": "pending", "records": 0,
                "error": None, "failure_reason": None, "http_status": None}
        result = engine.CollectionResult("example", "q", False, [], 0, "HTTP 429 text only",
                                         error_code="TIMEOUT", failure_stage="fetch")
        orchestration.record_results(item, [result])
        self.assertEqual(item["error_code"], "TIMEOUT")
        self.assertEqual(item["outcome"], "failed")


    def test_incomplete_with_source_fallback_is_retained_without_invented_fields(self):
        item = {"source_id":"src-example","source":"Example","url":"https://example.com/careers"}
        row = {"id":"job-42","job_title":"Project Manager","company":"Example",
               "description":"Manage delivery.","location":None,
               "_jscc_field_provenance":{"title":"ATS_FIELD","description":"LISTING_CARD"}}
        unsafe = dict(row, id="unsafe", source_url="https://user:password@example.com/job")
        results = [engine.CollectionResult("example","q",True,[row,unsafe],2)]
        orchestration.tag_collection_records(item,results)
        self.assertEqual(len(results[0].records),1)
        self.assertEqual(row["description"],"Manage delivery.")
        self.assertIsNone(row["location"])
        self.assertEqual(row["source_url"],item["url"])
        self.assertEqual(row["source_url_kind"],"careers_board_fallback")
        self.assertEqual(item["quality_counts"],{"VALID":0,"INCOMPLETE":1,"INVALID":1})


    def test_explicit_remote_description_cross_adapter(self):
        import shared_corpus_repository as corpus
        base = {"id":"remote-42","job_title":"Project Manager","company":"Example",
                "source_url":"https://example.com/jobs/42",
                "description":"Job Description This is a remote position.",
                "location":None,"countries":[],
                "_jscc_field_provenance":{"title":"ATS_FIELD","description":"ATS_FIELD"}}
        item = {"source":"Example","source_id":"src-example"}
        row = dict(base)
        results = [engine.CollectionResult("example","q",True,[row],1)]
        orchestration.tag_collection_records(item,results)
        self.assertEqual(row["location"],"Remote")
        self.assertTrue(row["remote"])
        self.assertEqual(row["work_arrangement"],"remote")
        self.assertEqual(row["countries"],[])
        posting = corpus.prepare_posting(row)
        self.assertEqual(posting.work_mode,"remote")
        self.assertEqual(posting.remote_scope,"unknown")
        for changes in (
            {"description":"This is not a remote position."},
            {"description":"Experience managing remote teams."},
            {"work_arrangement":"hybrid"},
            {"_jscc_field_provenance":{"description":"LISTING_CARD"}},
        ):
            other = dict(base,**changes)
            corpus.apply_explicit_remote(other)
            self.assertIsNone(other["location"])
        geo = dict(base,location="Bucharest")
        corpus.apply_explicit_remote(geo)
        self.assertEqual(geo["location"],"Bucharest")
        self.assertTrue(geo["remote"])

    def test_remote_geography_requires_candidate_eligibility(self):
        import shared_corpus_repository as corpus
        base = {"id":"r-42","job_title":"Project Manager","company":"Example","_jscc_source_id":"src-remote-test","_jscc_source_name":"Example",
                "source_url":"https://example.com/jobs/42","location":None,
                "_jscc_field_provenance":{"title":"ATS_FIELD","description":"ATS_FIELD"}}
        for context in ("Our clients are worldwide.", "We support customers across Europe.",
                        "We do not offer worldwide remote work.", "Our EMEA office is in Paris."):
            with self.subTest(context=context):
                posting = corpus.prepare_posting(dict(base, description="This is a remote position. "+context))
                self.assertEqual(posting.remote_scope,"unknown")
                self.assertEqual(posting.country_codes,())
        for context, expected, codes in (
            ("Only US residents are eligible.", "Country", ("US",)),
            ("Candidates must reside in Romania.", "Country", ("RO",)),
            ("Applicants from the European Union may apply.", "EU", ()),
            ("Candidates must be based in Latin America.", "LATAM", ()),
            ("Candidates must reside in Brazil.", "Country", ("BR",)),
            ("You may work from anywhere in the world.", "Worldwide", ()),
        ):
            with self.subTest(context=context):
                posting = corpus.prepare_posting(dict(base, description="This is a remote position. "+context))
                self.assertEqual(posting.remote_scope,expected)
                self.assertEqual(posting.country_codes,codes)
                self.assertIn("remote_eligibility_evidence",posting.payload)
        conflict = corpus.prepare_posting(dict(base, description="This is a remote position. Only US residents are eligible. You may work from anywhere in the world."))
        self.assertEqual(conflict.remote_scope,"unknown")

    def test_provider_transport_attempts_survive_failure_and_scope(self):
        from web_transport import PublicClient
        def ok_opener(*args, **kwargs):
            return object()
        @engine.measure_provider_opener
        def adapter(opener=ok_opener):
            opener("first")
            opener("second")
            with patch("web_transport.request_once", return_value=None):
                PublicClient(1)._request_once("https://example.com")
            return [engine.CollectionResult("demo","a",True,[],100),
                    engine.CollectionResult("demo","b",True,[],200)]
        results = adapter()
        self.assertEqual(results[0].provider_request_attempts,3)
        self.assertIsNone(results[1].provider_request_attempts)
        scoped = orchestration.apply_retrieve_scope({}, results, {"_jscc_retrieve_scope":{"scopes":[{}]}})
        self.assertEqual(scoped[0].provider_request_attempts,3)
        @engine.measure_provider_opener
        def failed(opener=ok_opener):
            opener("first")
            raise ValueError("parse failed")
        with self.assertRaises(ValueError) as caught:
            failed()
        result = orchestration.failure_result("demo","collect",caught.exception)
        self.assertEqual(result.provider_request_attempts,1)

    def test_parallel_public_requests_share_only_own_source_counter(self):
        from concurrent.futures import ThreadPoolExecutor
        from web_transport import request_measurement, note_request_attempt, measured_pool_map
        def read(_):
            note_request_attempt()
            note_request_attempt()
        with request_measurement() as count:
            with ThreadPoolExecutor(max_workers=3) as pool:
                list(measured_pool_map(pool,read,range(12)))
            self.assertEqual(count[0],24)
            with request_measurement() as inner:
                note_request_attempt()
                self.assertEqual(inner[0],1)
            self.assertEqual(count[0],24)

    def test_provider_request_measurement_is_not_record_count(self):
        item = {"source":"Example","source_id":"src-example"}
        result = engine.CollectionResult("example","q",True,[],100,
            provider_request_attempts=3, provider_request_measurement="zoho_opener_calls")
        orchestration.record_results(item,[result])
        self.assertEqual(item["provider_request_attempts"],3)
        self.assertEqual(item["provider_reported_total"],100)
        unknown = {"source":"Other","source_id":"src-other"}
        orchestration.record_results(unknown,[engine.CollectionResult("other","q",True,[],0)])
        self.assertIsNone(unknown["provider_request_attempts"])

    def test_quality_mixed_batch_rejects_invalid_and_keeps_partial(self):
        valid = record("Jobicy", "valid")
        valid["_jscc_field_provenance"] = {
            "title": "ATS_FIELD", "description": "ATS_FIELD",
            "location": "ATS_FIELD", "date_posted": "ATS_FIELD",
        }
        contaminated = record("Jobicy", "contaminated")
        contaminated["location"] = "$120,000 USD/year ($60 USD/hour)"
        item = {"source_id": "src-jobicy", "source": "Jobicy", "status": "pending"}
        results = [engine.CollectionResult("jobicy", "q", True, [valid, contaminated], 2)]
        orchestration.tag_collection_records(item, results, run_id="run-quality")
        orchestration.record_results(item, results)

        self.assertEqual(len(results[0].records), 1)
        self.assertEqual(results[0].records[0]["id"], "valid")
        self.assertEqual(results[0].records[0]["_jscc_run_id"], "run-quality")
        self.assertEqual(item["quality_counts"], {
            "VALID": 1, "INCOMPLETE": 0, "INVALID": 1,
        })
        self.assertEqual(item["quality_issues"]["LOCATION_CONTAINS_SALARY"], 1)
        self.assertEqual(item["outcome"], "partial")
        self.assertEqual(item["records"], 1)
        self.assertIsNone(item["error_code"])
        self.assertNotIn("$120,000", item["error"])

    def test_quality_all_invalid_does_not_become_success_empty(self):
        bad = record("Jobicy", "invalid")
        bad["title"] = "IT Project Manager Facebook Twitter Linkedin Mail"
        item = {"source_id": "src-jobicy", "source": "Jobicy", "status": "pending"}
        results = [engine.CollectionResult("jobicy", "q", True, [bad], 1)]
        orchestration.tag_collection_records(item, results, run_id="run-quality")
        orchestration.record_results(item, results)
        self.assertEqual(results[0].records, [])
        self.assertEqual(item["records"], 0)
        self.assertEqual(item["quality_counts"]["INVALID"], 1)
        self.assertEqual(item["outcome"], "failed")
        self.assertEqual(item["error_code"], "SCHEMA_ERROR")
        self.assertEqual(item["failure_stage"], "parse")

    def test_quality_scoped_valid_outside_scope_and_invalid_is_success_empty(self):
        valid = record("Jobicy", "valid")
        valid["_jscc_field_provenance"] = {
            "title": "ATS_FIELD", "description": "ATS_FIELD",
            "location": "ATS_FIELD", "date_posted": "ATS_FIELD",
        }
        invalid = record("Jobicy", "invalid")
        invalid["location"] = "$120,000 USD/year"
        item = {"source_id": "src-jobicy", "source": "Jobicy", "status": "pending"}
        results = [engine.CollectionResult("jobicy", "q", True, [valid, invalid], 2)]
        orchestration.tag_collection_records(item, results, run_id="run-quality")
        scoped = orchestration.apply_retrieve_scope(item, results, {
            "_jscc_retrieve_scope": {"scopes": [{
                "role_family": "NOT_THIS_FAMILY",
                "target_country_codes": ["ZZ"],
            }]}
        })
        orchestration.record_results(item, scoped)
        self.assertEqual(item["_jscc_quality_accepted"], 1)
        self.assertEqual(item["records"], 0)
        self.assertEqual(item["status"], "completed")
        self.assertEqual(item["outcome"], "success_empty")
        self.assertIsNone(item["error_code"])
        self.assertIn("rejected 1 of 2 collected job(s)", item["error"])
        self.assertEqual(item["records_collected_raw"], 2)
        self.assertEqual(item["records_quality_excluded"], 1)
        self.assertEqual(item["records_scope_excluded"], 1)
        self.assertEqual(item["records_after_scope"], 0)
        self.assertEqual(item["rejected_quality_evidence"][0]["verdict"], "INVALID")
        self.assertNotIn("$120,000", str(item["rejected_quality_evidence"]))


    def test_quality_rejection_preserves_transport_failure(self):
        invalid = record("Jobicy", "invalid")
        invalid["location"] = "$120,000 USD/year"
        item = {"source_id": "src-jobicy", "source": "Jobicy", "status": "pending"}
        results = [
            engine.CollectionResult("jobicy", "ok", True, [invalid], 1),
            engine.CollectionResult("jobicy", "fail", False, [], 0,
                                    "Transport timed out", error_code="TIMEOUT",
                                    failure_stage="fetch", http_status=504),
        ]
        orchestration.tag_collection_records(item, results, run_id="run-quality")
        orchestration.record_results(item, results)
        self.assertEqual(item["outcome"], "partial")
        self.assertEqual(item["status"], "completed")
        self.assertEqual(item["error_code"], "TIMEOUT")
        self.assertEqual(item["failure_stage"], "fetch")
        self.assertEqual(item["http_status"], 504)
        self.assertIn("Transport timed out", item["error"])
        self.assertIn("rejected 1 of 1 collected job(s)", item["error"])

    def test_dev_missing_essential_fields_are_partial_not_valid_success(self):
        runtime = {"APP_ENV": "dev", "CLOUD_RUN_JOB": "jscc-search-dev",
                   "GCP_RUNTIME_BUCKET": "jscc-dev-runtime-828902654738"}
        item = {"source_id": "src-jobicy", "source": "Jobicy", "status": "pending"}
        row = record("Jobicy", "1")
        row["description"] = ""
        results = [engine.CollectionResult("jobicy", "q", True, [row], 1)]
        with patch.dict(os.environ, runtime):
            orchestration.tag_collection_records(item, results, run_id="run-quality")
            orchestration.record_results(item, results)
        self.assertEqual(item["quality_disposition"], "NO_VALID_FIELDS")
        self.assertEqual(item["outcome"], "partial")
        self.assertEqual(item["records"], 1)

    def test_quality_missing_provenance_reports_incomplete_without_false_valid(self):
        item = {"source_id": "src-jobicy", "source": "Jobicy", "status": "pending"}
        results = [engine.CollectionResult("jobicy", "q", True, [record("Jobicy", "1")], 1)]
        orchestration.tag_collection_records(item, results, run_id="run-quality")
        orchestration.record_results(item, results)
        self.assertEqual(item["quality_counts"]["INCOMPLETE"], 1)
        self.assertEqual(item["quality_counts"]["VALID"], 0)
        self.assertEqual(item["outcome"], "success")
        self.assertEqual(len(results[0].records), 1)
        self.assertIn("DESCRIPTION_PROVENANCE_UNKNOWN", item["quality_issues"])

    def test_source_aggregates_separate_outcomes_and_failure_dimensions(self):
        plan = [
            {"outcome": "success"},
            {"outcome": "success_empty"},
            {"outcome": "failed", "error_code": "TIMEOUT", "failure_stage": "fetch"},
            {"outcome": "failed", "error_code": "TIMEOUT", "failure_stage": "fetch"},
            {"outcome": "failed", "error_code": "SCHEMA_ERROR", "failure_stage": "parse"},
            {"outcome": "disabled_config"},
            {"outcome": "deferred_provider"},
        ]
        aggregate = orchestration.aggregate_source_results(plan)
        self.assertEqual(aggregate["source_outcome_counts"]["success"], 1)
        self.assertEqual(aggregate["source_outcome_counts"]["success_empty"], 1)
        self.assertEqual(aggregate["source_outcome_counts"]["failed"], 3)
        self.assertEqual(aggregate["source_outcome_counts"]["disabled_config"], 1)
        self.assertEqual(aggregate["source_outcome_counts"]["deferred_provider"], 1)
        self.assertEqual(aggregate["source_failure_codes"], {"SCHEMA_ERROR": 1, "TIMEOUT": 2})
        self.assertEqual(aggregate["source_failure_stages"], {"fetch": 2, "parse": 1})

    def test_run_history_persists_structured_source_aggregates(self):
        _, status = self.run_search()
        history = json.loads(runner.HISTORY_PATH.read_text())["runs"][0]
        self.assertEqual(history["source_outcome_counts"], status["source_outcome_counts"])
        self.assertEqual(history["source_failure_codes"], status["source_failure_codes"])
        self.assertEqual(history["source_failure_stages"], status["source_failure_stages"])
        self.assertEqual(history["excluded_by_reason"], status["excluded_by_reason"])
        self.assertEqual(history["excluded_by_category"], status["excluded_by_category"])
        self.assertEqual(history["role_filter_audit"], status["role_filter_audit"])

    def test_provider_access_and_tls_failures_are_not_unexpected(self):
        import ssl
        import http.client
        blocked = orchestration.web.FetchError("robots unavailable", "blocked", status_code=403,
                                               block_reason="ROBOTS_UNAVAILABLE")
        self.assertEqual(orchestration.classify_exception(blocked), ("ACCESS_DENIED", "fetch", 403))
        self.assertEqual(orchestration.classify_exception(ssl.SSLCertVerificationError("bad cert")),
                         ("NETWORK_ERROR", "fetch", None))
        self.assertEqual(orchestration.classify_exception(http.client.RemoteDisconnected("closed")),
                         ("NETWORK_ERROR", "fetch", None))

    def test_structured_lifecycle_events_are_correlated(self):
        events = []

        def capture(event_name, level="INFO", **fields):
            events.append((event_name, level, fields))
            return {"event_name": event_name, "level": level, **fields}

        with patch.object(orchestration.diagnostics, "emit_event", side_effect=capture):
            _, status = self.run_search()

        names = [event[0] for event in events]
        self.assertIn("search.run.started", names)
        self.assertIn("search.run.completed", names)
        self.assertIn("source.collection.started", names)
        self.assertIn("source.collection.completed", names)
        self.assertIn("source.collection.failed", names)
        self.assertIn("source.collection.skipped", names)

        run_ids = {
            fields.get("run_id")
            for _, _, fields in events
            if fields.get("run_id")
        }
        self.assertEqual(run_ids, {status["run_id"]})

        source_events = [
            fields for name, _, fields in events
            if name.startswith("source.collection.")
        ]
        self.assertTrue(all(fields.get("source_execution_id") for fields in source_events))
        failed = [
            (level, fields) for name, level, fields in events
            if name == "source.collection.failed"
        ]
        self.assertTrue(failed)
        self.assertTrue(all(level == "WARN" for level, _ in failed))

    def test_persisted_failure_message_is_sanitized(self):
        secret = "abcdefghijklmnopqrstuvwxyz123456"
        self.apify.side_effect = RuntimeError(
            f"Authorization: Bearer {secret} https://provider.test/?api_key=supersecret"
        )
        _, status = self.run_search()
        jobs_pipe = next(item for item in status["source_results"] if item["source"] == "JobsPipe")
        self.assertNotIn(secret, jobs_pipe["error"])
        self.assertNotIn("supersecret", jobs_pipe["error"])
        history = json.loads(runner.HISTORY_PATH.read_text())["runs"][0]
        historical = next(item for item in history["source_results"] if item["source"] == "JobsPipe")
        self.assertNotIn(secret, historical["error"])
        self.assertNotIn("supersecret", historical["error"])

    def test_direct_transport_preserves_incremental_metadata(self):
        self.direct.return_value = ([engine.CollectionResult("jobspipe", "target", True, [], 0)], 0, {"target": 0}, 14)
        _, status = self.run_search({**CONFIG, "jobspipe_mode": "direct"})
        self.direct.assert_called_once()
        self.apify.assert_not_called()
        self.assertEqual(status["jobspipe_optimization"]["run_budget"], 14)

    def test_all_failures_preserve_existing_jobs_byte_for_byte(self):
        engine.JOBS_PATH.write_text('{"jobs": [{"title": "existing"}]}')
        before = engine.JOBS_PATH.read_bytes()
        self.apify.side_effect = RuntimeError("outage")
        self.jobicy.side_effect = RuntimeError("outage")
        code, status = self.run_search()
        self.assertEqual(code, 2)
        self.assertEqual(status["jobs_published"], 1)
        self.assertEqual(engine.JOBS_PATH.read_bytes(), before)
        history = json.loads(runner.HISTORY_PATH.read_text())["runs"][0]
        self.assertEqual(history["run_id"], status["run_id"])

    def test_hourly_jobicy_limit_is_not_counted_as_attempt(self):
        self.run_search()
        self.jobicy.reset_mock()
        _, status = self.run_search()
        self.jobicy.assert_not_called()
        self.assertEqual(status["sources_attempted"], 1)
        self.assertTrue(any("hourly" in x for x in status["limitations"]))

    def test_provider_alias_is_not_counted_twice(self):
        catalog = copy.deepcopy(CATALOG)
        catalog["sources"].append({"name": "Alias", "url": "https://www.jobicy.com/jobs"})
        plan = orchestration.build_plan(catalog)
        self.assertEqual(plan[-1]["status"], "skipped")

    def test_remotehunt_is_canonical_provider_alias(self):
        catalog = {"sources": [
            {"name": "We Work Remotely", "url": "https://weworkremotely.com/remote-jobs.rss", "active": True},
            {"name": "RemoteHunt", "url": "https://remotehunt.com/", "active": True},
        ]}
        plan = orchestration.build_plan(catalog)
        remotehunt = next(item for item in plan if item["source"] == "RemoteHunt")
        self.assertEqual(remotehunt["status"], "skipped")
        self.assertEqual(remotehunt["outcome"], "skipped")
        self.assertEqual(remotehunt["provider_alias"], "We Work Remotely")
        orchestration.finalize_source_outcomes(plan, "alias-remotehunt")

    def test_provider_alias_run_finalizes_and_persists_without_collecting_aliases(self):
        catalog = copy.deepcopy(CATALOG)
        catalog["sources"].extend([
            {"id": "wwr", "name": "We Work Remotely", "url": "https://weworkremotely.com/", "active": False},
            {"id": "rie", "name": "Remote in Europe", "url": "https://remoteineurope.com/", "active": False},
            {"id": "rh", "name": "RemoteHunt", "url": "https://remotehunt.com/", "active": False},
        ])
        orchestration.SOURCES_PATH.write_text(json.dumps(catalog))
        evidence = {
            "status": "persisted", "records_projected": 2, "records_skipped": 0,
            "postings_created": 2, "postings_updated": 0, "lifecycle_advanced": 0,
        }
        with patch.object(orchestration.shared_corpus, "persist_collection", return_value=evidence) as persist:
            code, status = self.run_search()

        self.assertEqual(code, 0)
        self.assertEqual(status["status"], "completed_with_errors")
        self.assertEqual(status["sources_skipped"], 2)
        self.assertEqual(status["source_outcome_counts"]["skipped"], 2)
        self.assertNotIn("provider_alias", status["source_outcome_counts"])
        outcomes = {item["source"]: item["outcome"] for item in status["source_results"]}
        self.assertEqual(outcomes["JobsPipe"], "success")
        self.assertEqual(outcomes["Jobicy"], "success")
        self.assertEqual(outcomes["Unimplemented"], "failed")
        self.assertEqual(outcomes["Inactive"], "disabled_config")
        self.assertEqual(outcomes["We Work Remotely"], "disabled_config")
        self.assertEqual(outcomes["Remote in Europe"], "skipped")
        self.assertEqual(outcomes["RemoteHunt"], "skipped")
        for source in ("Remote in Europe", "RemoteHunt"):
            alias = next(item for item in status["source_results"] if item["source"] == source)
            self.assertEqual(alias["provider_alias"], "We Work Remotely")
            self.assertIsNone(alias["error_code"])
            self.assertIsNone(alias["failure_stage"])
        self.apify.assert_called_once()
        self.jobicy.assert_called_once()
        persist.assert_called_once()
        _, persisted_plan = persist.call_args.args[:2]
        self.assertEqual(len([item for item in persisted_plan if item["outcome"] == "skipped"]), 2)
        self.assertEqual(status["shared_corpus"], evidence)
        history = json.loads(runner.HISTORY_PATH.read_text())["runs"][0]
        self.assertEqual(history["source_outcome_counts"], status["source_outcome_counts"])

    def test_unknown_source_outcome_remains_fail_closed(self):
        item = {"source_id": "unknown", "status": "skipped", "outcome": "noncanonical_test_value"}
        with self.assertRaisesRegex(ValueError, "Unsupported source outcome"):
            orchestration.finalize_source_outcomes([item], "unknown-outcome")

    def test_spoofed_hosts_and_connector_flags_are_not_trusted(self):
        for url in ("https://jobicy.com.evil.example/", "https://jobicy.com@evil.example/", "http://jobicy.com/", "https://jobicy.com:444/"):
            self.assertIsNone(orchestration.connector_for({"url": url, "connector_available": True}))
        self.assertEqual(orchestration.connector_for({"url": "https://jobicy.com/", "connector_available": False}), "jobicy")

    def test_provider_local_ids_do_not_drop_unrelated_jobs(self):
        other = record("Jobicy")
        other["company"] = "Different"
        result = engine.process_records(CONFIG, [engine.CollectionResult("jobspipe", "q", True, [record()], 1), engine.CollectionResult("jobicy", "q", True, [other], 1)], NOW)
        self.assertEqual(result["results"], 2)


    def test_targeted_collection_config_uses_only_requested_family_and_geography(self):
        scope = {
            "scopes": [{
                "role_family": "PROJECT_DELIVERY_MANAGEMENT",
                "role_subfamilies": ["project_management"],
                "target_regions": ["EU"],
                "target_country_codes": ["RO"],
                "remote_eligible_country_codes": ["RO"],
                "work_modes": ["remote", "hybrid"],
                "contract_types": ["contract"],
            }],
            "effective_source_ids": ["src-one"],
        }
        targeted = orchestration.shared_corpus.shared_collection_config(
            CONFIG,
            retrieve_scope=scope,
            request_signature="a" * 64,
        )
        titles = engine.configured_titles(targeted)
        self.assertTrue(titles)
        self.assertIn("Project Management", titles)
        self.assertNotIn("Agile / Scrum", titles)
        self.assertEqual(targeted["target_country_codes"], ["RO"])
        self.assertEqual(targeted["target_regions"], ["EU"])
        self.assertTrue(targeted["_jscc_targeted_collection"])
        self.assertFalse(targeted["_jscc_shared_collection"])
        self.assertEqual(targeted["_jscc_request_signature"], "a" * 64)

    def test_targeted_scope_filters_unrelated_role_before_shared_persistence(self):
        pm = record("Jobicy", "pm")
        pm["country_codes"] = ["RO"]
        other = record("Jobicy", "svc")
        other["title"] = "Service Manager"
        other["country_codes"] = ["RO"]
        item = {"source": "Jobicy", "source_id": "jobicy"}
        config = {
            **CONFIG,
            "_jscc_retrieve_scope": {
                "scopes": [{
                    "role_family": "PROJECT_DELIVERY_MANAGEMENT",
                    "role_subfamilies": ["project_management"],
                    "target_country_codes": ["RO"],
                    "target_regions": [],
                    "work_modes": ["remote"],
                    "contract_types": [],
                }]
            },
        }
        results = [engine.CollectionResult("jobicy", "q", True, [pm, other], 2)]
        orchestration.tag_collection_records(item, results)
        scoped = orchestration.apply_retrieve_scope(item, results, config)
        self.assertEqual(len(scoped[0].records), 1)
        self.assertEqual(scoped[0].records[0]["id"], "pm")

    def test_targeted_unknown_conflict_persists_without_known_family_leak(self):
        # Regression B02: Python classifier retains conflict member codes even
        # when the canonical family is UNKNOWN; scoped collection must not discard it.
        pm = record("Jobicy", "pm")
        ambiguous = record("Jobicy", "ambiguous")
        ambiguous["title"] = "Business Analyst / Product Owner"
        unresolved = record("Jobicy", "unresolved")
        unresolved["title"] = "Unrecognizable Galactic Position"
        service = record("Jobicy", "service")
        service["title"] = "IT Service Manager"
        delivery = record("Jobicy", "delivery")
        delivery["title"] = "Delivery Manager"
        for row in (pm, ambiguous, unresolved, service, delivery):
            row["country_codes"] = ["RO"]
        ambiguous_posting = orchestration.shared_corpus.prepare_posting(ambiguous, source_hint="Jobicy")
        self.assertEqual(ambiguous_posting.role_family, "UNKNOWN")
        self.assertTrue(ambiguous_posting.role_subfamily, "conflict must retain nonempty member codes")

        self.jobicy.return_value = [engine.CollectionResult(
            "jobicy", "target", True, [pm, ambiguous, unresolved, service, delivery], 5
        )]
        catalog = copy.deepcopy(CATALOG)
        catalog["sources"][1]["id"] = "jobicy"
        orchestration.SOURCES_PATH.write_text(json.dumps(catalog))
        scope = {
            "scopes": [{
                "role_family": "PROJECT_DELIVERY_MANAGEMENT",
                "role_subfamilies": ["project_management"],
                "target_country_codes": ["RO"],
                "work_modes": ["remote"],
                "contract_types": [],
            }],
            "effective_source_ids": ["jobicy"],
        }
        with patch.object(orchestration.shared_corpus, "persist_collection", return_value={
            "status": "persisted", "records_projected": 3, "records_skipped": 0,
            "postings_created": 3, "postings_updated": 0, "lifecycle_advanced": 0,
            "complete_sources": 0,
        }) as persist:
            code = orchestration.run(
                CONFIG, NOW, run_id="unknown-scope-regression",
                retrieve_scope=scope, request_signature="f" * 64,
            )
        self.assertEqual(code, 0)
        collection = persist.call_args.args[0]
        saved = [row for result in collection if result.ok for row in result.records]
        self.assertEqual({row["id"] for row in saved}, {"pm", "ambiguous", "unresolved"})
        self.assertTrue(all(row.get("_jscc_source_id") == "jobicy" for row in saved))
        self.assertFalse(persist.call_args.kwargs["advance_lifecycle"])

    def test_zoho_canonical_project_scope_preserves_metadata_consistency_prefilter(self):
        # Regression B03: convert the canonical scoped PM request into Zoho's
        # existing legacy marker. No marker for mixed/non-PM collection.
        from job_search_zoho_recruit import prefilter_public_metadata
        item = {
            "source": "OSF Digital", "source_id": "src-zoho-osf-digital",
            "connector": "zoho_recruit", "status": "pending",
            "connector_config": {"career_url": "https://osf-global.zohorecruit.com/careers"},
        }
        empty = [engine.CollectionResult("zoho_recruit", "board", True, [], 0)]
        scope = {"role_family": "PROJECT_DELIVERY_MANAGEMENT",
                 "role_subfamilies": ["project_management"]}
        with patch.object(orchestration.zoho_recruit, "collect_result", return_value=empty) as zoho, \
             patch.object(orchestration, "record_results"):
            orchestration.collect_api_sources(
                {"jobspipe_mode": "disabled", "_jscc_retrieve_scope": {"scopes": [scope]}},
                {}, NOW, [dict(item)]
            )
            self.assertEqual(zoho.call_args.kwargs["role_family"], "PROJECT_MANAGEMENT")
            zoho.reset_mock()
            orchestration.collect_api_sources(
                {"jobspipe_mode": "disabled", "_jscc_retrieve_scope": {"scopes": [
                    scope, {"role_family": "PRODUCT_AGILE", "role_subfamilies": ["agile_scrum"]}
                ]}}, {}, NOW, [dict(item)]
            )
            self.assertIsNone(zoho.call_args.kwargs["role_family"])

        listings = [
            {"job_title": "Technical Project Manager"},
            {"job_title": "Backend Developer"},
            {"job_title": "Unrecognized Specialized Position"},
        ]
        included = prefilter_public_metadata(listings, role_family="PROJECT_MANAGEMENT")
        self.assertEqual([row["job_title"] for row in included],
                         ["Technical Project Manager", "Unrecognized Specialized Position"])
        self.assertEqual(prefilter_public_metadata(listings, role_family=None), listings)

    def test_sa_b01_signed_empty_source_set_never_collects_unrestricted_providers(self):
        catalog = copy.deepcopy(CATALOG)
        catalog["sources"][0]["id"] = "src-jobs"
        catalog["sources"][1]["id"] = "src-jobicy"
        orchestration.SOURCES_PATH.write_text(json.dumps(catalog))
        scope = {
            "scopes": [{
                "role_family": "PROJECT_DELIVERY_MANAGEMENT",
                "role_subfamilies": ["project_management"],
                "target_country_codes": ["RO"],
                "work_modes": ["remote"], "contract_types": [],
            }],
            "effective_source_ids": [],
            "source_catalog_generation": "123",
        }
        with patch.object(orchestration.shared_corpus, "persist_collection") as persist:
            result = orchestration.run(
                CONFIG, NOW, run_id="run-empty-explicit-sources",
                retrieve_scope=scope, request_signature="e" * 64,
            )
        self.assertEqual(result, 0)
        self.apify.assert_not_called()
        self.jobicy.assert_not_called()
        self.direct.assert_not_called()
        persist.assert_not_called()
        status = json.loads(engine.STATUS_PATH.read_text())
        self.assertEqual(status["sources_configured"], 0)
        self.assertEqual(status["sources_attempted"], 0)
        self.assertEqual(status["source_results"], [])
        self.assertEqual(status["retrieve_scope"]["effective_source_ids"], [])

    def test_sa_b01_missing_source_id_array_is_not_legacy_unbounded(self):
        with self.assertRaisesRegex(ValueError, "explicit source ID array"):
            orchestration.run(
                CONFIG, NOW, run_id="run-invalid-source-scope",
                retrieve_scope={"scopes": [{"role_family": "PROJECT_DELIVERY_MANAGEMENT"}]},
                request_signature="d" * 64,
            )
        self.apify.assert_not_called()
        self.jobicy.assert_not_called()

    def test_targeted_run_filters_source_plan_and_suppresses_lifecycle_aging(self):
        catalog = copy.deepcopy(CATALOG)
        catalog["sources"][0]["id"] = "jobs"
        catalog["sources"][1]["id"] = "jobicy"
        catalog["sources"][2]["id"] = "unsupported"
        catalog["sources"][3]["id"] = "inactive"
        orchestration.SOURCES_PATH.write_text(json.dumps(catalog))
        scope = {
            "scopes": [{
                "role_family": "PROJECT_DELIVERY_MANAGEMENT",
                "role_subfamilies": ["project_management"],
                "target_regions": [],
                "target_country_codes": ["RO"],
                "remote_eligible_country_codes": ["RO"],
                "work_modes": ["remote"],
                "contract_types": [],
            }],
            "effective_source_ids": ["jobicy"],
            "freshness": {"collection_freshness_hours": 24},
        }
        evidence = {
            "status": "persisted",
            "records_projected": 1,
            "records_skipped": 0,
            "postings_created": 1,
            "postings_updated": 0,
            "lifecycle_advanced": 0,
            "complete_sources": 0,
        }
        with patch.object(orchestration.shared_corpus, "persist_collection", return_value=evidence) as persist:
            code = orchestration.run(
                CONFIG,
                NOW,
                run_id="run-targeted",
                retrieve_scope=scope,
                request_signature="b" * 64,
            )
        self.assertEqual(code, 0)
        self.apify.assert_not_called()
        self.jobicy.assert_called_once()
        _, plan = persist.call_args.args[:2]
        self.assertEqual([item["source_id"] for item in plan], ["jobicy"])
        self.assertFalse(persist.call_args.kwargs["advance_lifecycle"])
        status = json.loads(engine.STATUS_PATH.read_text())
        self.assertEqual(status["run_id"], "run-targeted")
        self.assertEqual(status["request_signature"], "b" * 64)
        self.assertEqual(status["progress"]["sources_total"], 1)
        self.assertEqual(status["progress"]["percent"], 100)



    def test_targeted_incremental_progress_is_namespaced_by_request_signature(self):
        base = {
            **CONFIG,
            "jobspipe_mode": "direct",
            "_jscc_targeted_collection": True,
        }
        first = {**base, "_jscc_request_signature": "1" * 64}
        second = {**base, "_jscc_request_signature": "2" * 64}
        self.assertNotEqual(
            optimized.query_progress_key(first, "target_geography"),
            optimized.query_progress_key(second, "target_geography"),
        )
        state = {"query_progress": {}, "usage": {}}
        optimized.build_query_specs(first, state, NOW)
        optimized.build_query_specs(second, state, NOW)
        keys = set(state["query_progress"])
        self.assertIn("r1:" + "1" * 16 + ":target_geography", keys)
        self.assertIn("r1:" + "2" * 16 + ":target_geography", keys)
        self.assertNotIn("target_geography", keys)

    def test_runner_establishes_postgres_run_before_orchestration(self):
        source = Path(runner.__file__).read_text(encoding="utf-8")
        start = source.index("shared_corpus.persist_run_started(")
        execute = source.index("code = orchestration.run(")
        self.assertLess(start, execute)



class AdapterTests(unittest.TestCase):
    def fixture(self, geo="Anywhere"):
        return {"id": 1, "jobTitle": "IT Project Manager", "companyName": "Example",
                "url": "https://jobicy.com/jobs/1", "jobDescription": "<p>IT delivery &amp; planning</p>",
                "jobGeo": geo, "pubDate": NOW.isoformat(), "jobType": ["contract"]}

    def test_adapter_geography_and_plain_text(self):
        for geo, eligible in [("Anywhere", True), ("Europe", True), ("Romania", True), ("USA", False), ("Canada", False), ("Brazil", False), ("LATAM", False), ("Mexico", False)]:
            item = jobicy.normalize(self.fixture(geo))
            self.assertEqual(engine.normalize_job_geography(item, True)[3], eligible)
            self.assertEqual(item["description"], "IT delivery & planning")
            self.assertEqual(item["source_url"], "https://jobicy.com/jobs/1")

    def test_jobicy_explicit_applicant_geography_projects_non_target_countries(self):
        import shared_corpus_repository as corpus
        for geo, expected_scope, expected_codes in (("Brazil","Country",("BR",)),
                ("Mexico","Country",("MX",)), ("LATAM","LATAM",()), ("Europe","Europe",())):
            with self.subTest(geo=geo):
                row=jobicy.normalize(self.fixture(geo))
                row["_jscc_source_id"]="src-jobicy"
                posting=corpus.prepare_posting(row)
                self.assertEqual(posting.remote_scope, expected_scope)
                self.assertEqual(posting.country_codes, expected_codes)

    def test_empty_feed_is_success_and_bad_schema_is_failure(self):
        with patch.object(jobicy, "urlopen") as fetch:
            fetch.return_value.__enter__.return_value.read.return_value = b'{"jobs": []}'
            self.assertTrue(jobicy.collect(CONFIG)[0].ok)
            fetch.return_value.__enter__.return_value.read.return_value = b'{"error": "unavailable"}'
            with self.assertRaises(ValueError):
                jobicy.collect(CONFIG)

    def test_http_response_normalizes_to_pipeline(self):
        with patch.object(jobicy, "urlopen") as fetch:
            fetch.return_value.__enter__.return_value.read.return_value = json.dumps({"jobs": [self.fixture()]}).encode()
            output = engine.process_records(CONFIG, jobicy.collect(CONFIG), NOW)
            self.assertEqual(output["results"], 1)
            self.assertEqual(output["jobs"][0]["source"], "Jobicy")

    def test_tracking_urls_deduplicate_but_distinct_locations_remain(self):
        base = {"title": "PM", "company": "Example", "source": "a", "location": "RO", "url": "https://jobs.example/1?utm_source=a"}
        other = {**base, "source": "b", "url": "https://jobs.example/1?utm_source=b"}
        separate = {**base, "source": "b", "location": "BE", "url": "https://jobs.example/2"}
        self.assertEqual(len(deduplicate([base, other, separate])), 2)


class SourceProgressContractTests(unittest.TestCase):
    def test_progress_denominator_uses_only_executable_plan(self):
        plan = [
            {"source_id":"a","status":"completed","outcome":"success"},
            {"source_id":"b","status":"pending","outcome":None},
            {"source_id":"c","status":"failed","outcome":"failed"},
            {"source_id":"inactive","status":"inactive","outcome":"disabled_config"},
        ]
        progress = orchestration.source_progress(plan, {"a","b","c"})
        self.assertEqual(progress["sources_total"], 3)
        self.assertEqual(progress["sources_processed"], 2)
        self.assertEqual(progress["sources_good"], 1)
        self.assertEqual(progress["sources_failed"], 1)
        self.assertEqual(progress["percent"], 66)

    def test_progress_counts_runtime_skip_as_processed_without_calling_it_good(self):
        plan = [
            {"source_id":"a","status":"completed","outcome":"partial"},
            {"source_id":"b","status":"skipped","outcome":"skipped"},
        ]
        progress = orchestration.source_progress(plan, {"a","b"})
        self.assertEqual(progress["sources_processed"], 2)
        self.assertEqual(progress["sources_good"], 1)
        self.assertEqual(progress["sources_skipped"], 1)
        self.assertEqual(progress["sources_partial"], 1)
        self.assertEqual(progress["percent"], 100)

    def test_preflight_disabled_jobs_pipe_is_excluded_before_first_checkpoint(self):
        plan = [
            {"source_id":"pipe", "connector":"jobspipe", "status":"pending", "outcome":None},
            {"source_id":"board", "connector":"public_board", "status":"pending", "outcome":None},
            {"source_id":"inactive", "connector":"web", "status":"inactive", "outcome":"disabled_config"},
        ]
        orchestration.exclude_preflight_disabled_sources(plan, {"jobspipe_mode":"disabled"})
        self.assertEqual(plan[0]["status"], "skipped")
        self.assertEqual(plan[0]["outcome"], "disabled_config")
        planned_ids = {row["source_id"] for row in plan if row["status"] == "pending"}
        progress = orchestration.source_progress(plan, planned_ids)
        self.assertEqual(progress["sources_total"], 1)
        self.assertEqual(progress["sources_processed"], 0)
        self.assertEqual(progress["sources_skipped"], 0)
        self.assertEqual(progress["sources_skipped_preflight"], 1)
        self.assertEqual(progress["percent"], 0)
        # A direct execution path remains protected by its existing check.
        orchestration.exclude_preflight_disabled_sources(plan, {"jobspipe_mode":"disabled"})
        self.assertEqual(plan[0]["status"], "skipped")

    def test_progress_blocks_and_non_extractable_are_not_success(self):
        plan = [
            {"source_id":"ok","status":"completed","outcome":"success"},
            {"source_id":"bad","status":"failed","outcome":"failed"},
            {"source_id":"blocked","status":"completed","outcome":"blocked"},
            {"source_id":"empty_html","status":"completed","outcome":"no_extractable_jobs"},
            {"source_id":"partial","status":"completed","outcome":"partial"},
            {"source_id":"config_skip","status":"skipped","outcome":"disabled_config"},
            {"source_id":"pending","status":"pending","outcome":None},
        ]
        ids = {"ok","bad","blocked","empty_html","partial","pending"}
        progress = orchestration.source_progress(plan, ids)
        self.assertEqual(progress["sources_total"], 6)
        self.assertEqual(progress["sources_processed"], 5)
        self.assertEqual(progress["sources_good"], 2)
        self.assertEqual(progress["sources_failed"], 1)
        self.assertEqual(progress["sources_blocked"], 1)
        self.assertEqual(progress["sources_no_extractable_jobs"], 1)
        self.assertEqual(progress["sources_partial"], 1)
        self.assertEqual(progress["sources_skipped"], 0)
        self.assertEqual(progress["sources_skipped_preflight"], 1)
        self.assertEqual(progress["percent"], 83)

    def test_live_checkpoint_is_non_terminal_and_contains_progress(self):
        with tempfile.TemporaryDirectory() as root:
            status_path = Path(root) / "run-status.json"
            plan = [
                {"source":"One","source_id":"a","active":True,"status":"completed","outcome":"success","records":3},
                {"source":"Two","source_id":"b","active":True,"status":"pending","outcome":None,"records":0},
            ]
            with patch.object(engine, "STATUS_PATH", status_path):
                orchestration.write_progress_status(NOW, "run-progress", plan, {"a","b"})
            payload = json.loads(status_path.read_text())
        self.assertEqual(payload["status"], "in_progress")
        self.assertIsNone(payload["completed_at"])
        self.assertEqual(payload["progress"]["sources_total"], 2)
        self.assertEqual(payload["progress"]["sources_processed"], 1)
        self.assertEqual(payload["progress"]["percent"], 50)
        self.assertEqual(payload["records_inspected"], 3)



class D2ObservedAccountingTests(unittest.TestCase):
    def test_planned_query_is_not_observed_native_filter(self):
        for details,expected in [
            ({"requests":[{"offset":0}],"applied_dimensions":[]},"NOT_VERIFIED"),
            ({"applied_dimensions":["q"]},"NOT_VERIFIED"),
            ({"requests":[{"q":"project"}],"applied_dimensions":["q"]},"NATIVE_FILTER_OBSERVED"),
        ]:
            item={"provider_scope_mode":"QUERY_BOUNDED"}
            result=engine.CollectionResult("example","q",True,[],0,provider_request_attempts=1,provider_scope_details=details)
            orchestration.record_results(item,[result])
            self.assertEqual(item["provider_scope_observed_mode"],expected)
            self.assertEqual(item["provider_scope_applied_dimensions"],["q"] if expected=="NATIVE_FILTER_OBSERVED" else [])

    def test_scope_accounting_separates_malformed_invalid_unprojectable_and_unresolved(self):
        item={"scope_accounted":True,"records_collected_raw":10,"records_malformed":1,
              "records_quality_excluded":2,"records_scope_unprojectable":1,
              "records_scope_excluded":2,"records_scope_matched":3,"records_scope_unresolved":1}
        result=engine.CollectionResult("example","q",True,[{}]*4,10)
        orchestration.record_results(item,[result])
        self.assertEqual(item["scope_reconciliation"],{"raw":10,"accounted":10,"retained":4,"delta":0,"status":"PASS"})
        self.assertEqual(orchestration.aggregate_source_results([item])["source_record_totals"]["records_scope_unprojectable"],1)
        item["records_collected_raw"]=11
        orchestration.record_results(item,[result])
        self.assertEqual(item["scope_reconciliation"]["status"],"MISMATCH")
        self.assertEqual(item["scope_reconciliation"]["delta"],1)



class DQ01CoverageDiagnosticsTests(unittest.TestCase):
    def test_listing_coverage_not_schema_and_partial_reason_preserved(self):
        item={}
        results=[engine.CollectionResult("smartrecruiters:fixture","public_postings",True,[record()],1),
          engine.CollectionResult("smartrecruiters:fixture","listing_coverage_partial",False,[],0,"not exhausted",error_code="LISTING_COVERAGE_INCOMPLETE",failure_stage="fetch")]
        orchestration.record_results(item,results)
        self.assertEqual(item["outcome"],"partial")
        self.assertIsNone(item["error_code"])
        self.assertEqual(item["subresult_failure_counts"],{"fetch:LISTING_COVERAGE_INCOMPLETE:-":1})

if __name__ == "__main__":
    unittest.main()


class RetrieveScopeEvidenceTests(unittest.TestCase):
    def test_effective_scope_mode_reports_only_implemented_query_routes(self):
        config = {"_jscc_targeted_collection": True, "jobspipe_mode": "direct", "target_role_families": ["PROJECT_DELIVERY_MANAGEMENT"], "target_role_subfamilies": ["project_management"]}
        self.assertEqual(orchestration.provider_scope_capability({"connector": "jobspipe"}, config)[0], "QUERY_BOUNDED")
        self.assertEqual(orchestration.provider_scope_capability({"connector": "public_board", "source": "Freelancer.com"}, config)[0], "QUERY_BOUNDED")
        self.assertEqual(orchestration.provider_scope_capability({"connector": "jobicy"}, config)[0], "ENUMERATION_ONLY")
        self.assertEqual(orchestration.provider_scope_capability({"connector": "workday"}, config)[0], "QUERY_BOUNDED")


class WorkdayBoundedQueryTests(unittest.TestCase):
    def test_bounded_terms_and_unknown_fallback(self):
        config = {"_jscc_targeted_collection": True, "target_role_subfamilies": ["project_management", "program_management"]}
        self.assertEqual(orchestration.workday.scope_search_terms(config), ("program", "programme", "project"))
        self.assertEqual(orchestration.provider_scope_capability({"connector":"workday"}, config)[0], "QUERY_BOUNDED")
        self.assertEqual(orchestration.workday.scope_search_terms({**config, "target_role_subfamilies":["unknown"]}), ())
    def test_query_page_budget_and_dedup(self):
        adapter = orchestration.workday
        item = {"externalPath":"/job/shared"}
        with patch.object(adapter, "_post_page", return_value={"jobPostings":[item], "total":1}) as post:
            rows, partial = adapter._scoped_summaries({}, ("program", "project"), adapter.PAGE_SIZE*2, None)
        self.assertEqual(post.call_count, 2)
        self.assertEqual(rows, [item])
        self.assertFalse(partial)


class RetrieveRemainingGapTests(unittest.TestCase):
    def test_smartrecruiters_bounded_budget_and_unique_rows(self):
        from urllib.parse import parse_qs, urlsplit
        adapter = orchestration.smartrecruiters
        config = {"_jscc_targeted_collection": True, "target_role_subfamilies": ["project_management", "program_management"]}
        self.assertEqual(adapter.bounded_terms(config), ("program", "programme", "project"))
        shared = {"id": "same"}
        with patch.object(adapter, "_request_json", return_value={"content":[shared], "totalFound":1}) as fetch:
            rows, partial, malformed = adapter._bounded_summaries("Example", ("program", "project"), 200, None)
        self.assertEqual(malformed, 0)
        self.assertEqual(rows, [shared])
        self.assertFalse(partial)
        self.assertEqual([parse_qs(urlsplit(call.args[0]).query)["q"][0] for call in fetch.call_args_list], ["program", "project"])
        self.assertFalse(adapter.bounded_terms(config, 100))
        self.assertEqual(orchestration.provider_scope_capability({"connector":"smartrecruiters"},config)[0],"QUERY_BOUNDED")

    def test_static_route_is_not_claimed_as_dynamic_scope(self):
        config = {"_jscc_targeted_collection": True, "target_role_subfamilies":["product_owner"]}
        self.assertEqual(orchestration.provider_scope_capability({"connector":"public_board","source":"Wellfound"},config)[0],"STATIC_PRESELECTED")
        self.assertEqual(orchestration.provider_scope_capability({"connector":"public_board","source":"Remotive"},config)[0],"QUERY_BOUNDED")


class D2ScopeTriageTests(unittest.TestCase):
    def test_exact_tuple_and_remote_authorization(self):
        from types import SimpleNamespace
        base=dict(role_family="PROJECT_DELIVERY_MANAGEMENT",role_subfamily=["project_management"],work_mode="remote",contract_type="contract",country_codes=["CA"],remote_scope="Country")
        scope={"role_family":"PROJECT_DELIVERY_MANAGEMENT","role_subfamilies":["project_management"],"target_country_codes":["RO"],"remote_eligible_country_codes":["RO"],"work_modes":["remote"],"contract_types":["contract"]}
        self.assertEqual(orchestration._posting_scope_decision(SimpleNamespace(**base),scope),"EXCLUDED")
        for change,expected in [
            ({"country_codes":["RO"]},"MATCHED"),
            ({"country_codes":[],"remote_scope":"Unknown"},"UNRESOLVED"),
            ({"country_codes":["RO"],"role_family":"UNKNOWN"},"UNRESOLVED"),
            ({"country_codes":["RO"],"contract_type":"unknown"},"UNRESOLVED"),
            # Canonical country codes are applicant restrictions, not office locations.
            ({"country_codes":["CA"],"remote_scope":"EU"},"UNRESOLVED"),
            ({"country_codes":[],"remote_scope":"EU"},"MATCHED"),
            ({"country_codes":["RO"],"remote_scope":"Unknown"},"UNRESOLVED"),
            ({"country_codes":[],"remote_scope":"LATAM"},"EXCLUDED"),
            ({"country_codes":["BR"],"remote_scope":"Country","role_family":"UNKNOWN"},"EXCLUDED"),
        ]:
            self.assertEqual(orchestration._posting_scope_decision(SimpleNamespace(**{**base,**change}),scope),expected)
        other={**scope,"role_family":"PRODUCT_AGILE","role_subfamilies":["product_owner"],"target_country_codes":["CA"],"remote_eligible_country_codes":["CA"]}
        self.assertFalse(any(orchestration._posting_matches_scope(SimpleNamespace(**base),s) for s in [scope,other]))

    def test_signed_exclusions_apply_per_tuple_without_cross_profile_contamination(self):
        from types import SimpleNamespace
        base = dict(title="Senior Sales Project Manager", payload={"description":"Lead delivery."},
                    role_family="PROJECT_DELIVERY_MANAGEMENT", role_subfamily=["project_management"],
                    work_mode="onsite", contract_type="unknown", country_codes=["RO"], remote_scope="Country")
        scope = {"role_family":"PROJECT_DELIVERY_MANAGEMENT","role_subfamilies":["project_management"],
                 "target_country_codes":["RO"],"excluded_role_keywords":["Sales"]}
        posting = SimpleNamespace(**base)
        self.assertEqual(orchestration._posting_scope_decision(posting, scope),"EXCLUDED")
        self.assertEqual(orchestration._posting_scope_decision(posting,{**scope,"excluded_role_keywords":[]}),"MATCHED")
        self.assertEqual(orchestration._posting_scope_decision(posting,{**scope,"excluded_role_keywords":[],"excluded_country_codes":["RO"]}),"EXCLUDED")
        unknown=SimpleNamespace(**{**base,"title":"Project Manager","country_codes":[]})
        self.assertEqual(orchestration._posting_scope_decision(unknown,{**scope,"excluded_country_codes":["RO"]}),"UNRESOLVED")

    def test_conservative_listing_detail_admission(self):
        from retrieve_provider_queries import listing_role_excluded
        scopes=[{"role_family":"PROJECT_DELIVERY_MANAGEMENT","role_subfamilies":["project_management"]}]
        self.assertFalse(listing_role_excluded("IT Project Manager",scopes))
        self.assertTrue(listing_role_excluded("IT Service Manager",scopes))
        self.assertFalse(listing_role_excluded("Data Engineer",scopes))
        self.assertFalse(listing_role_excluded("Business Analyst / Product Owner",scopes))
        self.assertFalse(listing_role_excluded("",scopes))

    def test_worker_admission_refuses_purge_lock(self):
        from job_search_runner import verify_dev_worker_ownership
        env={"APP_ENV":"dev","CLOUD_RUN_JOB":"jscc-search-dev","GCP_RUNTIME_BUCKET":"jscc-dev-runtime-828902654738","JSCC_RUN_ID":"run-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","SOURCE_SHA":"a"*40,"JSCC_JOB_BUILD_SHA":"a"*40,"JSCC_REQUEST_SIGNATURE":"b"*64,"JSCC_RETRIEVE_SCOPE_JSON":"{}"}
        descriptor={"run_id":env["JSCC_RUN_ID"],"source_sha":env["SOURCE_SHA"],"request_signature":env["JSCC_REQUEST_SIGNATURE"],"retrieve_scope":{}}
        class Store:
            def __init__(self,payload):self.payload=payload
            def read(self,name):return ("1", self.payload)
        verify_dev_worker_ownership(env,Store(descriptor))
        with self.assertRaisesRegex(RuntimeError,"ownership denied"):
            verify_dev_worker_ownership(env,Store({"purpose":"DEV_DB_PURGE"}))


class D2NativeProviderGeoTests(unittest.TestCase):
    def test_himalayas_one_country_for_all_remote_tuples(self):
        from urllib.parse import urlsplit,parse_qs
        first={"role_family":"PROJECT_DELIVERY_MANAGEMENT","role_subfamilies":["project_management"],"work_modes":["remote"],"remote_eligible_country_codes":["RO"],"target_regions":["EU"]}
        second={**first,"role_subfamilies":["delivery_management"]}
        config={"_jscc_targeted_collection":True,"target_role_subfamilies":["project_management","delivery_management"],"_jscc_retrieve_scope":{"scopes":[first,second]}}
        self.assertEqual(orchestration.public_boards.himalayas_native_query(config),{"country":"RO"})
        self.assertEqual(orchestration.provider_scope_capability({"connector":"public_board","source":"Himalayas"},config)[0],"QUERY_BOUNDED")
        adapter=orchestration.public_boards
        with patch.object(adapter,"_fetch",return_value=(200,"application/json",b'{"jobs":[],"nextCursor":"next"}')) as fetch:
            results=adapter.collect({"name":"Himalayas"},config)
        fetch.assert_called_once()
        query=parse_qs(urlsplit(fetch.call_args.args[0]).query)
        self.assertEqual(query["country"],["RO"])
        self.assertNotIn("exclude_worldwide",query)
        self.assertTrue(results[0].provider_scope_details["listing_cap_reached"])
        self.assertFalse(results[1].ok)
        config["_jscc_retrieve_scope"]["scopes"][1]={**second,"remote_eligible_country_codes":["DE"]}
        self.assertEqual(adapter.himalayas_native_query(config),{})
        self.assertEqual(orchestration.provider_scope_capability({"connector":"public_board","source":"Himalayas"},config)[0],"ENUMERATION_ONLY")

    def test_observed_parameters_differ_from_attempt_count_and_capability(self):
        from urllib.request import Request
        import job_search as engine
        request=Request("https://board.example/wday/cxs/tenant/site/jobs",data=b'{"searchText":"project","limit":20,"offset":0,"secret":"not-logged","appliedFacets":{"secret":["x"]}}')
        self.assertEqual(engine._observed_scope_request(request),{"searchText":"project","limit":20,"offset":0})
        self.assertEqual(engine._observed_scope_request(Request("https://board.example/api/pcsx/search?query=delivery&start=0&num=20&domain=private")) ,{"query":"delivery","num":20,"start":0})
        self.assertIsNone(engine._observed_scope_request(Request("https://board.example/secret?query=project")))
        caps=orchestration.provider_scope_dimensions({"connector":"workday"})
        self.assertIsNone(caps["geography"])
        self.assertEqual(caps["role"],"searchText")
        self.assertIsNone(orchestration.provider_scope_dimensions({"connector":"jobicy"})["geography"])
