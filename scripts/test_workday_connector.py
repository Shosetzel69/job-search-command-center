import json
import unittest
from unittest.mock import Mock, patch

import job_search_workday as workday


class FakeResponse:
    def __init__(self, payload):
        self.body = json.dumps(payload).encode("utf-8")

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def read(self, _size=-1):
        return self.body


class WorkdayConnectorTests(unittest.TestCase):
    def test_request_json_retries_http_429(self):
        from urllib.error import HTTPError
        error = HTTPError("https://example.com", 429, "Too Many Requests", {"Retry-After": "1"}, None)
        opener = Mock(side_effect=[error, FakeResponse({"ok": True})])
        request = workday.Request("https://example.com")
        with patch.object(workday.time, "sleep") as sleep:
            payload = workday._request_json(request, opener=opener)
        self.assertEqual(payload, {"ok": True})
        self.assertEqual(opener.call_count, 2)
        sleep.assert_called_once()

    def test_parse_career_url_with_locale(self):
        board = workday.parse_career_url(
            "https://example.wd3.myworkdayjobs.com/en-US/External"
        )
        self.assertEqual(board["tenant"], "example")
        self.assertEqual(board["site"], "External")
        self.assertEqual(board["locale"], "en-US")
        self.assertEqual(
            board["cxs_base"],
            "https://example.wd3.myworkdayjobs.com/wday/cxs/example/External",
        )

    def test_collect_lists_details_and_normalizes(self):
        opener = Mock(side_effect=[
            FakeResponse({
                "total": 1,
                "jobPostings": [{
                    "title": "IT Project Manager",
                    "externalPath": "/job/Bucharest/IT-Project-Manager_R-100",
                    "locationsText": "Bucharest, Romania",
                    "postedOn": "Posted Today",
                }],
            }),
            FakeResponse({
                "jobPostingInfo": {
                    "jobReqId": "R-100",
                    "title": "IT Project Manager",
                    "jobDescription": "<p>Lead enterprise delivery</p>",
                    "location": "Bucharest, Romania",
                    "startDate": "2026-09-07",
                    "timeType": "Full time",
                    "remoteType": "Remote",
                    "jobRequisitionLocation": {
                        "country": {"alpha2Code": "RO"}
                    },
                }
            }),
        ])

        results = workday.collect(
            "https://example.wd3.myworkdayjobs.com/en-US/External",
            "Example Co",
            opener=opener,
        )

        self.assertEqual(len(results), 1)
        self.assertTrue(results[0].ok)
        self.assertEqual(results[0].total_available, 1)
        record = results[0].records[0]
        self.assertEqual(record["id"], "workday:example:External:R-100")
        self.assertEqual(record["job_title"], "IT Project Manager")
        self.assertEqual(record["company"], "Example Co")
        self.assertEqual(record["countries"], ["Romania"])
        self.assertTrue(record["remote"])
        self.assertEqual(record["work_arrangement"], "remote")
        self.assertEqual(record["date_posted"], "2026-09-07")
        self.assertIn("Lead enterprise delivery", record["description"])
        self.assertEqual(
            record["source_url"],
            "https://example.wd3.myworkdayjobs.com/en-US/External/job/Bucharest/IT-Project-Manager_R-100",
        )
        self.assertEqual(opener.call_count, 2)

        list_request = opener.call_args_list[0].args[0]
        self.assertEqual(list_request.get_method(), "POST")
        payload = json.loads(list_request.data)
        self.assertEqual(payload["limit"], 20)
        self.assertEqual(payload["offset"], 0)

    def test_collect_paginates_in_twenty_item_pages(self):
        first = [
            {"title": f"Role {i}", "externalPath": f"/job/X/Role_{i}"}
            for i in range(20)
        ]
        second = [
            {"title": "Role 20", "externalPath": "/job/X/Role_20"}
        ]
        responses = [
            FakeResponse({"total": 21, "jobPostings": first}),
            FakeResponse({"total": 0, "jobPostings": second}),
        ]
        for i in range(21):
            responses.append(FakeResponse({
                "jobPostingInfo": {
                    "jobReqId": f"R-{i}",
                    "title": f"Role {i}",
                    "jobDescription": "<p>Delivery</p>",
                    "location": "Romania",
                    "country": "RO",
                }
            }))
        opener = Mock(side_effect=responses)

        results = workday.collect(
            "https://example.wd3.myworkdayjobs.com/External",
            "Example Co",
            max_postings=50,
            opener=opener,
        )

        self.assertEqual(results[0].total_available, 21)
        self.assertEqual(opener.call_count, 23)
        second_request = opener.call_args_list[1].args[0]
        self.assertEqual(json.loads(second_request.data)["offset"], 20)

    def test_parallel_detail_workers_preserve_all_records(self):
        summaries = [
            {"title": f"Role {i}", "externalPath": f"/job/X/Role_{i}"}
            for i in range(4)
        ]
        list_response = FakeResponse({"total": 4, "jobPostings": summaries})

        def opener(request, timeout=30):
            if request.get_method() == "POST":
                return list_response
            path = request.full_url.rsplit("_", 1)[-1]
            i = int(path)
            return FakeResponse({
                "jobPostingInfo": {
                    "jobReqId": f"R-{i}",
                    "title": f"Role {i}",
                    "jobDescription": "<p>Delivery</p>",
                    "location": "Romania",
                    "country": "RO",
                }
            })

        results = workday.collect(
            "https://example.wd3.myworkdayjobs.com/External",
            "Example Co",
            max_postings=10,
            opener=opener,
            detail_workers=4,
        )
        self.assertEqual(len(results[0].records), 4)
        self.assertEqual(
            {record["id"] for record in results[0].records},
            {f"workday:example:External:R-{i}" for i in range(4)},
        )

    def test_invalid_detail_worker_count_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "detail_workers"):
            workday.collect(
                "https://example.wd3.myworkdayjobs.com/External",
                "Example Co",
                detail_workers=9,
            )

    def test_invalid_host_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "myworkdayjobs"):
            workday.collect("https://example.com/External", "Example Co")

    def test_missing_site_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "site name"):
            workday.collect("https://example.wd3.myworkdayjobs.com/", "Example Co")

    def test_missing_company_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "company_name"):
            workday.collect(
                "https://example.wd3.myworkdayjobs.com/External", ""
            )

    def test_malformed_list_payload_is_rejected(self):
        opener = Mock(return_value=FakeResponse({"total": 1}))
        with self.assertRaisesRegex(ValueError, "jobPostings array"):
            workday.collect(
                "https://example.wd3.myworkdayjobs.com/External",
                "Example Co",
                opener=opener,
            )

    def test_invalid_external_path_is_rejected(self):
        opener = Mock(return_value=FakeResponse({
            "total": 1,
            "jobPostings": [{"title": "Role", "externalPath": "bad"}],
        }))
        with self.assertRaisesRegex(ValueError, "externalPath"):
            workday.collect(
                "https://example.wd3.myworkdayjobs.com/External",
                "Example Co",
                opener=opener,
            )


    def test_malformed_workday_row_is_isolated_and_reported_partial(self):
        opener = Mock(side_effect=[
            FakeResponse({"total": 2, "jobPostings": [
                {"title": "Bad", "externalPath": "https://evil.example/job"},
                {"title": "Delivery Manager", "externalPath": "/job/Bucharest/Delivery-Manager_R-123"},
            ]}),
            FakeResponse({"jobPostingInfo": {
                "jobReqId": "R-123", "title": "Delivery Manager",
                "jobDescription": "<p>Lead delivery</p>", "location": "Bucharest",
            }}),
        ])
        results = workday.collect(
            "https://example.wd3.myworkdayjobs.com/External", "Example Co", opener=opener
        )
        self.assertEqual(len(results), 2)
        self.assertTrue(results[0].ok)
        self.assertEqual(len(results[0].records), 1)
        self.assertEqual(results[0].records[0]["job_title"], "Delivery Manager")
        self.assertFalse(results[1].ok)
        self.assertEqual(results[1].error_code, "SCHEMA_ERROR")
        self.assertEqual(results[1].failure_stage, "parse")
        self.assertEqual(opener.call_count, 2)

    def test_workday_external_path_rejects_cross_origin_and_traversal(self):
        for path in ("//example.com/jobs", "/../jobs", "/job/../other", "/job/role?redirect=foo",
                     "https://example.com/job", "/job/\\\\evil"):
            with self.subTest(path=path):
                self.assertFalse(workday._valid_external_path(path))
        self.assertTrue(workday._valid_external_path("/job/Bucharest/Role_R-2"))

    def test_detail_error_retains_valid_jobs_and_marks_partial(self):
        from urllib.error import HTTPError
        opener = Mock(side_effect=[
            FakeResponse({"total": 2, "jobPostings": [
                {"title": "A", "externalPath": "/job/A"},
                {"title": "B", "externalPath": "/job/B"},
            ]}),
            HTTPError("https://example.wd3.myworkdayjobs.com/job/A", 404, "Gone", {}, None),
            FakeResponse({"jobPostingInfo": {"jobReqId": "B", "title": "B",
                "location": "Bucharest", "jobDescription": "<p>Delivery</p>"}}),
        ])
        results = workday.collect("https://example.wd3.myworkdayjobs.com/External",
                                  "Example", opener=opener)
        self.assertEqual(len(results), 2)
        self.assertTrue(results[0].ok)
        self.assertEqual(len(results[0].records), 1)
        self.assertEqual(results[1].http_status, 404)
        self.assertFalse(results[1].ok)

    def test_detail_rate_limit_stops_future_requests_and_never_returns_empty_success(self):
        from urllib.error import HTTPError
        opener = Mock(side_effect=[
            FakeResponse({"total": 2, "jobPostings": [
                {"title": "A", "externalPath": "/job/A"},
                {"title": "B", "externalPath": "/job/B"},
            ]}),
            HTTPError("https://example.wd3.myworkdayjobs.com/job/A", 429, "Limit",
                      {"Retry-After": "120"}, None),
        ])
        results = workday.collect("https://example.wd3.myworkdayjobs.com/External",
                                  "Example", opener=opener)
        self.assertEqual(opener.call_count, 2)
        self.assertFalse(any(result.ok for result in results))
        self.assertEqual(results[0].error_code, "RATE_LIMITED")

    def test_workday_missing_work_mode_is_unknown_and_listing_fields_are_provisional(self):
        board = workday.parse_career_url("https://example.wd3.myworkdayjobs.com/External")
        summary = {"title": "Role", "externalPath": "/job/A", "locationsText": "Bucharest"}
        row = workday.normalize({"jobPostingInfo": {"jobReqId": "A"}}, summary, board, "Example")
        self.assertEqual(row["work_arrangement"], "unknown")
        self.assertEqual(row["_jscc_field_provenance"]["title"], "LISTING_CARD")
        self.assertEqual(row["_jscc_field_provenance"]["location"], "LISTING_CARD")
        row = workday.normalize({"jobPostingInfo": {"jobReqId": "A", "remoteType": "Hybrid"}}, summary, board, "Example")
        self.assertEqual(row["work_arrangement"], "hybrid")
        self.assertFalse(row["remote"])

    def test_workday_429_respects_retry_after(self):
        from urllib.error import HTTPError
        error = HTTPError("https://example.com", 429, "Too Many Requests",
                          {"Retry-After": "10"}, None)
        opener = Mock(side_effect=[error, FakeResponse({"ok": True})])
        with patch.object(workday.time, "sleep") as sleep:
            self.assertEqual(workday._request_json(workday.Request("https://example.com"),
                                                   opener=opener), {"ok": True})
        sleep.assert_called_once_with(10)

    def test_workday_429_http_date_and_invalid_header(self):
        from datetime import datetime, timedelta, timezone
        from email.utils import format_datetime
        from urllib.error import HTTPError
        for header in (format_datetime(datetime.now(timezone.utc) + timedelta(minutes=2), usegmt=True), "invalid"):
            with self.subTest(header=header):
                error = HTTPError("https://example.com", 429, "Limit", {"Retry-After": header}, None)
                opener = Mock(side_effect=[error])
                with patch.object(workday.time, "sleep") as sleep:
                    with self.assertRaises(HTTPError):
                        workday._request_json(workday.Request("https://example.com"), opener=opener)
                sleep.assert_not_called()
                self.assertEqual(opener.call_count, 1)

    def test_workday_429_long_cooldown_fails_closed(self):
        from urllib.error import HTTPError
        error = HTTPError("https://example.com", 429, "Too Many Requests",
                          {"Retry-After": "120"}, None)
        opener = Mock(side_effect=[error])
        with patch.object(workday.time, "sleep") as sleep:
            with self.assertRaises(HTTPError):
                workday._request_json(workday.Request("https://example.com"), opener=opener)
        sleep.assert_not_called()
        self.assertEqual(opener.call_count, 1)


if __name__ == "__main__":
    unittest.main()
