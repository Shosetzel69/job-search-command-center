import unittest
from unittest.mock import Mock, patch

import job_search_public_boards as boards


class PublicBoardAdapterTests(unittest.TestCase):
    def test_current_dynamite_and_powertofly_routes(self):
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["Dynamite Jobs"]["kind"], "heading_list")
        self.assertIn("/skill/remote-project-management-jobs", boards.PUBLIC_BOARD_SOURCES["Dynamite Jobs"]["url"])
        self.assertFalse(boards.browser_required("Dynamite Jobs"))
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["PowerToFly"]["kind"], "rendered_links")
        self.assertIn("powertofly.com/jobs/", boards.PUBLIC_BOARD_SOURCES["PowerToFly"]["url"])
        self.assertTrue(boards.browser_required("PowerToFly"))
        self.assertRegex("/jobs/detail/2581003", boards.PUBLIC_BOARD_SOURCES["PowerToFly"]["job_path"])

    def test_mantu_uses_public_brand_links(self):
        spec = boards.PUBLIC_BOARD_SOURCES["Mantu"]
        self.assertEqual(spec["kind"], "rendered_links")
        self.assertEqual(spec["url"], "https://careers.mantu.com/jobs")
        html = ('<a href="/brands/amaris-consulting/jobs/45293">Project Manager</a> Brussels Belgium Permanent Job'
                '<a href="/brands/mantu/jobs/financial-accounts-manager-f-m-x-45955">Financial Accounts Manager</a>'
                '<a href="https://other.example/brands/mantu/jobs/45956">External</a>')
        with patch.object(boards.browser, "render", return_value=(spec["url"], html, {"browser_status":"rendered"})):
            rows = boards._rendered_career_board(spec["url"], "Mantu", spec["job_path"])
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["job_title"], "Project Manager")
        self.assertIn("Belgia", rows[0]["countries"])
        self.assertEqual([row["id"] for row in rows], ["mantu:45293","mantu:45955"])
        self.assertTrue(rows[1]["source_url"].endswith("-45955"))

    def test_altia_bizneo_paginates_public_jobs(self):
        pages = {
            "https://opportunities.altia.es/jobs": (
                200, "text/html",
                b'<a href="/jobs/senior-project-manager-far-site">Senior Project Manager | Far-site</a> Brussel Teletrabajo/Remoto'
            ),
            "https://opportunities.altia.es/jobs?page=2": (
                200, "text/html",
                b'<a href="/jobs/project-manager-7be4b255-1939-48af-a04e-49ebc5765f67">Project Manager</a> Brussel Hybrid'
            ),
            "https://opportunities.altia.es/jobs?page=3": (200, "text/html", b"<html></html>"),
        }

        def fake_fetch(url, accept):
            return pages[url]

        with patch.object(boards, "_fetch", side_effect=fake_fetch):
            rows = boards._bizneo_job_board("https://opportunities.altia.es/jobs", "Altia")

        self.assertEqual(len(rows), 2)
        self.assertTrue(all(row["company"] == "Altia" for row in rows))
        self.assertTrue(all(row["remote"] for row in rows))
        self.assertTrue(any(row["job_title"] == "Senior Project Manager | Far-site" for row in rows))

    def test_eures_collect_uses_keyword_entry(self):
        captured = {}
        def fake_post(url, payload):
            captured.update(payload)
            return {"jvs": []}
        with patch.object(boards, "_post_json", side_effect=fake_post):
            result = boards.collect({"name": "EURES"})
        self.assertEqual(result[0].records, [])
        self.assertEqual(captured["resultsPerPage"], 50)
        self.assertEqual(captured["keywords"], [{"keyword": "project manager", "specificSearchCode": "EVERYWHERE"}])

    def test_eures_epoch_milliseconds_are_normalized(self):
        self.assertEqual(boards._epoch_iso(1790330400000), "2026-09-25T10:00:00+00:00")

    def test_brains_collects_root_level_job_posts(self):
        archive = """<a href="/contact/">Contact</a><a href="/devops-cloud-architect-switzerland/">DevOps Cloud Architect - Switzerland</a>"""
        detail = """<h1>DevOps Cloud Architect - Switzerland</h1><p>BRAINS CONSULTING is recruiting. Location Switzerland. Remote possible.</p>"""
        with patch.object(boards, "_fetch", side_effect=[
            (200, "text/html", archive.encode()),
            (200, "text/html", detail.encode()),
        ]):
            rows = boards._brains("https://www.brainsconsulting.ro/category/locuri-de-munca/")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["job_title"], "DevOps Cloud Architect - Switzerland")

    def test_numeric_job_path_patterns_match_digits(self):
        cases = {
            "Mantu": "/brands/foo/jobs/12345",
            "Serco Europe": "/eu/en/job/308663/user-support",
            "PowerToFly": "/jobs/detail/12345",
            "Wellfound": "/jobs/4797157-project-manager",
            "SkipTheDrive": "/job/remote-project-manager-12345/",
            "GitHub": "/careers-home/jobs/12345",
        }
        for source, path in cases.items():
            with self.subTest(source=source):
                self.assertRegex(path, boards.PUBLIC_BOARD_SOURCES[source]["job_path"])

    def test_wordpress_archive_extracts_real_job_links(self):
        html = """<h2><a href="/job/project-manager-123/">Project Manager – 123</a></h2>
        <p>Remote UK Contract Posted 2 days ago</p>
        <h2><a href="/job/delivery-manager-456/">Delivery Manager – 456</a></h2>
        <p>London Permanent Posted 1 day ago</p>"""
        with patch.object(boards, "_fetch", return_value=(200, "text/html", html.encode())):
            rows = boards._wordpress_archive("https://example.com/category/jobs/", "Example")
        self.assertEqual(len(rows), 2)
        self.assertTrue(rows[0]["source_url"].startswith("https://example.com/job/"))

    def test_recovered_source_routes_use_current_public_shapes(self):
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["Remote.co"]["url"], "https://remote.co/remote-jobs/project-manager")
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["Remote.co"]["kind"], "rendered_heading_list")
        self.assertTrue(boards.browser_required("Remote.co"))
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["FlexJobs"]["kind"], "rendered_heading_list")
        self.assertTrue(boards.browser_required("FlexJobs"))
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["eFinancialCareers"]["kind"], "rendered_links")
        self.assertTrue(boards.browser_required("eFinancialCareers"))
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["Worldpay / Global Payments"]["kind"], "rendered_links")
        self.assertTrue(boards.browser_required("Worldpay / Global Payments"))
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["GitHub"]["kind"], "linked_jobs")
        self.assertFalse(boards.browser_required("GitHub"))
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["Wellfound"]["url"], "https://wellfound.com/role/project-manager")
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["Flexa"]["kind"], "heading_list")
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["Crossover"]["kind"], "heading_list")
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["Proactive.IT"]["kind"], "wordpress_archive")
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["Lawrence Harvey"]["url"], "https://www.lawrenceharvey.com/candidates")
        self.assertEqual(boards.PUBLIC_BOARD_SOURCES["Stripe"]["job_path"], r"/careers/listing/[^/?#]+/\d+")
        self.assertTrue(boards.browser_required("Float"))
        self.assertTrue(boards.browser_required("W Talent"))
        self.assertTrue(boards.browser_required("Lawrence Harvey"))

    def test_float_uses_rendered_authoritative_open_roles(self):
        html = """<h2>Current open roles</h2><a href="/careers/technical-project-manager">Technical Project Manager</a>"""
        with patch.object(boards.browser, "render", return_value=("https://www.float.com/careers", html, {})):
            rows = boards._float_careers("https://www.float.com/careers")
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["job_title"], "Technical Project Manager")
        self.assertEqual(rows[0]["source_url"], "https://www.float.com/careers/technical-project-manager")

    def test_float_rendered_authoritative_empty_is_success_empty(self):
        html = """<h2>Current open roles</h2><p>There are no openings right now.</p>"""
        with patch.object(boards.browser, "render", return_value=("https://www.float.com/careers", html, {})):
            self.assertEqual(boards._float_careers("https://www.float.com/careers"), [])

    def test_float_falls_back_to_static_authoritative_empty(self):
        rendered = """<main><h1>Float Careers</h1></main>"""
        static = """<h2>Current open roles</h2><p>If you don't see a role that's right for you, let us know you're interested.</p>"""
        with patch.object(boards.browser, "render", return_value=("https://www.float.com/careers", rendered, {})), \
             patch.object(boards, "_fetch", return_value=(200, "text/html", static.encode())):
            self.assertEqual(boards._float_careers("https://www.float.com/careers"), [])

    def test_float_marker_survives_nested_markup(self):
        html = """<h2>Current <span>open</span> roles</h2><p>No matching opening.</p>"""
        with patch.object(boards.browser, "render", return_value=("https://www.float.com/careers", html, {})):
            self.assertEqual(boards._float_careers("https://www.float.com/careers"), [])

    def test_eures_normalizes_public_search_response(self):
        rows=boards._eures({"numberRecords":1,"jvs":[{
            "id":"abc123","title":"IT Project Manager","description":"Coordinate delivery",
            "creationDate":1790330400000,
            "locationMap":{"RO":["RO321"]},
            "positionScheduleCodes":["fulltime"],
            "employer":{"name":"Example SA"},
            "translations":{},
        }]})
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["company"],"Example SA")
        self.assertEqual(rows[0]["countries"],["Romania"])
        self.assertIn("abc123",rows[0]["source_url"])

    def test_remoteok_normalizes_public_api(self):
        rows = boards._remoteok([
            {"legal":"meta"},
            {"id":"42","position":"Technical Project Manager","company":"Acme",
             "description":"Delivery role","location":"Europe",
             "url":"https://remoteok.com/remote-jobs/42","date":"2026-09-25T10:00:00+00:00",
             "tags":["project-management"]},
        ])
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Technical Project Manager")
        self.assertTrue(rows[0]["remote"])

    def test_himalayas_normalizes_jobs_array(self):
        rows = boards._himalayas({"jobs":[{
            "guid":"h-1","title":"Program Manager","companyName":"Example",
            "description":"Coordinate programs","pubDate":1790330400,
            "applicationLink":"https://example.com/jobs/1",
            "locationRestrictions":["Romania"],"employmentType":"Full Time",
        }]})
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["countries"],["Romania"])

    def test_working_nomads_normalizes_array(self):
        rows = boards._workingnomads([{
            "url":"https://workingnomads.com/jobs/123",
            "title":"Delivery Manager","company_name":"NomadCo",
            "description":"Delivery","category_name":"Management",
            "location":"Europe","pub_date":"2026-09-25T08:00:00Z",
        }])
        self.assertEqual(rows[0]["job_title"],"Delivery Manager")

    def test_jobgether_validates_shape(self):
        with self.assertRaises(ValueError):
            boards._jobgether([])
        rows = boards._jobgether({"jobs":[{
            "id":"j1","title":"Project Manager","company":"Co",
            "url":"https://jobgether.com/job/j1","location":"Romania",
            "remote":"Remote","contractType":"Contract","postedAt":"2026-09-25T08:00:00Z",
        }]})
        self.assertTrue(rows[0]["remote"])

    def test_pangian_public_job_feed(self):
        xml=b'''<?xml version="1.0"?><rss><channel>
          <item>
            <title>Technical Project Manager</title>
            <link>https://pangian.com/remote/job/technical-project-manager-remote/</link>
            <description>Remote Europe delivery</description>
            <pubDate>Sun, 04 Oct 2026 10:00:00 +0000</pubDate>
          </item>
        </channel></rss>'''
        rows=boards._pangian_feed(xml,"https://pangian.com/feed/?post_type=job_listing")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Technical Project Manager")
        self.assertEqual(rows[0]["sources"][0]["provider"],"Pangian")

    def test_pangian_empty_feed_is_not_authoritative_zero(self):
        xml=b'''<?xml version="1.0"?><rss><channel><title>Pangian</title></channel></rss>'''
        with self.assertRaisesRegex(ValueError,"not authoritative"):
            boards._pangian_feed(xml,"https://pangian.com/feed/?post_type=job_listing")

    def test_rss_empty_feed_is_valid_empty_result(self):
        xml=b'<?xml version="1.0"?><rss><channel><title>Jobs</title></channel></rss>'
        self.assertEqual(boards._rss(xml,"Example","https://example.com/feed"),[])

    def test_rss_skips_malformed_item_and_decodes_html_named_entity(self):
        xml=b'''<?xml version="1.0"?><rss><channel>
          <item><title>Broken</title><link>   </link></item>
          <item><title>Scrum Master &hellip;</title><link>https://example.com/jobs/7</link>
          <description>Agile &amp; delivery</description><guid>7</guid>
          <pubDate>Thu, 25 Sep 2026 10:00:00 +0000</pubDate></item>
        </channel></rss>'''
        rows=boards._rss(xml,"Example","https://example.com/feed")
        self.assertEqual(len(rows),1)
        self.assertIn("Scrum Master",rows[0]["job_title"])
        self.assertEqual(rows[0]["source_url"],"https://example.com/jobs/7")

    def test_eu_careers_table_parser_extracts_public_vacancy(self):
        html='''<table><tr><th>Title</th></tr><tr>
          <td><a href="/en/job/123">IT Service Manager</a></td>
          <td>Information Technology</td><td>AD 7</td><td>EU Agency</td>
          <td>Brussels (Belgium)</td><td>25/09/2026</td><td>15/10/2026 - 12:00</td>
        </tr></table>'''
        with patch.object(boards,"_fetch",side_effect=[
            (200,"text/html",html.encode()),
            (200,"text/html",b"<html><body>No rows</body></html>"),
        ]):
            rows=boards._eu_careers("https://eu-careers.europa.eu/en/job-opportunities/open-vacancies/cast")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"IT Service Manager")
        self.assertEqual(rows[0]["company"],"EU Agency")
        self.assertIn("Belgia",rows[0]["countries"])
        self.assertEqual(rows[0]["date_posted"],"2026-09-25T00:00:00+00:00")

    def test_eu_careers_alternate_maps_contract_and_dates_from_verified_headers(self):
        base = boards.PUBLIC_BOARD_SOURCES["EU Careers / EPSO"]["url"]
        headers = "<tr>" + "".join("<th>" + h + "</th>" for h in
            ["Title","Contract type","Grade","Institution/EU body","Location(s)","Deadline","Post date"]) + "</tr>"
        row = """<tr><td><a href="/en/job-opportunities/project-officer/example-123">IT Project Officer</a></td>
          <td>Contract staff</td><td>FG IV</td><td>EU Agency</td><td>Brussels (Belgium)</td>
          <td>20/12/2026 - 12:00</td><td>15/12/2026</td></tr>"""
        with patch.object(boards,"PublicClient") as factory:
            client = factory.return_value
            client.get.side_effect = [(base+"?order=created&sort=desc&page=0", "<table>"+headers+row+"</table>"),
                (base+"?order=created&sort=desc&page=1", "<table>"+headers+"</table>")]
            rows = boards._eu_careers(base)
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["date_posted"],"2026-12-15T00:00:00+00:00")
        self.assertEqual(rows[0]["employment_statuses"],["Contract staff"])
        self.assertIn("20/12/2026",rows[0]["description"])
        with patch.object(boards,"PublicClient") as factory:
            factory.return_value.get.return_value = (base+"?order=created&sort=desc&page=0", "<table>"+row+"</table>")
            with self.assertRaisesRegex(ValueError,"headings"):
                boards._eu_careers(base)

    def test_remotive_public_api_normalizes_jobs(self):
        rows = boards._remotive({"jobs":[{
            "id":123,"title":"IT Project Manager","company_name":"Example",
            "description":"Lead delivery","candidate_required_location":"Europe",
            "url":"https://remotive.com/remote-jobs/project-management/it-project-manager-123",
            "publication_date":"2026-09-27T08:00:00Z","job_type":"full_time",
        }]})
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"IT Project Manager")
        self.assertTrue(rows[0]["remote"])

    def test_landing_jobs_api_paginates_public_json(self):
        page=[{"id":1,"title":"Project Manager","country_name":"Portugal",
               "city":"Lisbon","published_at":"2026-09-27T08:00:00Z"}]
        with patch.object(boards,"_fetch",return_value=(200,"application/json",__import__("json").dumps(page).encode())):
            rows=boards._landing_jobs_api("https://landing.jobs/api/v1/jobs")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Project Manager")

    def test_landing_jobs_api_falls_back_to_json_suffix(self):
        page=[{"id":1,"title":"Project Manager","country_name":"Portugal",
               "city":"Lisbon","published_at":"2026-09-27T08:00:00Z"}]
        def fake_fetch(url, accept):
            if "/jobs?" in url:
                raise RuntimeError("HTTP 403")
            return (200,"application/json",__import__("json").dumps(page).encode())
        with patch.object(boards,"_fetch",side_effect=fake_fetch) as fetch:
            rows=boards._landing_jobs_api("https://landing.jobs/api/v1/jobs")
        self.assertEqual(len(rows),1)
        self.assertTrue(any("/jobs.json?" in call.args[0] for call in fetch.call_args_list))

    def test_eu_remote_uses_202_feed_when_it_contains_jobs(self):
        xml=b'''<?xml version="1.0"?><rss><channel><item>
          <title>Remote Project Manager</title><link>https://euremotejobs.com/job/remote-project-manager/</link>
          <pubDate>Sun, 27 Sep 2026 08:00:00 +0000</pubDate></item></channel></rss>'''
        with patch.object(boards,"_fetch",return_value=(202,"application/rss+xml",xml)):
            rows=boards._eu_remote_jobs("https://euremotejobs.com/","https://euremotejobs.com/feed/")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Remote Project Manager")

    def test_eu_remote_accepts_202_html_fallback(self):
        html='''<div><a href="/job/pm-202/">Project Manager</a>
        Example Europe Full Time Project Management Posted 2 hours ago</div>'''
        with patch.object(boards,"_fetch",side_effect=[
            (202,"text/html",b"<html>pending</html>"),
            (202,"text/html",html.encode()),
        ]):
            rows=boards._eu_remote_jobs("https://euremotejobs.com/","https://euremotejobs.com/feed/")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Project Manager")

    def test_eu_remote_falls_back_to_public_html_jobs(self):
        html='''<div><a href="/job/pm-123/">Technical Project Manager</a>
        Example Co Europe Full Time Project Management Posted 6 hours ago</div>'''
        with patch.object(boards,"_fetch",side_effect=[
            (202,"application/rss+xml",b"<html>pending</html>"),
            (200,"text/html",html.encode()),
        ]):
            rows=boards._eu_remote_jobs("https://euremotejobs.com/","https://euremotejobs.com/feed/")
        self.assertEqual(len(rows),1)
        self.assertTrue(rows[0]["remote"])
        self.assertIsNotNone(rows[0]["date_posted"])

    def test_worldline_uses_rmk_public_job_table(self):
        html='''<table><tr>
          <td><a href="/job/Paris-Technical-Project-Manager/789/">Technical Project Manager</a></td>
          <td>Paris, FR</td><td>Sep 27, 2026</td>
        </tr></table>'''
        with patch.object(boards,"_fetch",side_effect=[
            (200,"text/html",html.encode()),
            (200,"text/html",html.encode()),
        ]):
            rows=boards._worldline("https://jobs.worldline.com/viewalljobs/")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["company"],"Worldline")
        self.assertIn("Franta",rows[0]["countries"])

    def test_worldline_uses_public_rmk_tile_endpoint_and_paginates(self):
        first_page="<table>" + "".join(
            f'<tr><td><a href="/job/City-Role-{i}/{300000+i}/">Role {i}</a></td>'
            f'<td>Bucharest, RO</td><td>Oct 04, 2026</td></tr>'
            for i in range(10)
        ) + "</table>"
        second_page='''<table><tr>
          <td><a href="/job/Paris-Delivery-Manager/399999/">Delivery Manager</a></td>
          <td>Paris, FR</td><td>Oct 04, 2026</td>
        </tr></table>'''
        with patch.object(boards,"_fetch",side_effect=[
            (200,"text/html",first_page.encode()),
            (200,"text/html",second_page.encode()),
        ]) as fetch:
            rows=boards._worldline("https://jobs.worldline.com/viewalljobs/")
        self.assertEqual(len(rows),11)
        self.assertEqual(fetch.call_count,2)
        self.assertIn("/tile-search-results/",fetch.call_args_list[0].args[0])
        self.assertIn("startrow=10",fetch.call_args_list[1].args[0])
        self.assertTrue(any(row["job_title"]=="Delivery Manager" for row in rows))
        self.assertTrue(any("Romania" in row["countries"] for row in rows))
        self.assertTrue(any("Franta" in row["countries"] for row in rows))

    def test_nato_taleo_parser_extracts_public_vacancy_rows(self):
        payload={
            "requisitionList":[{
                "jobId":"261453",
                "contestNo":"261453",
                "column":["Support Analyst (CapDev)", "[\"Belgium-Mons\"]", "Sep 27, 2026"],
            }],
            "pagingData":{"currentPageNo":1,"pageSize":25,"totalCount":1},
        }
        with patch.object(boards,"_taleo_post_json",return_value=payload) as post:
            rows=boards._nato_taleo(
                "https://nato.taleo.net/careersection/2/jobsearch.ftl?lang=en",
                "101430233",
                "2",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Support Analyst (CapDev)")
        self.assertEqual(rows[0]["company"],"NATO")
        self.assertIn("Belgia",rows[0]["countries"])
        self.assertIn("job=261453",rows[0]["source_url"])
        self.assertIn("portal=101430233",post.call_args.args[0])

    def test_nato_malformed_listing_does_not_discard_valid_row(self):
        payload = {"requisitionList": [
            {"jobId":"broken", "column":["", "Belgium-Mons"]},
            {"jobId":"valid", "column":["Delivery Manager", "Belgium-Mons", "Sep 27, 2026"]},
        ], "pagingData":{"pageSize":25,"totalCount":2}}
        diagnostics = {}
        with patch.object(boards, "_taleo_post_json", return_value=payload):
            rows = boards._nato_taleo("https://nato.taleo.net/careersection/2/jobsearch.ftl?lang=en",
                                     diagnostics=diagnostics)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["job_title"], "Delivery Manager")
        self.assertEqual(rows[0]["_jscc_field_provenance"]["description"], "LISTING_CARD")
        self.assertEqual(diagnostics["invalid_postings"], 1)

    def test_atos_table_parser_extracts_public_job_rows(self):
        html='''<table><tr>
          <td><a href="/job/Timisoara-Project-Manager/123456/">Project Manager</a></td>
          <td>Timisoara, RO</td><td>Sep 27, 2026</td>
        </tr></table>'''
        with patch.object(boards,"_fetch",side_effect=[
            (200,"text/html",html.encode()),
            (200,"text/html",html.encode()),
        ]):
            rows=boards._atos("https://jobs.atos.net/go/Jobs-in-Romania/3686501/")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Project Manager")
        self.assertEqual(rows[0]["company"],"Atos")
        self.assertEqual(rows[0]["date_posted"],"2026-09-27T00:00:00+00:00")
        self.assertIn("Romania",rows[0]["countries"])

    def test_rmk_anchor_fallback_and_path_pagination(self):
        html='''<section>
          <a class="jobTitle-link" href="/job/Bucharest-Delivery-Manager/987654/">Delivery Manager</a>
          Bucharest, RO Sep 26, 2026
        </section>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())) as fetch:
            rows=boards._worldline("https://jobs.worldline.com/viewalljobs/")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Delivery Manager")
        self.assertIn("Romania",rows[0]["countries"])
        self.assertEqual(rows[0]["date_posted"],"2026-09-26T00:00:00+00:00")
        self.assertIn("sortColumn=referencedate",fetch.call_args.args[0])
        self.assertIn("/tile-search-results/",fetch.call_args.args[0])
        self.assertEqual(
            boards._rmk_page_url("https://jobs.worldline.com/viewalljobs/",50),
            "https://jobs.worldline.com/viewalljobs/50/?q=&sortColumn=referencedate&sortDirection=desc",
        )

    def test_remote_co_list_parser_extracts_job_detail_links(self):
        html='''<div>New! Today <h3><a href="/job-details/project-manager-abc">Project Manager</a></h3>
          <h4>Example Inc</h4></div>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._remote_co("https://remote.co/remote-jobs")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Project Manager")
        self.assertEqual(rows[0]["company"],"Example Inc")
        self.assertTrue(rows[0]["remote"])
        self.assertIsNotNone(rows[0]["date_posted"])

    def test_jobs4it_parser_extracts_recent_public_jobs(self):
        html='''<section>
          <div><a href="/job/scrum-master-project-manager/">Scrum Master/Project Manager</a>
          Industry: European Institution Remote Freelance Full Time September 24, 2026</div>
          <div><a href="/job/it-project-manager-26/">IT Project Manager</a>
          Athens, Greece Hybrid Full Time September 26, 2026</div>
        </section>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._jobs4it("https://jobs4it.gr/")
        self.assertEqual(len(rows),2)
        by_title={row["job_title"]:row for row in rows}
        self.assertTrue(by_title["Scrum Master/Project Manager"]["remote"])
        self.assertEqual(by_title["Scrum Master/Project Manager"]["date_posted"],"2026-09-24T00:00:00+00:00")
        self.assertIn("Grecia",by_title["IT Project Manager"]["countries"])
        self.assertTrue(by_title["IT Project Manager"]["source_url"].endswith("/job/it-project-manager-26/"))

    def test_eurobrussels_extracts_public_job_list(self):
        html='''<section>
          <h3><a href="/job_display/297045/Bid_Manager_M_F_Suez_Consulting_Brussels_Belgium">Bid Manager (M/F)</a></h3>
          <div>Suez Consulting</div><div>Brussels, Belgium</div>
          <p>Manage international tenders and project delivery.</p>
          <div>Posted 5 days ago</div>
        </section>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._eurobrussels("https://www.eurobrussels.com/job_search")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Bid Manager (M/F)")
        self.assertEqual(rows[0]["company"],"Suez Consulting")
        self.assertIn("Belgia",rows[0]["countries"])
        self.assertIn("/job_display/297045/",rows[0]["source_url"])

    def test_societe_generale_extracts_complete_public_job_links(self):
        html='''<section>
          <a href="/en/job-offers/project-manager-with-french-26000CM7-en">Project Manager with French</a>
          <div>Bucuresti, Romania Permanent contract Innovation / Project / Organization Hybrid</div>
          <a href="/en/job-offers/data-engineer-26000IP3-en">Data Engineer</a>
          <div>Bucuresti, Romania Permanent contract IT (Information Technology)</div>
        </section>'''
        fake_client=Mock()
        fake_client.get.return_value=("https://careers.societegenerale.com/en/Technical/all-job-offers",html)
        with patch.object(boards,"PublicClient",return_value=fake_client):
            rows=boards._socgen("https://careers.societegenerale.com/en/Technical/all-job-offers")
        self.assertEqual(len(rows),2)
        by_title={row["job_title"]:row for row in rows}
        self.assertIn("Romania",by_title["Project Manager with French"]["countries"])
        self.assertTrue(by_title["Project Manager with French"]["remote"])
        self.assertIn("26000CM7",by_title["Project Manager with French"]["source_url"])

    def test_softserve_paginates_public_romania_jobs(self):
        page1='''<div><a href="/en-us/vacancies/nvidia-program-manager-90001">NVIDIA Program Manager</a>
          Project Management Director Romania</div>'''
        page2='''<div><a href="/en-us/vacancies/cloud-delivery-manager-90002">Cloud Delivery Manager</a>
          Project Management Manager Romania Remote</div>'''
        fake_client=Mock()
        fake_client.get.side_effect=[
            ("https://career.softserveinc.com/en-us/vacancies/country-romania",page1),
            ("https://career.softserveinc.com/en-us/vacancies/country-romania/page-2",page2),
            ("https://career.softserveinc.com/en-us/vacancies/country-romania/page-3","<html></html>"),
        ]
        with patch.object(boards,"PublicClient",return_value=fake_client):
            rows=boards._softserve("https://career.softserveinc.com/en-us/vacancies/country-romania")
        self.assertEqual(len(rows),2)
        self.assertTrue(any(row["job_title"]=="NVIDIA Program Manager" for row in rows))
        self.assertTrue(any(row["remote"] for row in rows))

    def test_epam_uses_rendered_public_romania_page(self):
        html='''<section>
          <a href="/en/vacancy/ai-delivery-manager-blt123_en">AI Delivery Manager</a>
          <div>Remote in Romania Delivery Management.AI</div>
          <a href="/en/vacancy/data-delivery-manager-blt456_en">Data Delivery Manager</a>
          <div>Hybrid in Romania Data Delivery Management</div>
        </section>'''
        fake_client=Mock()
        fake_client.get.return_value=(
            "https://careers.epam.com/en/jobs/romania", "<html>no embedded data</html>"
        )
        with patch.object(boards,"PublicClient",return_value=fake_client), \
             patch.object(boards.browser,"render",return_value=(
                 "https://careers.epam.com/en/jobs/romania",html,{"browser_status":"rendered"}
             )):
            rows=boards._epam("https://careers.epam.com/en/jobs/romania")
        self.assertEqual(len(rows),2)
        self.assertIn("Romania",rows[0]["countries"])
        self.assertTrue(any(row["remote"] for row in rows))

    def test_epam_first_party_next_data_preserves_jobs_and_partial_diagnostics(self):
        payload = {"props": {"pageProps": {"jobs": {"total": 3, "jobs": [
            {"uid": "id-1", "unique_id": "epam-id1", "name": "Delivery Manager",
             "seo": {"url": "/en/vacancy/delivery-manager-id1"},
             "description": "<p>Lead global project delivery</p>",
             "country": [{"name": "Romania"}], "vacancy_type": "Hybrid"},
            {"uid": "id-2", "unique_id": "epam-id2", "name": "Wrong URL",
             "seo": {"url": "https://untrusted.example/jobs/1"},
             "description": "<p>Should be rejected</p>"},
            {"uid": "id-3", "unique_id": "epam-id3", "name": "Hidden",
             "seo": {"url": "/en/vacancy/hidden-id3"},
             "description": "<p>Hidden role</p>", "is_hidden": True},
        ]}}}}
        html = '<script id="__NEXT_DATA__" type="application/json">' + boards.json.dumps(payload) + '</script>'
        fake_client = Mock()
        fake_client.get.return_value = ("https://careers.epam.com/en/jobs/romania", html)
        with patch.object(boards, "PublicClient", return_value=fake_client):
            with patch.object(boards.browser, "render") as browser_render:
                result = boards.collect({"name": "EPAM"})
        browser_render.assert_not_called()
        self.assertEqual(len(result), 2)
        self.assertTrue(result[0].ok)
        self.assertEqual(len(result[0].records), 1)
        record = result[0].records[0]
        self.assertEqual(record["job_title"], "Delivery Manager")
        self.assertEqual(record["description"], "Lead global project delivery")
        self.assertEqual(record["source_url"],
                         "https://careers.epam.com/en/vacancy/delivery-manager-id1")
        self.assertIn("Romania", record["countries"])
        self.assertFalse(result[1].ok)
        self.assertEqual(result[1].error_code, "SCHEMA_ERROR")

    def test_epam_next_data_all_invalid_does_not_claim_empty_board(self):
        payload = {"props": {"pageProps": {"jobs": {"total": 1, "jobs": [
            {"name": "Invalid", "uid": "id-1",
             "seo": {"url": "https://example.net/out"},
             "description": "Description"},
        ]}}}}
        html = '<script id="__NEXT_DATA__">' + boards.json.dumps(payload) + '</script>'
        fake_client = Mock()
        fake_client.get.return_value = ("https://careers.epam.com/en/jobs/romania", html)
        with patch.object(boards, "PublicClient", return_value=fake_client):
            with self.assertRaisesRegex(ValueError, "no valid extractable jobs"):
                boards.collect({"name": "EPAM"})

    def test_orange_softgarden_feed_normalizes_jobs(self):
        payload={
            "@type":"DataFeed",
            "dataFeedElement":[{
                "@type":"JobPosting",
                "identifier":{"value":"orange-1"},
                "title":"IT Project Manager",
                "description":"Lead delivery",
                "datePosted":"2026-10-04",
                "employmentType":"FULL_TIME",
                "url":"https://cariere.orange.ro/job/it-project-manager",
                "hiringOrganization":{"name":"Orange Romania"},
                "jobLocation":{"address":{
                    "addressLocality":"Bucharest",
                    "addressCountry":"RO",
                }},
            }],
        }
        rows=boards._softgarden_feed(payload,"Orange Romania","https://cariere.orange.ro/jobs.feed.json")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"IT Project Manager")
        self.assertEqual(rows[0]["company"],"Orange Romania")
        self.assertIn("Romania",rows[0]["countries"])
        self.assertEqual(rows[0]["date_posted"],"2026-10-04")

    def test_mantu_rendered_board_extracts_jobs(self):
        html='''<div>
          <a href="/brands/amaris-consulting/jobs/45037">IT & Digital Project Manager</a>
          Barcelona Spain Permanent Job Remote
        </div>'''
        with patch.object(boards.browser,"render",return_value=(
            "https://careers.mantu.com/jobs",html,{"browser_status":"rendered"}
        )):
            rows=boards._rendered_career_board(
                "https://careers.mantu.com/jobs","Mantu",r"/brands/[^/?#]+/jobs/\d+"
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"IT & Digital Project Manager")
        self.assertIn("Spania",rows[0]["countries"])
        self.assertTrue(rows[0]["remote"])

    def test_serco_rendered_board_extracts_jobs(self):
        html='''<div>
          <a href="/eu/en/job/309763/Project-Manager">Project Manager</a>
          Brussels Belgium Corporate Operations and ICT Hybrid
        </div>'''
        with patch.object(boards.browser,"render",return_value=(
            "https://careers.serco.com/eu/en/search-results",html,{"browser_status":"rendered"}
        )):
            rows=boards._rendered_career_board(
                "https://careers.serco.com/eu/en/search-results","Serco Europe",
                r"/eu/en/job/\d+/[^/?#]+"
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Project Manager")
        self.assertIn("Belgia",rows[0]["countries"])
        self.assertTrue(rows[0]["remote"])

    def test_nextventures_public_search_fallback(self):
        html = b'<div>Ref : 76249</div><h4><a href="/jobs/project-manager/">Project Manager</a></h4>'
        listing = "https://next-ventures.com/jobs/"
        with patch.object(boards, "_fetch", side_effect=[(200, "text/html", b"<html></html>"), (200, "text/html", html)]) as fetch:
            rows = boards._nextventures(listing)
        self.assertEqual(fetch.call_count, 2)
        self.assertEqual(fetch.call_args.args[0], listing + "?cmd=submit")
        self.assertEqual(rows[0]["source_url"], listing + "project-manager/")

    def test_dq01_exact_detail_typographic_normalization(self):
        import json
        job = {"@context": "https://schema.org", "@type": "JobPosting",
               "title": "Project Manager – Remote", "description": "Manage delivery.",
               "hiringOrganization": {"name": "Employer"}}
        html = '<script type="application/ld+json">' + json.dumps(job) + '</script>'
        for source in ("No Fluff Jobs", "Next Ventures"):
            with self.subTest(source=source):
                detail = boards._single_detail_jobposting(html, "Project Manager - Remote", source)
                self.assertIsNotNone(detail)
                self.assertEqual(detail["company"], "Employer")
                self.assertIsNone(boards._single_detail_jobposting(html, "Delivery Manager", source))

    def test_nextventures_extracts_ref_listings(self):
        html='''<section>
          <div>Ref: #75221</div><h4>Technical Product Owner</h4>
          <div>Amsterdam, Netherlands</div><div>Cloud & Infrastructure</div><div>Contract</div>
          <div>Ref: #75220</div><h4>SailPoint Developer</h4>
          <div>Amsterdam, Netherlands</div><div>Cyber Security</div><div>Contract</div>
        </section>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._nextventures("https://next-ventures.com/jobs/")
        self.assertEqual(len(rows),2)
        self.assertEqual(rows[0]["job_title"],"Technical Product Owner")
        self.assertIn("Tarile de Jos",rows[0]["countries"])
        self.assertIn("Contract",rows[0]["employment_statuses"])
        self.assertTrue(rows[0]["source_url"].endswith("#ref-75221"))

    def test_nextventures_preserves_real_heading_links_and_rejects_untrusted(self):
        html = """<section>
          <div>Ref: #76249</div><a href="/jobs/technical-project-manager-europe-remote/"><h4>Technical Project Manager</h4></a>
          <div>Contract</div>
          <div>Ref: #76233</div><h4><a href="https://next-ventures.com/jobs/project-manager/">Project Manager</a></h4>
          <div>Permanent</div>
          <div>Ref: #12345</div><h4><a href="https://other.example/jobs/pm/">PM</a></h4>
          <div>Ref: #12346</div><h4><a href="/jobs/a/">A</a><a href="/jobs/b/">B</a></h4>
          <div>Ref: #12347</div><h4><a href="/jobs/category/">Category</a></h4>
        </section>"""
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._nextventures("https://next-ventures.com/jobs/")
        self.assertEqual(len(rows),5)
        self.assertEqual(rows[0]["source_url"],"https://next-ventures.com/jobs/technical-project-manager-europe-remote/")
        self.assertEqual(rows[1]["source_url"],"https://next-ventures.com/jobs/project-manager/")
        self.assertTrue(rows[2]["source_url"].endswith("#ref-12345"))
        self.assertTrue(rows[3]["source_url"].endswith("#ref-12346"))
        self.assertTrue(rows[4]["source_url"].endswith("#ref-12347"))

    def test_hays_romania_extracts_job_detail_links(self):
        html='''<section>
          <a href="/en/job-detail/noc-lead-bucharest_1200467">NOC Lead</a>
          We are looking for a Network Operations Center Lead. Bucharest Romania Permanent Posted 2 days ago
        </section>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._linked_job_board(
                "https://www.hays.ro/en/job-search","Hays Romania",r"/en/job-detail/[^?#]+"
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"NOC Lead")
        self.assertIn("Romania",rows[0]["countries"])
        self.assertTrue(rows[0]["source_url"].endswith("_1200467"))

    def test_squareone_fetches_public_job_details(self):
        listing='''<div><a href="/job/linux-programme-manager-133184-1790948751">Read More</a></div>'''
        detail='''<html><h1>Linux Programme Manager</h1>
          <div>Sheffield United Kingdom Posted 2 days ago Work Type Contract Remote Work - No</div>
        </html>'''
        with patch.object(boards,"_fetch",side_effect=[
            (200,"text/html",listing.encode()),
            (200,"text/html",detail.encode()),
        ]):
            rows=boards._squareone("https://www.squareoneresources.com/jobs")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Linux Programme Manager")
        self.assertIn("Contract",rows[0]["employment_statuses"])
        self.assertIn("Regatul Unit",rows[0]["countries"])
        self.assertFalse(rows[0]["remote"])

    def test_proactive_rendered_jobs_extracts_public_job_links(self):
        html='''<div>
          <a href="/job/it-projects-analyst-11879ac/">IT Projects Analyst – 11879AC</a>
          Epsom, UK Permanent Posted 13 hours ago Hybrid
        </div>'''
        with patch.object(boards.browser,"render",return_value=(
            "https://www.proactive.it/job-vacancies/",html,{"browser_status":"rendered"}
        )):
            rows=boards._rendered_career_board(
                "https://www.proactive.it/job-vacancies/","Proactive.IT",r"/job/[^/?#]+/?$"
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"IT Projects Analyst – 11879AC")
        self.assertTrue(rows[0]["remote"])

    def test_powertofly_extracts_public_job_links(self):
        html='''<section>
          <a href="/jobs/detail/2530129">Project Manager App Services</a>
          SoftwareOne Madrid Spain Hybrid Posted 12 hours ago
        </section>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._linked_job_board(
                "https://powertofly.com/jobs/?only_html=True",
                "PowerToFly",r"/jobs/detail/\d+"
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Project Manager App Services")
        self.assertIn("Spania",rows[0]["countries"])
        self.assertTrue(rows[0]["remote"])
        self.assertTrue(rows[0]["source_url"].endswith("/jobs/detail/2530129"))

    def test_wellfound_extracts_public_job_links(self):
        html='''<section>
          <a href="/jobs/4804897-remote-project-development-manager">REMOTE PROJECT DEVELOPMENT MANAGER</a>
          Florida Tents & Events Remote only Canada United States Full Time Posted today
        </section>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._linked_job_board(
                "https://wellfound.com/jobs","Wellfound",r"/jobs/\d+-[^?#]+"
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"REMOTE PROJECT DEVELOPMENT MANAGER")
        self.assertTrue(rows[0]["remote"])
        self.assertTrue(rows[0]["source_url"].endswith("4804897-remote-project-development-manager"))

    def test_skipthedrive_extracts_project_manager_jobs(self):
        html='''<section>
          <a href="/job/cardinal-agile-project-manager-1444485/">Agile Project Manager</a>
          Cardinal 6 days ago Part time Remote
        </section>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._linked_job_board(
                "https://www.skipthedrive.com/job-category/remote-project-manager-jobs/",
                "SkipTheDrive",r"/job/[^?#]+-\d+/"
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Agile Project Manager")
        self.assertTrue(rows[0]["remote"])

    def test_prohuman_skips_closed_jobs_and_keeps_open_jobs(self):
        listing='''<div>
          <a href="/candidati/jobs/closedRole">Closed</a>
          <a href="/candidati/jobs/ItNetworksupport">Open</a>
        </div>'''
        closed='''<html><h1>Project Manager</h1><div>Rolul este inchis Bucuresti Full time</div></html>'''
        opened='''<html><h1>IT Network Support Specialist</h1>
          <div>Prohuman APT IT Full time Cluj-Napoca Romania Posted 2 weeks ago</div></html>'''
        client=Mock()
        client.get.side_effect=[
            ("https://www.prohuman.ro/candidati/jobs/closedRole",closed),
            ("https://www.prohuman.ro/candidati/jobs/ItNetworksupport",opened),
        ]
        with patch.object(boards.browser,"render",return_value=(
            "https://www.prohuman.ro/locuri-de-munca",listing,{"browser_status":"rendered"}
        )), patch.object(boards,"PublicClient",return_value=client):
            rows=boards._prohuman("https://www.prohuman.ro/locuri-de-munca")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"IT Network Support Specialist")
        self.assertIn("Romania",rows[0]["countries"])
        self.assertTrue(rows[0]["source_url"].endswith("/ItNetworksupport"))

    def test_source_group_international_extracts_jobs(self):
        html='''<section>
          <a href="/jobs/change-transformation-expert-zurich-31844995/">Change & Transformation Expert</a>
          Zürich Switzerland Contract Apply by 31 Oct 2026
        </section>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._linked_job_board(
                "https://www.sourcegroupinternational.com/candidate/",
                "Source Group International",r"/jobs/[^?#]+/"
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Change & Transformation Expert")
        self.assertIn("Elvetia",rows[0]["countries"])
        self.assertTrue(rows[0]["source_url"].endswith("31844995/"))

    def test_github_careers_rendered_jobs(self):
        html='''<section>
          <a href="/careers-home/jobs/5773">Staff Software Engineer, Git Systems</a>
          United Kingdom Engineering Experienced Professional Full Time Remote
        </section>'''
        with patch.object(boards.browser,"render",return_value=(
            "https://www.github.careers/careers-home/jobs",html,{"browser_status":"rendered"}
        )):
            rows=boards._rendered_career_board(
                "https://www.github.careers/careers-home/jobs",
                "GitHub",r"/careers-home/jobs/\d+"
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Staff Software Engineer, Git Systems")
        self.assertIn("Regatul Unit",rows[0]["countries"])

    def test_brains_consulting_skips_filled_jobs(self):
        listing='''<article><h2><a href="/active-job/">Active Job</a></h2></article>
                   <article><h2><a href="/filled-job/">Filled Job</a></h2></article>'''
        active='''<html><h1>Medici Stomatologi - NETHERLANDS</h1><div>BRAINS CONSULTING is recruiting. Netherlands post disponibil</div></html>'''
        filled='''<html><h1>Sofer camion</h1><div>TOATE LOCURILE DE MUNCA VACANTE AU FOST OCUPATE</div></html>'''
        with patch.object(boards,"_fetch",side_effect=[
            (200,"text/html",listing.encode()),
            (200,"text/html",active.encode()),
            (200,"text/html",filled.encode()),
        ]):
            rows=boards._brains("https://www.brainsconsulting.ro/category/locuri-de-munca/")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Medici Stomatologi - NETHERLANDS")
        self.assertIn("Tarile de Jos",rows[0]["countries"])

    def test_montreal_associates_uses_stable_internal_reference(self):
        listing='''<section>
          <a href="/it/candidates/job/sap-btp-consultant-1564/">SAP BTP Consultant</a>
        </section>'''
        detail='''<html><h1>SAP BTP Consultant</h1>
          <div>006P2000015v7hJIAQ_1789463704 Posted: 15/09/2026</div>
          <div>Bologna Italy Permanent Hybrid</div>
        </html>'''
        client=Mock()
        client.get.return_value=(
            "https://www.montrealassociates.com/it/candidates/job/sap-btp-consultant-1564/",
            detail,
        )
        with patch.object(boards.browser,"render",return_value=(
            "https://www.montrealassociates.com/uk/candidates/job-search/",
            listing,{"browser_status":"rendered"}
        )), patch.object(boards,"PublicClient",return_value=client):
            rows=boards._montreal_associates(
                "https://www.montrealassociates.com/uk/candidates/job-search/"
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["id"],"montreal-associates:006P2000015v7hJIAQ_1789463704")
        self.assertEqual(rows[0]["job_title"],"SAP BTP Consultant")
        self.assertEqual(rows[0]["date_posted"],"2026-09-15T00:00:00+00:00")
        self.assertIn("Italia",rows[0]["countries"])
        self.assertTrue(rows[0]["remote"])

    def test_ejobs_bounded_pagination_extracts_public_jobs(self):
        page1='''<section>
          <div>5 Oct. 2026</div>
          <h2><a href="/user/locuri-de-munca/it-project-manager/99247317">IT Project Manager</a></h2>
          <h3>Example SA</h3><div>Bucuresti</div><div>Hibrid</div>
        </section>'''
        page2='''<section>
          <div>4 Oct. 2026</div>
          <h2><a href="/user/locuri-de-munca/project-management-officer/99247318">Project Management Officer</a></h2>
          <h3>Another SA</h3><div>Bucuresti</div>
        </section>'''
        with patch.object(boards,"_fetch",side_effect=[
            (200,"text/html",page1.encode()),
            (200,"text/html",page2.encode()),
        ]) as fetch:
            rows=boards._ejobs(
                "https://www.ejobs.ro/locuri-de-munca/bucuresti/it-project-manager",
                max_pages=2,
            )
        self.assertEqual(len(rows),2)
        by_title={row["job_title"]:row for row in rows}
        self.assertEqual(by_title["IT Project Manager"]["company"],"Example SA")
        self.assertEqual(by_title["IT Project Manager"]["date_posted"],"2026-10-05T00:00:00+00:00")
        self.assertIn("Romania",by_title["IT Project Manager"]["countries"])
        self.assertTrue(by_title["IT Project Manager"]["remote"])
        self.assertEqual(fetch.call_count,2)
        self.assertIn("/pagina2",fetch.call_args.args[0])

    def test_trasys_filters_keyes_group_jobs(self):
        html='''<section>
          <a href="/o/application-cloud-architect-eu-institution">Application Cloud Architect</a>
          Hybrid Brussels Belgium Trasys International
          <a href="/o/project-manager-mes">Project Manager MES</a>
          Hybrid Herstal Belgium Local managed staffing
        </section>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._trasys_keyes("https://keyescareers.eu/find-my-job")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Application Cloud Architect")
        self.assertEqual(rows[0]["company"],"Trasys International")
        self.assertIn("Belgia",rows[0]["countries"])
        self.assertTrue(rows[0]["source_url"].endswith("/o/application-cloud-architect-eu-institution"))

    def test_dailyremote_preserves_company_and_numeric_identity(self):
        page1='''<section>
          <a href="/remote-job/it-project-manager-eu-5582352">IT Project Manager - EU</a>
          Meta Resources Group Full Time 2 Days Ago Romania, Oman Project Management
        </section>'''
        page2='''<section>
          <a href="/remote-job/technical-project-manager-5684376">Technical Project Manager</a>
          Cloud Computing Consultants Contract 5 Days Ago United States
        </section>'''
        with patch.object(boards,"_fetch",side_effect=[
            (200,"text/html",page1.encode()),
            (200,"text/html",page2.encode()),
        ]) as fetch:
            rows=boards._dailyremote(
                "https://dailyremote.com/remote-project-management-jobs",
                max_pages=2,
            )
        self.assertEqual(len(rows),2)
        by_title={row["job_title"]:row for row in rows}
        self.assertEqual(by_title["IT Project Manager - EU"]["company"],"Meta Resources Group")
        self.assertEqual(by_title["IT Project Manager - EU"]["id"],"dailyremote:5582352")
        self.assertTrue(by_title["IT Project Manager - EU"]["remote"])
        self.assertIn("Romania",by_title["IT Project Manager - EU"]["countries"])
        self.assertEqual(fetch.call_count,2)
        self.assertIn("page=2",fetch.call_args.args[0])

    def test_jobspresso_uses_public_rss_route(self):
        spec=boards.PUBLIC_BOARD_SOURCES["Jobspresso"]
        self.assertEqual(spec["kind"],"rss")
        self.assertEqual(spec["url"],"https://jobspresso.co/?feed=job_feed")
        payload=b"""<?xml version='1.0'?><rss><channel><item>
          <title>Technical Project Manager</title>
          <link>https://jobspresso.co/job/technical-project-manager-current/</link>
          <description>Remote delivery role</description>
          <author>Example Co</author>
          <pubDate>Sun, 04 Oct 2026 10:00:00 +0000</pubDate>
        </item></channel></rss>"""
        rows=boards._rss(payload,"Jobspresso",spec["url"])
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Technical Project Manager")
        self.assertEqual(rows[0]["company"],"Example Co")
        self.assertTrue(rows[0]["remote"])

    def test_awork_filters_to_target_roles_and_uses_stable_id(self):
        page1='''<section>
          <a href="/it-project-manager/id-8401">IT Project Manager</a>
          Construcții / Instalații fulltime Botosani, România Agile Project Management
          postat de VESTRA INDUSTRY SRL în 3 Mar 2026
          <a href="/electrician/id-8402">Electrician</a>
          Bucuresti, România postat de Example SRL în 4 Oct 2026
        </section>'''
        page2='''<section>
          <a href="/project-manager-eu-funds/id-8403">Project Manager | EU Funds</a>
          Iasi, România fulltime postat de LIFE IS HARD S.A. în 24 Mar 2026
        </section>'''
        with patch.object(boards,"_fetch",side_effect=[
            (200,"text/html",page1.encode()),
            (200,"text/html",page2.encode()),
        ]):
            rows=boards._awork("https://www.awork.ro/",max_pages=2)
        self.assertEqual(len(rows),2)
        by_title={row["job_title"]:row for row in rows}
        self.assertEqual(by_title["IT Project Manager"]["id"],"awork-ro:8401")
        self.assertEqual(by_title["IT Project Manager"]["company"],"VESTRA INDUSTRY SRL")
        self.assertEqual(by_title["IT Project Manager"]["date_posted"],"2026-03-03T00:00:00+00:00")
        self.assertIn("Romania",by_title["IT Project Manager"]["countries"])
        self.assertNotIn("Electrician",by_title)

    def test_freelancer_query_is_derived_from_scope(self):
        from urllib.parse import parse_qs, urlsplit
        url = boards.PUBLIC_BOARD_SOURCES["Freelancer.com"]["url"]
        config = {"_jscc_targeted_collection": True}
        with patch.object(boards.engine, "configured_titles", return_value=["Business Analysis", "Product Owner"]):
            scoped = boards.scoped_freelancer_url(url, config)
        self.assertEqual(parse_qs(urlsplit(scoped).query)["or_search_query"], ["Business Analysis Product Owner"])
        self.assertEqual(parse_qs(urlsplit(scoped).query)["limit"], ["100"])
        self.assertEqual(boards.scoped_freelancer_url(url, {}), url)

    def test_freelancer_api_normalizes_active_projects(self):
        payload={"result":{"projects":[{
            "id":123456,
            "title":"Technical Project Manager",
            "description":"Lead a software delivery programme.",
            "submitdate":1791115200,
            "seo_url":"project-management/technical-project-manager-123456",
            "type":"fixed",
            "budget":{"minimum":500,"maximum":1200},
            "currency":{"code":"EUR"},
            "jobs":[{"name":"Project Management"},{"name":"Agile Development"}],
        }]}}
        rows=boards._freelancer_api(payload)
        self.assertEqual(len(rows),1)
        row=rows[0]
        self.assertEqual(row["id"],"freelancer-com:123456")
        self.assertEqual(row["job_title"],"Technical Project Manager")
        self.assertEqual(row["company"],"Freelancer.com")
        self.assertTrue(row["remote"])
        self.assertIn("Freelance",row["employment_statuses"])
        self.assertIn("Budget 500-1200 EUR",row["description"])
        self.assertIn("Project Management",row["description"])
        self.assertTrue(row["source_url"].startswith("https://www.freelancer.com/projects/"))

    def test_enterprise_public_linked_routes(self):
        cases = [
            (
                "Worldpay / Global Payments",
                "https://jobs.globalpayments.com/jobs",
                r"/en/jobs/r\d+/[^?#]+/?",
                '<a href="/en/jobs/r0070713/customer-service-representative-1/">Customer Service Representative</a> Bucharest Romania',
            ),
            (
                "Luxoft",
                "https://career.luxoft.com/jobs?country[]=Romania&perPage=60",
                r"/jobs/[^/?#]+-\d+",
                '<a href="/jobs/senior-scrum-master-27444">Senior Scrum Master</a> Bucharest Romania',
            ),
            (
                "Stripe",
                "https://stripe.com/careers/search",
                r"/careers/apply/[^/?#]+/\d+",
                '<a href="/careers/apply/ai-solutions-program-manager-finance/7869917">AI Solutions Program Manager, Finance</a> Remote in Romania',
            ),
        ]
        for provider, url, pattern, html in cases:
            with patch.object(boards, "_fetch", return_value=(200, "text/html", html.encode())):
                rows = boards._linked_job_board(url, provider, pattern)
            self.assertEqual(len(rows), 1, provider)
            self.assertEqual(rows[0]["company"], provider)
            self.assertTrue(rows[0]["source_url"].startswith("https://"), provider)

    def test_cegeka_and_computacenter_public_routes(self):
        cases = [
            (
                "Cegeka",
                "https://www.cegeka.com/en/ro/jobs/all-jobs",
                r"/en/ro/jobs/all-jobs/[^/?#]+-\d+",
                '<a href="/en/ro/jobs/all-jobs/senior-sql-dba-2-years-fixed-term-contract-8353">Senior SQL DBA</a> Bucharest Romania',
            ),
            (
                "Computacenter",
                "https://careers.computacenter.com/ro/search",
                r"/ro/(?:offer/[^/?#]+/[0-9a-f-]+|offer-redirect/\?offerApiId=[^&#]+)",
                '<a href="/ro/offer-redirect/?offerApiId=NDRjY2NkNWQtZDdiMy00ZGQ1LThhOTktMTc4OTFlYjIyYTc1&showApplicationForm=false">Senior ServiceNow Developer with German</a> Romania',
            ),
        ]
        for provider, url, pattern, html in cases:
            with patch.object(boards, "_fetch", return_value=(200, "text/html", html.encode())):
                rows = boards._linked_job_board(url, provider, pattern)
            self.assertEqual(len(rows), 1, provider)
            self.assertEqual(rows[0]["company"], provider)

    def test_recruitment_public_linked_routes(self):
        cases = [
            (
                "RED Global",
                "https://redglobal.com/jobs",
                r"/jobs/job/[^/?#]+/[A-Za-z0-9]+",
                '<a href="/jobs/job/successfactors-project-manager/BngBdEpS">SuccessFactors Project Manager</a> Belgium Contract',
            ),
            (
                "Salt",
                "https://welovesalt.com/jobs",
                r"/jobs/[^/?#]+-\d+",
                '<a href="/jobs/project-manager-712978">Project Manager</a> London Hybrid Contract',
            ),
            (
                "Lawrence Harvey",
                "https://www.lawrenceharvey.com/jobs",
                r"/jobs/\d+[A-Za-z0-9-]+",
                '<a href="/jobs/327605projectmanager">Project Manager</a> Amsterdam Netherlands Contract',
            ),
        ]
        for provider, url, pattern, html in cases:
            with patch.object(boards, "_fetch", return_value=(200, "text/html", html.encode())):
                rows = boards._linked_job_board(url, provider, pattern)
            self.assertEqual(len(rows), 1, provider)
            self.assertEqual(rows[0]["company"], provider)
            self.assertTrue(rows[0]["source_url"].startswith("https://"), provider)

    def test_w_talent_public_route(self):
        html='''<a href="/job/construction-project-manager-client-side/">
          Construction Project Manager (Client-Side)
        </a> England Permanent Remote Regional Role'''
        with patch.object(boards, "_fetch", return_value=(200, "text/html", html.encode())):
            rows = boards._linked_job_board(
                "https://www.wtalent.com/uk/job-search/",
                "W Talent",
                r"/job/[^/?#]+/?$",
            )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["company"], "W Talent")
        self.assertEqual(rows[0]["job_title"], "Construction Project Manager (Client-Side)")

    def test_thaleria_public_route(self):
        html='''<a href="/careers/positions/senior-project-management-specialist-3523">
          Senior Project Management Specialist
        </a> Strasbourg France Near-site PRINCE2 Agile'''
        with patch.object(boards, "_fetch", return_value=(200, "text/html", html.encode())):
            rows = boards._linked_job_board(
                "https://www.thaleria.com/careers/open-positions",
                "Thaleria",
                r"/careers/positions/[^/?#]+-\d+",
            )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["company"], "Thaleria")
        self.assertIn("Franta", rows[0]["countries"])

    def test_fujitsu_belgium_rendered_sap_route(self):
        html='''<div>
          <a href="/job/Senior-Project-Manager/12345-en_US">Senior Project Manager</a>
          Brussels Belgium Hybrid
        </div>'''
        with patch.object(boards, "_fetch", return_value=(200, "text/html", html.encode())):
            rows=boards._linked_job_board(
                "https://www.jobs.global.fujitsu.com/search/?q=&locationsearch=Belgium&searchResultView=LIST",
                "Fujitsu Belgium",
                r"/job/[^/?#]+/\d+-[A-Za-z_]+/?",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["company"],"Fujitsu Belgium")
        self.assertEqual(rows[0]["job_title"],"Senior Project Manager")
        self.assertIn("Belgia",rows[0]["countries"])

    def test_no_fluff_jobs_and_flexa_public_routes(self):
        cases = [
            (
                "No Fluff Jobs",
                "https://nofluffjobs.com/remote/project-manager",
                r"/job/[^/?#]+",
                '<a href="/job/project-manager-link-group-remote-11">Project Manager</a> Remote Link Group',
            ),
            (
                "Flexa",
                "https://flexa.careers/jobs",
                r"/jobs/[^/?#]+-[0-9a-f]{16,}",
                '<a href="/jobs/vodafone-project-manager-6a21fc13c705238de69852ac">Project Manager</a> Bucuresti Romania',
            ),
        ]
        for provider, url, pattern, html in cases:
            with patch.object(boards, "_fetch", return_value=(200, "text/html", html.encode())):
                rows = boards._linked_job_board(url, provider, pattern)
            self.assertEqual(len(rows), 1, provider)
            self.assertEqual(rows[0]["company"], provider)

    def test_freelancermap_and_dynamite_routes(self):
        with patch.object(
            boards, "_fetch",
            return_value=(200, "text/html", b'<a href="/project/project-manager-m-w-d-anue-bonn-remote">Project Manager</a> Bonn Germany Remote Freelance')
        ):
            rows=boards._linked_job_board(
                "https://www.freelancermap.com/projects",
                "Freelancermap",
                r"/project/[^/?#]+",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["company"],"Freelancermap")
        self.assertTrue(rows[0]["remote"])

        html='<a href="/company/weka/remote-job/technical-project-manager">Technical Project Manager</a> Europe Remote'
        with patch.object(boards.browser,"render",return_value=(
            "https://dynamitejobs.com/remote-jobs/management-operations/project-manager",
            html,
            {"browser_status":"rendered"},
        )):
            rows=boards._rendered_career_board(
                "https://dynamitejobs.com/remote-jobs/management-operations/project-manager",
                "Dynamite Jobs",
                r"/company/[^/?#]+/remote-job/[^/?#]+",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Technical Project Manager")
        self.assertTrue(rows[0]["remote"])

    def test_keyes_nrb_public_route(self):
        html='''<a href="/o/data-engineer-employee-or-freelance">
          Data Engineer (employee or freelance)
        </a> Herstal Liege Belgium Hybrid'''
        with patch.object(boards, "_fetch", return_value=(200, "text/html", html.encode())):
            rows = boards._linked_job_board(
                "https://keyescareers.eu/find-my-job",
                "KEYES / NRB",
                r"/o/[^/?#]+",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["company"],"KEYES / NRB")
        self.assertIn("Belgia",rows[0]["countries"])

    def test_justjoinit_and_crossover_routes(self):
        html='<a href="/job-offer/intent-senior-project-manager-iot-projects--warszawa-pm-1206bee1">Senior Project Manager (IoT projects)</a> Warszawa Remote B2B'
        with patch.object(boards, "_fetch", return_value=(200, "text/html", html.encode())):
            rows=boards._linked_job_board(
                "https://justjoin.it/job-offers/all-locations/pm?from=0",
                "Just Join IT",
                r"/job-offer/[^/?#]+",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Senior Project Manager (IoT projects)")
        self.assertTrue(rows[0]["remote"])

        rendered='<a href="/jobs/5669/2-hour-learning/vp-of-program-management-office">VP of Program Management Office</a> Remote full-time'
        with patch.object(boards.browser,"render",return_value=(
            "https://www.crossover.com/jobs",
            rendered,
            {"browser_status":"rendered"},
        )):
            rows=boards._rendered_career_board(
                "https://www.crossover.com/jobs",
                "Crossover",
                r"/jobs/\d+/[^/?#]+/[^/?#]+",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"VP of Program Management Office")
        self.assertTrue(rows[0]["remote"])

    def test_heading_list_sources_extract_records(self):
        justremote_html='''<h2>Mozilla Senior Staff Product Manager, Browser Control Platform</h2>
        <div>permanent 21 Sep Remote</div>
        <h2>Lemon.io Senior Project Manager</h2>
        <div>contract 17 Sep Remote Romania</div>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",justremote_html.encode())):
            rows=boards._heading_list_board(
                "https://justremote.co/remote-project-manager-jobs",
                "JustRemote",
                default_remote=True,
            )
        self.assertEqual(len(rows),2)
        self.assertTrue(all(row["remote"] for row in rows))
        self.assertEqual(rows[0]["company"],"JustRemote")

        techjobs_html='''<h2>Senior IT Project Manager</h2>
        <div>Prince2 Agile Project Manager Smals Remote friendly (hybrid) Multiple locations</div>
        <h2>PMO Manager</h2>
        <div>Prince2 Agile BPMN Project Manager Smals Brussels Belgium</div>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",techjobs_html.encode())):
            rows=boards._heading_list_board(
                "https://techjobs.be/en/ict-jobs",
                "Techjobs.be",
                default_country="Belgia",
            )
        self.assertEqual(len(rows),2)
        self.assertTrue(any(row["job_title"]=="PMO Manager" for row in rows))
        self.assertTrue(all("Belgia" in row["countries"] for row in rows))

    def test_hipo_project_manager_list(self):
        html = """<h2>1042 Joburi project manager</h2><div>1</div>
        <h2><a href="/locuri-de-munca/locuri_de_munca/263823/Example/Project-Manager">Project Manager</a></h2>
        <div>Siemens Energy</div><div>03-10-2026</div><div>BUCURESTI</div>
        <h2><a href="/locuri-de-munca/locuri_de_munca/263824/Example/Project-Manager-French">Project Manager with French</a></h2>
        <div>Other employer</div><div>Hybrid</div>"""
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._hipo("https://www.hipo.ro/locuri-de-munca/cautajob/Toate-Domeniile/Toate-Orasele/project-manager")
        self.assertEqual(len(rows),2)
        self.assertEqual(rows[0]["id"],"hipo:263823")
        self.assertEqual(rows[0]["company"],"Nespecificata")
        self.assertIsNone(rows[0]["date_posted"])
        self.assertEqual(rows[0]["countries"],[])
        self.assertFalse(rows[1]["remote"])
        self.assertIn("/263823/",rows[0]["source_url"])

    def test_hipo_rejects_heading_only_inventory(self):
        with patch.object(boards,"_fetch",return_value=(200,"text/html",b"<h2>1042 Joburi project manager</h2><div>1</div>")):
            with self.assertRaisesRegex(ValueError,"individual job links"):
                boards._hipo("https://www.hipo.ro/locuri-de-munca/cautajob/Toate-Domeniile/Toate-Orasele/project-manager")

    def test_detail_jobposting_preserves_structured_geo_mode_contract_dates_and_salary(self):
        import json
        job = {"@type": ["Thing", "https://schema.org/JobPosting"], "title": "Project Manager",
               "description": "<p>Coordinate delivery.</p>", "hiringOrganization": {"name": "Example Employer"},
               "jobLocation": {"address": {"addressLocality": "Warsaw", "addressCountry": "PL"}},
               "applicantLocationRequirements": [{"@type": "Country", "name": "Romania"}],
               "jobLocationType": "TELECOMMUTE", "employmentType": ["B2B", "FULL_TIME"],
               "datePosted": "2026-11-09", "dateModified": "2026-11-15",
               "baseSalary": {"currency": "PLN", "value": {"minValue": 8500, "maxValue": 10500, "unitText": "MONTH"}}}
        html = '<script type="application/ld+json">' + json.dumps({"@graph": [{"@type":"ItemList", "itemListElement":[job]}]}) + '</script>'
        record = boards._single_detail_jobposting(html, "Project Manager")
        self.assertEqual(record["company"], "Example Employer")
        self.assertEqual(record["countries"], ["Romania"])
        self.assertIn("Warsaw", record["location"])
        self.assertEqual(record["work_arrangement"], "remote")
        self.assertIn("B2B", record["employment_statuses"])
        self.assertEqual(record["date_posted"], "2026-11-09")
        self.assertEqual(record["date_updated"], "2026-11-15")
        self.assertEqual(record["salary"]["minimum"], 8500)
        self.assertIsNone(boards._single_detail_jobposting(html, "Different role"))
        duplicate = html + html
        self.assertIsNone(boards._single_detail_jobposting(duplicate, "Project Manager"))

    def test_hipo_labelled_detail_never_calls_update_publication(self):
        html = '''<h1>Strategic ERP Project Manager</h1><table>
          <tr><td>Angajator:</td><td>Working4U</td></tr>
          <tr><td>Tip job:</td><td>full-time</td></tr>
          <tr><td>Orase:</td><td>BUCURESTI</td></tr>
          <tr><td>Actualizat la:</td><td>16-11-2026</td></tr>
          <tr><td>Remote work:</td><td>On-site</td></tr></table>
          <h2>Cerinte</h2><p>Experience in delivery.</p>
          <h2>Responsabilitati</h2><p>Coordinate teams.</p>
          <h2>Other jobs</h2><p>Do not include.</p>'''
        detail = boards._labelled_detail(html,"Strategic ERP Project Manager","Hipo")
        self.assertEqual(detail["company"],"Working4U")
        self.assertEqual(detail["countries"],["Romania"])
        self.assertEqual(detail["work_arrangement"],"onsite")
        self.assertEqual(detail["employment_statuses"],["full-time"])
        self.assertIsNone(detail["date_posted"])
        self.assertEqual(detail["date_updated"],"2026-11-16")
        self.assertNotIn("Do not include",detail["description"])
        self.assertIsNone(boards._labelled_detail(html,"Wrong title","Hipo"))

    def test_hipo_structured_summary_is_enriched_with_exact_detail_fields(self):
        import json
        job = {"@type":"JobPosting","title":"Project Manager","description":"Brief summary",
               "educationRequirements":"<p>Lead delivery across teams. Own risks and dependencies.</p>",
               "hiringOrganization":{"name":"Siemens Energy"},
               "jobLocation":{"address":{"addressLocality":"BUCURESTI ,","addressRegion":"RO"}},
               "employmentType":"FULL_TIME","datePosted":"2026-11-16"}
        html = '<script type="application/ld+json">' + json.dumps(job) + '</script>'
        html += '<h1>Project Manager</h1><p>Remote work: On-site</p><p>Actualizat la: 16-11-2026</p>'
        listing="https://www.hipo.ro/locuri-de-munca/cautajob/project-manager"
        url="https://www.hipo.ro/locuri-de-munca/locuri_de_munca/268902/project-manager"
        row=boards._record("Hipo","268902","Project Manager","Nespecificata","",url)
        with patch.object(boards.PublicClient,"get",return_value=(url,html)):
            rows,unresolved=boards.protect_context_records([row],"Hipo","hipo",listing)
        self.assertEqual(unresolved,0)
        detail=rows[0]
        self.assertEqual(detail["work_mode"],"onsite")
        self.assertEqual(detail["countries"],[boards.engine.COUNTRY_NAMES["RO"]])
        self.assertIn("Own risks and dependencies",detail["description"])
        self.assertIsNone(detail["date_posted"])
        self.assertEqual(detail["date_updated"],"2026-11-16")
        self.assertEqual(detail["_jscc_field_provenance"]["work_mode"],"JOB_DETAIL_HTML")


    def test_wellfound_verified_applicant_latam_is_not_office_brazil(self):
        import json
        import shared_corpus_repository as corpus
        job = {"@type": "JobPosting", "title": "Project Manager", "description": "Coordinate delivery.",
               "hiringOrganization": {"name": "Fuse"},
               "jobLocationType": "TELECOMMUTE",
               "jobLocation": {"address": {"addressLocality": "Rio de Janeiro", "addressCountry": "BR"}}}
        prefix = '<script type="application/ld+json">' + json.dumps(job) + '</script>'
        url = "https://wellfound.com/jobs/5153949-finance-accounting-associate-clone"
        listing = "https://wellfound.com/role/project-manager"
        for label in ("<div>Hires remotely in Latin America</div>",
                      "<div>Hires remotely in</div><div>Latin America</div>"):
            with self.subTest(label=label):
                html = prefix + "<h1>Project Manager at Fuse</h1><div>Remote only</div>" + label
                row = boards._record("Wellfound", "5153949", "Project Manager", "Nespecificata", "", url)
                with patch.object(boards.PublicClient, "get", return_value=(url, html)):
                    records, unresolved = boards.protect_context_records([row], "Wellfound", "linked_jobs", listing)
                self.assertEqual(unresolved, 0)
                detail = records[0]
                self.assertEqual(detail["remote_scope"], "LATAM")
                self.assertEqual(detail["office_country_codes"], ["BR"])
                self.assertEqual(detail["country_codes"], [])
                detail["_jscc_source_id"] = "src-wellfound"
                posting = corpus.prepare_posting(detail)
                self.assertEqual(posting.remote_scope, "LATAM")
                self.assertEqual(posting.country_codes, ())
        for html in (prefix + "<h1>Other role</h1><div>Hires remotely in Latin America</div>",
                     prefix + "<h1>Project Manager at Fuse</h1><h2>About us</h2><p>Hires remotely in Latin America</p>"):
            detail = boards._single_detail_jobposting(html, "Project Manager", "Wellfound")
            boards._wellfound_applicant_geography(html, "Project Manager", detail)
            self.assertNotIn("remote_scope", detail)
        detail = boards._single_detail_jobposting(prefix, "Project Manager", "Wellfound")
        boards._wellfound_applicant_geography(prefix + "<h1>Project Manager</h1><div>Hires remotely in Latin America</div><div>Hires remotely in Europe</div>", "Project Manager", detail)
        self.assertEqual(detail["remote_scope"], "unknown")
        self.assertEqual(detail["country_codes"], [])


    def test_hipo_explicit_hybrid_overrides_telecommute_regression(self):
        # Reconstructed minimal fixtures from #87 comment 7691608587 (H1/H2).
        import json
        listing = "https://www.hipo.ro/locuri-de-munca/cautajob/project-manager"
        for identity, title, locality in (
            ("274577", "Internal Project Manager with Polish", "Cluj Napoca"),
            ("274180", "Project Manager Data Risk and Finance", "BUCURESTI"),
        ):
            with self.subTest(identity=identity):
                job = {"@type": "JobPosting", "title": title, "description": "Coordinate delivery.",
                       "jobLocationType": "TELECOMMUTE",
                       "jobLocation": {"address": {"addressLocality": locality, "addressCountry": "RO"}},
                       "applicantLocationRequirements": {"@type": "Country", "name": "Romania"}}
                html = '<script type="application/ld+json">' + json.dumps(job) + '</script>'
                html += '<h1>' + title + '</h1><p>Remote work: Hybrid</p>'
                url = "https://www.hipo.ro/locuri-de-munca/locuri_de_munca/" + identity + "/example"
                row = boards._record("Hipo", identity, title, "Nespecificata", "", url)
                with patch.object(boards.PublicClient, "get", return_value=(url, html)):
                    rows, unresolved = boards.protect_context_records([row], "Hipo", "hipo", listing)
                self.assertEqual(unresolved, 0)
                detail = rows[0]
                self.assertEqual(detail["work_mode"], "hybrid")
                self.assertEqual(detail["work_arrangement"], "hybrid")
                self.assertFalse(detail["remote"])
                self.assertTrue(detail["hybrid"])
                self.assertEqual(detail["countries"], [boards.engine.COUNTRY_NAMES["RO"]])
                self.assertNotIn("remote_locations", detail)
                self.assertEqual(detail["_jscc_field_provenance"]["work_mode"], "JOB_DETAIL_HTML")
                self.assertEqual(detail["work_mode_evidence"], {"jsonld": "remote", "html": "hybrid"})

    def test_hipo_mode_override_uses_correct_geography(self):
        import json
        job = {"@type": "JobPosting", "title": "Project Manager", "description": "Coordinate delivery.",
               "jobLocationType": "TELECOMMUTE",
               "jobLocation": {"address": {"addressLocality": "Warsaw", "addressCountry": "PL"}},
               "applicantLocationRequirements": {"@type": "Country", "name": "Romania"}}
        html = '<script type="application/ld+json">' + json.dumps(job) + '</script>'
        remote = boards._single_detail_jobposting(html, "Project Manager", "Hipo")
        self.assertEqual(remote["countries"], ["Romania"])
        for mode in ("hybrid", "onsite"):
            with self.subTest(mode=mode):
                local = boards._single_detail_jobposting(html, "Project Manager", "Hipo", labelled_mode=mode)
                self.assertEqual(local["countries"], [boards.engine.COUNTRY_NAMES["PL"]])
                self.assertFalse(local["remote"])
                self.assertNotIn("remote_locations", local)
        # A labelled remote role still uses explicit applicant restrictions,
        # not the structured office address, even when JSON-LD says hybrid.
        job["jobLocationType"] = "hybrid"
        html = '<script type="application/ld+json">' + json.dumps(job) + '</script>'
        remote = boards._single_detail_jobposting(html, "Project Manager", "Hipo", labelled_mode="remote")
        self.assertEqual(remote["countries"], ["Romania"])
        self.assertTrue(remote["remote"])
        self.assertFalse(remote["hybrid"])

    def test_socgen_labelled_detail_distinguishes_publication_and_start(self):
        html='''<h1>Junior Project Manager</h1><p>Internship</p>
        <p>Luxembourg, Luxembourg Hybrid</p><p>Reference 26000M0G</p>
        <p>Start date 2026/12/01</p><p>Publication date 2026/10/15</p>
        <h2>Responsibilities</h2><p>Assist delivery.</p>
        <h2>Why join us</h2><p>Career training.</p>
        <h2>Related jobs</h2><p>Other employer.</p>'''
        detail=boards._labelled_detail(html,"Junior Project Manager","Societe Generale")
        self.assertEqual(detail["date_posted"],"2026-10-15")
        self.assertEqual(detail["work_arrangement"],"hybrid")
        self.assertEqual(detail["countries"],["Luxembourg"])
        self.assertEqual(detail["employment_statuses"],["Internship"])
        self.assertNotIn("Other employer",detail["description"])

    def test_unverified_board_employer_does_not_become_company(self):
        for name in ("Just Join IT","SkipTheDrive","Wellfound","Hipo","No Fluff Jobs"):
            raw={"id":"1","job_title":"Project Manager","company":name,
                 "source_url":"https://example.com/jobs/1","description":"Card context"}
            with patch.object(boards.PublicClient,"get",side_effect=ValueError("unavailable")):
                rows,unresolved=boards.protect_context_records([raw],name,"linked_jobs","https://example.com/jobs")
            self.assertEqual(unresolved,1)
            self.assertEqual(rows[0]["company"],"Nespecificata")
            self.assertEqual(rows[0]["company_provenance"],"UNKNOWN")
            self.assertEqual(rows[0]["description"],"")


    def test_float_authoritative_empty_and_open_role(self):
        empty_html='''<h2>Current open roles</h2>
        <p>If you can't see a role that's right for you, send us a general application below.</p>
        <h2>A great hire goes both ways</h2>'''
        with patch.object(boards.browser,"render",return_value=("https://www.float.com/careers",empty_html,{"browser_status":"rendered"})):
            rows=boards._float_careers("https://www.float.com/careers")
        self.assertEqual(rows,[])

        open_html='''<h2>Current open roles</h2>
        <a href="/careers/technical-project-manager">Technical Project Manager</a>
        <h2>A great hire goes both ways</h2>'''
        with patch.object(boards.browser,"render",return_value=("https://www.float.com/careers",open_html,{"browser_status":"rendered"})):
            rows=boards._float_careers("https://www.float.com/careers")
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Technical Project Manager")
        self.assertTrue(rows[0]["remote"])

    def test_eviden_first_party_list(self):
        html='''<div class="job-result">
          Senior IBM HPSS &amp; Tape Storage Systems Engineer H/F
          Oct 2, 2026 Toulouse, France Experienced
        </div>
        <div class="job-result">
          Lead Software Developer (m/f/d)
          May 21, 2026 Wien, Austria Experienced
        </div>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._eviden("https://eviden.com/careers/")
        self.assertEqual(len(rows),2)
        self.assertEqual(rows[0]["company"],"Eviden")
        self.assertIn("Franta",rows[0]["countries"])
        self.assertEqual(rows[0]["date_posted"],"2026-10-02T00:00:00+00:00")
        self.assertIn("Austria",rows[1]["countries"])

    def test_harman_and_vector_synergy_rendered_routes(self):
        harman_html='''<div>
          <a href="/job/bucharest/technical-program-manager/23226/12345678">
            Technical Program Manager
          </a>
          Bucharest Romania Hybrid
        </div>'''
        with patch.object(boards.browser,"render",return_value=(
            "https://jobs.harman.com/search-jobs/?orgIds=23226",
            harman_html,
            {"browser_status":"rendered"},
        )):
            rows=boards._rendered_career_board(
                "https://jobs.harman.com/search-jobs/?orgIds=23226",
                "HARMAN",
                r"/job/[^/?#]+/[^/?#]+/23226/\d+",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["company"],"HARMAN")
        self.assertEqual(rows[0]["job_title"],"Technical Program Manager")
        self.assertIn("Romania",rows[0]["countries"])

        vector_html='''<h3>Project Support Officer</h3>
        <div>Brussels Belgium NATO Secret Contract</div>
        <h3>Service Delivery Manager</h3>
        <div>The Hague Netherlands Hybrid Contract</div>'''
        with patch.object(boards.browser,"render",return_value=(
            "https://www.vectorsynergy.com/job-board",
            vector_html,
            {"browser_status":"rendered"},
        )):
            rows=boards._rendered_heading_list_board(
                "https://www.vectorsynergy.com/job-board",
                "Vector Synergy",
            )
        self.assertEqual(len(rows),2)
        self.assertTrue(all(row["company"]=="Vector Synergy" for row in rows))
        self.assertTrue(any("Belgia" in row["countries"] for row in rows))
        self.assertTrue(any("Tarile de Jos" in row["countries"] for row in rows))

    def test_wttj_peopleperhour_and_arc_routes(self):
        wttj_html='''<div>
          <a href="/en/companies/solveo-energie/jobs/construction-project-manager-romania-f-m_bucarest">
            Construction Project Manager Romania (F/M)
          </a>
          Bucuresti Romania Freelance A few days at home
        </div>'''
        with patch.object(boards.browser,"render",return_value=(
            "https://www.welcometothejungle.com/en/jobs?query=project%20manager",
            wttj_html,
            {"browser_status":"rendered"},
        )):
            rows=boards._rendered_career_board(
                "https://www.welcometothejungle.com/en/jobs?query=project%20manager",
                "Welcome to the Jungle",
                r"/en/companies/[^/?#]+/jobs/[^/?#]+",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Construction Project Manager Romania (F/M)")
        self.assertIn("Romania",rows[0]["countries"])

        pph_html='''<a href="/freelance-jobs/technology-programming/website-development/project-manager-4494868">
          Project Manager
        </a> Remote Open for Proposals $60/hr'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",pph_html.encode())):
            rows=boards._linked_job_board(
                "https://www.peopleperhour.com/freelance-jobs?keyword=project%20manager",
                "PeoplePerHour",
                r"/freelance-jobs/(?:[^/?#]+/)*[^/?#]+-\d+",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Project Manager")
        self.assertTrue(rows[0]["remote"])

        arc_html='''<div>Jobgether</div>
        <h3>Program Manager</h3>
        <div>Full-time Manager Project management Remote - Romania 2 days ago</div>
        <div>Search for Hire</div>
        <h3>Search Engine Optimization Project Manager</h3>
        <div>Full-time Manager Remote anywhere 2 days ago</div>'''
        with patch.object(boards.browser,"render",return_value=(
            "https://arc.dev/remote-jobs?jobRoles=project_manager",
            arc_html,
            {"browser_status":"rendered"},
        )):
            rows=boards._arc("https://arc.dev/remote-jobs?jobRoles=project_manager")
        self.assertEqual(len(rows),2)
        self.assertEqual(rows[0]["company"],"Jobgether")
        self.assertIn("Romania",rows[0]["countries"])
        self.assertTrue(all(row["remote"] for row in rows))

    def test_efinancialcareers_public_route(self):
        html='''<a href="/jobs-Romania-Bucharest-Technical_Business_Analyst__Project_Manager.id24278261">
          Technical Business Analyst & Project Manager
        </a> London Stock Exchange Group Bucharest Romania Permanent 3 days ago'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._linked_job_board(
                "https://www.efinancialcareers.com/jobs/project-manager/in-europe",
                "eFinancialCareers",
                r"/jobs-[^?#]+\.id\d+",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Technical Business Analyst & Project Manager")
        self.assertIn("Romania",rows[0]["countries"])

    def test_upwork_public_project_management_route(self):
        html='''<a href="/freelance-jobs/apply/Project-Manager_~022106063606007628224/">
          Project Manager
        </a> Worldwide Remote 3-6 months Intermediate'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._linked_job_board(
                "https://www.upwork.com/freelance-jobs/project-management/",
                "Upwork",
                r"/freelance-jobs/apply/[^/?#]+_~\d+/",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Project Manager")
        self.assertTrue(rows[0]["remote"])

    def test_hubstaff_talent_rendered_route(self):
        html='''<div>
          <a href="/jobs/technical-project-manager">Technical Project Manager</a>
          Remote Hourly contract Expert
        </div>'''
        with patch.object(boards.browser,"render",return_value=(
            "https://hubstafftalent.net/search/jobs?search%5Bkeywords%5D=project%20manager",
            html,
            {"browser_status":"rendered"},
        )):
            rows=boards._rendered_career_board(
                "https://hubstafftalent.net/search/jobs?search%5Bkeywords%5D=project%20manager",
                "Hubstaff Talent",
                r"/jobs/[^/?#]+",
            )
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["job_title"],"Technical Project Manager")
        self.assertTrue(rows[0]["remote"])

    def test_flexjobs_public_project_manager_list(self):
        html='''<h3>Senior IT Consultant Project Manager</h3>
        <div>2 weeks ago 100% Remote Full-Time Employee Athens Greece</div>
        <h3>Project Manager</h3>
        <div>3 days ago Hybrid Full-Time Employee New York NY</div>'''
        with patch.object(boards,"_fetch",return_value=(200,"text/html",html.encode())):
            rows=boards._heading_list_board(
                "https://www.flexjobs.com/remote-jobs/project-manager",
                "FlexJobs",
            )
        self.assertEqual(len(rows),2)
        self.assertEqual(rows[0]["job_title"],"Senior IT Consultant Project Manager")
        self.assertTrue(rows[0]["remote"])

    def test_hirexa_authoritative_empty_board(self):
        html='''<section>
          <h2>Search Job</h2>
          <div class="open-positions"></div>
          <h4>Apply new</h4>
        </section>'''
        with patch.object(boards.browser,"render",return_value=(
            "https://hirexa.com/careers/",
            html,
            {"browser_status":"rendered"},
        )):
            result=boards.collect({"name":"Hirexa Solutions","url":"https://hirexa.com/"})[0]
        self.assertTrue(result.ok)
        self.assertEqual(result.records,[])
        self.assertEqual(result.total_available,0)
        self.assertTrue(boards.browser_required("Hirexa Solutions"))

    def test_hirexa_never_false_zeros_named_positions(self):
        html='''<section>
          <h2>Search Job</h2>
          <h3>Technical Project Manager</h3>
          <h4>Apply new</h4>
        </section>'''
        with patch.object(boards.browser,"render",return_value=(
            "https://hirexa.com/careers/",
            html,
            {"browser_status":"rendered"},
        )):
            with self.assertRaisesRegex(ValueError,"named positions"):
                boards.collect({"name":"Hirexa Solutions","url":"https://hirexa.com/"})

    def test_torre_public_rendered_job_search(self):
        html='''<div>
          <a href="https://torre.ai/post/kWR9gZ0r-gotofrcom-project-manager">Project Manager</a>
          GoToFR.com Freelance Remote (anywhere) Posted 3 days ago
        </div>'''
        with patch.object(boards.browser,"render",return_value=(
            "https://app.torre.ai/search-job?query=project%20manager",
            html,
            {"browser_status":"rendered"},
        )), patch.object(boards.PublicClient,"get",side_effect=ValueError("detail unavailable")):
            results=boards.collect({"name":"Torre","url":"https://torre.ai/"})
        result=results[0]
        self.assertTrue(result.ok)
        self.assertEqual(len(result.records),1)
        self.assertEqual(result.records[0]["job_title"],"Project Manager")
        self.assertEqual(result.records[0]["source_url"],"https://torre.ai/post/kWR9gZ0r-gotofrcom-project-manager")
        self.assertFalse(result.records[0]["remote"])
        self.assertEqual(result.records[0]["work_arrangement"],"")
        self.assertEqual(result.records[0]["location"],"")
        self.assertEqual(result.records[0]["employment_statuses"],[])
        self.assertIsNone(result.records[0]["date_posted"])
        self.assertFalse(results[1].ok)
        self.assertTrue(boards.browser_required("Torre"))

    def test_eu_careers_route_uses_current_selection_portal(self):
        self.assertEqual(
            boards.PUBLIC_BOARD_SOURCES["EU Careers / EPSO"]["url"],
            "https://eu-careers.europa.eu/en/temporary-agents-other-institutions-vacancies",
        )

    def test_torre_route_uses_first_party_parent_host_for_browser_scope(self):
        from urllib.parse import urlsplit
        url = boards.PUBLIC_BOARD_SOURCES["Torre"]["url"]
        self.assertEqual(urlsplit(url).hostname, "torre.ai")
        self.assertEqual(boards.browser._site_root(urlsplit(url).hostname), "torre.ai")

    def test_github_careers_authoritative_zero_is_not_schema_error(self):
        html = b"""<html><body><h2>0 results</h2>
          There are currently no jobs that match your search criteria.
        </body></html>"""
        with patch.object(boards, "_fetch", return_value=(200, "text/html", html)):
            rows = boards._linked_job_board(
                "https://www.github.careers/careers-home/jobs",
                "GitHub", r"/careers-home/jobs/\\d+",
            )
        self.assertEqual(rows, [])

    def test_github_careers_missing_jobs_without_zero_proof_is_schema_error(self):
        html = b"<html><body>Access pending verification</body></html>"
        with patch.object(boards, "_fetch", return_value=(200, "text/html", html)):
            with self.assertRaisesRegex(ValueError, "no extractable job links"):
                boards._linked_job_board(
                    "https://www.github.careers/careers-home/jobs",
                    "GitHub", r"/careers-home/jobs/\\d+",
                )

    def test_socgen_malformed_posting_keeps_valid_rows_and_reports_partial(self):
        html = '''<section>
            <a href="/en/job-offers/invalid-1-en">Bad Posting</a>
            <a href="/en/job-offers/valid-2-en">Delivery Manager</a>
            Romania
        </section>'''
        fake_client = Mock()
        fake_client.get.return_value = (
            "https://careers.societegenerale.com/en/Technical/all-job-offers", html
        )
        original_record = boards._record

        def fail_one_record(provider, identity, title, company, description, url, **kw):
            if title == "Bad Posting":
                raise ValueError("Malformed Societe Generale listing: missing title/url")
            return original_record(provider, identity, title, company, description, url, **kw)

        with patch.object(boards, "PublicClient", return_value=fake_client):
            with patch.object(boards, "_record", side_effect=fail_one_record):
                results = boards.collect({"name": "Societe Generale"})
        self.assertEqual(len(results), 3)
        self.assertTrue(results[0].ok)
        self.assertEqual(len(results[0].records), 1)
        self.assertEqual(results[0].records[0]["job_title"], "Delivery Manager")
        self.assertEqual(results[0].records[0]["description"], "")
        self.assertTrue(all(not result.ok for result in results[1:]))
        self.assertTrue(any(result.error_code == "SCHEMA_ERROR" and result.failure_stage == "parse" for result in results[1:]))

    def test_socgen_all_malformed_still_fails(self):
        html = '<a href="/en/job-offers/invalid-1-en">Bad Posting</a>'
        fake_client = Mock()
        fake_client.get.return_value = (
            "https://careers.societegenerale.com/en/Technical/all-job-offers", html
        )
        with patch.object(boards, "PublicClient", return_value=fake_client):
            with patch.object(boards, "_record", side_effect=ValueError("invalid")):
                with self.assertRaisesRegex(ValueError, "no extractable job links"):
                    boards.collect({"name": "Societe Generale"})

    def test_luxoft_uses_first_party_jobposting_not_social_title_or_card_context(self):
        data = {
            "@type": "JobPosting",
            "title": "Technical Analyst - Data, Integration and APIs (Aladdin Wealth)",
            "description": "<p>Own technical analysis of data mappings, integration APIs and reconciliation.</p>"
                           "<p>Develop detailed integration specifications and testing plans.</p>"
                           "<p>Coordinate complex delivery, data quality, solution design and testing.</p>",
            "jobLocation": {"address": {"addressLocality": "Bucharest",
                                        "addressCountry": "RO"}},
            "datePosted": "2027-01-01 00:00:00",
            "employmentType": "FULL_TIME",
        }
        link = "https://career.luxoft.com/jobs/technical-analyst-data-integration-and-apis-aladdin-wealth-28810"
        html = '<script type="application/ld+json">' + boards.json.dumps(data) + '</script>'
        result = boards._luxoft_details(html, link, now=boards.datetime(2026, 11, 12, tzinfo=boards.timezone.utc))
        self.assertEqual(result["job_title"], data["title"])
        self.assertGreater(len(result["description"]), 150)
        self.assertEqual(result["location"], "Bucharest, Romania")
        self.assertEqual(result["countries"], ["Romania"])
        self.assertEqual(result["date_posted"], None)
        self.assertNotIn("Facebook", result["job_title"])

    def test_luxoft_rejects_bad_schema_no_detail_and_cross_origin(self):
        link = "https://career.luxoft.com/jobs/example-28810"
        bad = {"@type": "JobPosting", "title": "Share Facebook Twitter",
               "description": "Twitter LinkedIn", "jobLocation": {}}
        html = '<script type="application/ld+json">' + boards.json.dumps(bad) + '</script>'
        with self.assertRaises(ValueError):
            boards._luxoft_details(html, link)
        with self.assertRaises(ValueError):
            boards._luxoft_details(html, "https://evil.example/jobs/example-28810")

    def test_luxoft_collector_uses_detail_page_not_list_card(self):
        link = "/jobs/technical-analyst-data-integration-and-apis-aladdin-wealth-28810"
        listing = f'<a href="{link}">Share Facebook Twitter LinkedIn Mail</a>'
        data = {"@type": "JobPosting", "title": "Technical Analyst - Data Integration",
                "description": "<p>" + ("Analyze integrations and API contracts. " * 7) + "</p>",
                "jobLocation": {"address": {"addressLocality": "Bucharest",
                                             "addressCountry": "RO"}}}
        detail = '<script type="application/ld+json">' + boards.json.dumps(data) + '</script>'
        fake_client = Mock()
        fake_client.get.return_value = ("https://career.luxoft.com" + link, detail)
        with patch.object(boards, "_fetch", return_value=(200, "text/html", listing.encode())):
            with patch.object(boards, "PublicClient", return_value=fake_client):
                result = boards.collect({"name": "Luxoft"})
        self.assertEqual(len(result), 1)
        self.assertEqual(len(result[0].records), 1)
        self.assertEqual(result[0].records[0]["job_title"], data["title"])
        self.assertEqual(result[0].records[0]["location"], "Bucharest, Romania")
        self.assertNotIn("Facebook", result[0].records[0]["description"])

    def test_stripe_detail_uses_jsonld_full_description_and_city_array(self):
        data = {"@type": "JobPosting", "title": "AI Engineer",
                "description": "<article><h2>About the Team</h2><p>" + ("Build production AI systems and APIs. " * 9) + "</p></article>",
                "datePosted": "2026-10-07T15:39:36.146Z",
                "jobLocation": [
                    {"address": {"addressLocality": "Toronto", "addressCountry": "CA"}},
                    {"address": {"addressLocality": "Chicago", "addressCountry": "US"}},
                ],
                "employmentType": "FULL_TIME"}
        url = "https://stripe.com/careers/listing/ai-engineer/8144196"
        html = '<script type="application/ld+json">' + boards.json.dumps(data) + '</script>'
        record = boards._stripe_details(html, url, now=boards.datetime(2026, 11, 12, tzinfo=boards.timezone.utc))
        self.assertEqual(record["job_title"], "AI Engineer")
        self.assertIn("Toronto", record["location"])
        self.assertIn("Chicago", record["location"])
        self.assertEqual(set(record["countries"]), {"Canada", "Statele Unite"})
        self.assertGreater(len(record["description"]), 150)
        self.assertNotIn("Solutions Architect Toronto", record["description"])
        self.assertIsNotNone(record["date_posted"])

    def test_stripe_detail_rejects_list_context_and_invalid_host(self):
        link = "https://stripe.com/careers/listing/ai-engineer/8144196"
        html = '<h1>AI Engineer</h1>Solutions Architect Toronto'
        with self.assertRaises(ValueError):
            boards._stripe_details(html, link)
        with self.assertRaises(ValueError):
            boards._stripe_details(html, "https://untrusted.example/careers/listing/ai-engineer/8144196")

    def test_stripe_collector_fetches_listing_detail(self):
        link = "/careers/listing/ai-engineer/8144196"
        listing = f'<a href="{link}">AI Engineer</a> Solutions Architect Toronto'
        data = {"@type": "JobPosting", "title": "AI Engineer",
                "description": "<p>" + ("Implement real API and ML systems. " * 8) + "</p>",
                "jobLocation": [{"address": {"addressLocality": "Toronto",
                                              "addressCountry": "CA"}}]}
        detail = '<script type="application/ld+json">' + boards.json.dumps(data) + '</script>'
        fake_client = Mock()
        fake_client.get.return_value = ("https://stripe.com" + link, detail)
        with patch.object(boards, "_fetch", return_value=(200, "text/html", listing.encode())):
            with patch.object(boards, "PublicClient", return_value=fake_client):
                result = boards.collect({"name": "Stripe"})
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0].records[0]["job_title"], "AI Engineer")
        self.assertEqual(result[0].records[0]["location"], "Toronto")
        self.assertNotIn("Solutions Architect Toronto", result[0].records[0]["description"])

    def test_supported_sources_are_explicit(self):
        for name in ["EURES","Remote OK","Himalayas","Working Nomads","Jobgether",
                     "Landing.Jobs","We Work Remotely","NoDesk","EU Remote Jobs","Remote in Europe",
                     "EU Careers / EPSO","Remote.co","Remotive","Atos","Worldline","NATO Careers","UpcoMinds",
                     "EuroBrussels","Societe Generale","SoftServe","EPAM","Orange Romania","Mantu","Serco Europe",
                     "Next Ventures","Hays Romania","Square One Resources","Proactive.IT","PowerToFly","Wellfound",
                     "SkipTheDrive","Prohuman","Source Group International","GitHub","Brains Consulting","Montreal Associates","eJobs","Trasys International","DailyRemote","Jobspresso","awork.ro","Freelancer.com"]:
            self.assertTrue(boards.source_supported(name))
        self.assertFalse(boards.source_supported("Unknown Board"))




class WP6OfflineAdapterTests(unittest.TestCase):
    def test_jobgether_bounded_and_unknown_geography(self):
        import dq01_wp6_adapters as adapter
        from urllib.parse import urlsplit, parse_qs
        query = parse_qs(urlsplit(adapter.jobgether_query("project manager", 2)).query)
        self.assertEqual(query["page"], ["2"])
        with self.assertRaises(ValueError):
            adapter.jobgether_query("project manager", 3)
        row = {"id":"fixture", "title":"Project Manager", "company":"Example",
               "url":"https://jobgether.com/offer/fixture", "remote":"Full Remote", "location":"Brazil"}
        result = adapter.jobgether_page({"jobs":[row,row], "pagination":{"page":2,"limit":25,"hasMore":True}},2)
        self.assertTrue(result["budget_exhausted"])
        self.assertEqual(len(result["records"]),1)
        self.assertEqual(result["records"][0]["country_codes"],[])
        self.assertEqual(result["records"][0]["remote_scope"],"unknown")
        self.assertEqual(result["records"][0]["description"],"")
        with self.assertRaises(ValueError):
            adapter.jobgether_page({"jobs":[]},1)

    def test_jobserve_rss_fail_closed(self):
        import dq01_wp6_adapters as adapter
        rows = adapter.jobserve_rss(b'<rss><channel><item><title>Project Manager</title><link>https://jobserve.com/jobs/example</link></item></channel></rss>')
        self.assertEqual(rows[0]["work_mode"],"unknown")
        self.assertEqual(rows[0]["country_codes"],[])
        for payload in (b'<html/>', b'<!DOCTYPE rss><rss/>',
                        b'<rss><channel><item><title>PM</title><link>https://evil.example/x</link></item></channel></rss>'):
            with self.assertRaises(ValueError):
                adapter.jobserve_rss(payload)



class WP6StaffITOfflineTests(unittest.TestCase):
    def test_staffit_public_detail_does_not_infer_work_mode_or_rate(self):
        import dq01_wp6_adapters as adapter
        url = "https://staffit.be/jobs/17325-project-manager-it-expert"
        row = adapter.staffit_detail("<h1>Project Manager (IT) - Expert</h1>", url)
        self.assertEqual(row["id"], "staff-it:17325")
        self.assertEqual(row["remote_scope"], "unknown")
        self.assertEqual(row["country_codes"], [])
        self.assertIsNone(row["date_posted"])
        self.assertNotIn("salary_display", row)
        for payload in ("<h1>Access denied</h1>", "<h1>Other role</h1>", "<h1>Project Manager (IT) - Expert</h1><h1>Other</h1>"):
            with self.assertRaises(ValueError):
                adapter.staffit_detail(payload, url)
        with self.assertRaises(ValueError):
            adapter.staffit_detail("<h1>Project Manager (IT) - Expert</h1>", "https://evil.example/jobs/17325-project-manager-it-expert")



class WP6RightPeopleGroupTests(unittest.TestCase):
    def test_assignment_link_discovery_is_bounded_and_same_origin(self):
        import dq01_wp6_adapters as adapter
        good = '<a href="/open-assignments/project-manager">Project manager</a>'
        html = good + good + '<a href="https://evil.example/open-assignments/other">bad</a><a href="/open-assignments">list</a>'
        result = adapter.right_people_group_links(html)
        self.assertEqual(result["detail_urls"], ["https://rightpeoplegroup.com/open-assignments/project-manager"])
        self.assertFalse(result["coverage_verified"])
        self.assertFalse(result["detail_cap_reached"])
        many = "".join(f'<a href="/open-assignments/role-{i}">role</a>' for i in range(31))
        result = adapter.right_people_group_links(many)
        self.assertEqual(len(result["detail_urls"]), 30)
        self.assertTrue(result["detail_cap_reached"])
        with self.assertRaises(ValueError):
            adapter.right_people_group_links("<h1>Access denied</h1>")



class WP6PublicCandidateCollectorTests(unittest.TestCase):
    def test_mund_links_and_unknown_geography(self):
        import dq01_wp6_adapters as adapter
        result = adapter.public_candidate_links("Mund Consulting", '<a href="/projekt/1304/">PM</a><a href="https://evil.example/projekt/9/">bad</a>')
        self.assertEqual(result["detail_urls"], ["https://mund-consulting.de/projekt/1304"])
        row = adapter.public_candidate_detail("Mund Consulting", "<h1>Project Manager 90% remote</h1>", result["detail_urls"][0])
        self.assertEqual(row["remote_scope"], "unknown")
        self.assertEqual(row["work_mode"], "unknown")
        with self.assertRaises(ValueError):
            adapter.public_candidate_detail("Mund Consulting", "<h1>Access denied</h1>", result["detail_urls"][0])

    def test_collection_gates_and_stops_on_denial(self):
        import dq01_wp6_adapters as adapter
        from web_transport import FetchError
        from unittest.mock import Mock
        client = Mock()
        factory = Mock(return_value=client)
        with self.assertRaises(PermissionError):
            adapter.collect_public_candidate("Mund Consulting", owner_scope="SHARED", permission_review={}, client_factory=factory)
        with self.assertRaises(PermissionError):
            adapter.collect_public_candidate("Mund Consulting", owner_scope="PRIVATE_OWNER_ONLY", permission_review={}, client_factory=factory)
        factory.assert_not_called()
        client.get.side_effect = [
            ("https://mund-consulting.de/projekte/", '<a href="/projekt/1/">one</a><a href="/projekt/2/">two</a>'),
            FetchError("denied", "blocked", 403),
        ]
        result = adapter.collect_public_candidate("Mund Consulting", owner_scope="PRIVATE_OWNER_ONLY", permission_review={"provider":"Mund Consulting","status":"APPROVED","evidence":"synthetic unit fixture only"}, client_factory=factory)
        self.assertEqual(client.get.call_count, 2)
        self.assertEqual(result["records"], [])
        self.assertEqual(result["failure_counts"], {"ACCESS_OR_RATE_LIMIT":1})
        self.assertFalse(result["coverage_verified"])



class WP6InsitooVeramaTests(unittest.TestCase):
    def test_insitoo_rejects_filled_and_unverified_mission(self):
        import dq01_wp6_adapters as adapter
        url = "https://insitoo.com/mission-freelance/project-manager/"
        html = "<h1>Project manager</h1><h1>Trouvez votre mission freelance</h1><h3>Project manager</h3><p>Référence : REF-1</p>"
        row = adapter.public_candidate_detail("Insitoo Freelances", html, url)
        self.assertEqual(row["job_title"], "Project manager")
        self.assertEqual(row["remote_scope"], "unknown")
        self.assertIsNone(row["date_posted"])
        for bad in (html+"<p>Poste pourvu !</p>", "<h3>Project manager</h3>", html.replace("<h3>Project manager</h3>", "<h3>Other</h3>")):
            with self.assertRaises(ValueError):
                adapter.public_candidate_detail("Insitoo Freelances", bad, url)
        self.assertEqual(adapter.public_candidate_links("Insitoo Freelances", '<a href="/mission-freelance/project-manager/">PM</a>')["detail_urls"], [url.rstrip("/")])

    def test_verama_rendered_only_and_same_origin(self):
        import dq01_wp6_adapters as adapter
        html = '<a href="/job-requests/86790">PM</a><a href="/en/job-requests/86790">dup</a><a href="https://evil.example/job-requests/1">bad</a>'
        result = adapter.verama_rendered_links(html)
        self.assertEqual(result["detail_urls"], ["https://app.verama.com/job-requests/86790"])
        self.assertFalse(result["coverage_verified"])
        with self.assertRaises(ValueError):
            adapter.verama_rendered_links("<noscript>Please enable JavaScript</noscript>")



class WP6ReferenceOnlyTests(unittest.TestCase):
    def test_itds_excludes_action_urls_and_external_hosts(self):
        import dq01_wp6_adapters as adapter
        html = '<a href="/it-jobs/project-manager/">PM</a><a href="/it-jobs/?add-to-cart=4">cart</a><a href="https://evil.example/it-jobs/project-manager/">bad</a>'
        result = adapter.reference_only_links("ITDS", html)
        self.assertEqual(result["detail_urls"], ["https://itds.pl/it-jobs/project-manager"])
        self.assertFalse(result["coverage_verified"])
        with self.assertRaises(ValueError):
            adapter.reference_only_links("ITDS", '<a href="/it-jobs/?add-to-cart=4">cart</a>')

    def test_bulldog_requires_numeric_posting_identity(self):
        import dq01_wp6_adapters as adapter
        html = '<a href="/companies/jobs/259813-it-project-manager-flying-bisons">PM</a><a href="/companies/jobs/s/project-manager">filter</a>'
        self.assertEqual(adapter.reference_only_links("Bulldogjob", html)["detail_urls"], ["https://bulldogjob.com/companies/jobs/259813-it-project-manager-flying-bisons"])
        with self.assertRaises(ValueError):
            adapter.public_candidate_detail("Bulldogjob", "<h1>PM</h1>", "https://bulldogjob.com/companies/jobs/259813-it-project-manager-flying-bisons")


class WP6BrainbridgeSolcomTests(unittest.TestCase):
    def test_reference_only_brainbridge_solcom(self):
        import dq01_wp6_adapters as adapter
        self.assertEqual(adapter.reference_only_links("BrainBridge", '<a href="/job/14404-it-project-manager/">PM</a><a href="/jobs/">list</a>')["detail_urls"], ["https://brainbridge-itstaffing.be/job/14404-it-project-manager"])
        self.assertEqual(adapter.reference_only_links("SOLCOM", '<a href="/de/projektportal/projektangebote/senior-systemadministrator-windows-server-m-w-d-106865">role</a><a href="/asp/robots/detail.aspx?id=1">legacy</a>')["detail_urls"], ["https://solcom.de/de/projektportal/projektangebote/senior-systemadministrator-windows-server-m-w-d-106865"])
        with self.assertRaises(ValueError):
            adapter.public_candidate_detail("BrainBridge", "<h1>PM</h1>", "https://brainbridge-itstaffing.be/job/14404-it-project-manager")


class WP6ProUnityReferenceTests(unittest.TestCase):
    def test_prounity_uuid_detail_paths_only(self):
        import dq01_wp6_adapters as adapter
        html = '<a href="/job/5d02e6b3-3ae1-4fb3-8e35-3e4b69c318ef/">PM</a><a href="/job/not-a-uuid/">invalid</a><a href="https://evil.example/job/5d02e6b3-3ae1-4fb3-8e35-3e4b69c318ef/">bad</a>'
        self.assertEqual(adapter.reference_only_links("ProUnity", html)["detail_urls"], ["https://pro-unity.com/job/5d02e6b3-3ae1-4fb3-8e35-3e4b69c318ef"])
        with self.assertRaises(ValueError):
            adapter.public_candidate_detail("ProUnity", "<h1>PM</h1>", "https://pro-unity.com/job/5d02e6b3-3ae1-4fb3-8e35-3e4b69c318ef")


class WP6WesthouseFreelanceInformatiqueTests(unittest.TestCase):
    def test_reference_only_detail_identity_and_no_category_links(self):
        import dq01_wp6_adapters as adapter
        self.assertEqual(adapter.reference_only_links("Westhouse", '<a href="/en/joblisting/cutover-project-manager-agile-m-w-d-hamburg-max-50-remote/">PM</a><a href="/en/career/">career</a>')["detail_urls"], ["https://westhouse-group.com/en/joblisting/cutover-project-manager-agile-m-w-d-hamburg-max-50-remote"])
        html='<a href="/mission-chef-de-projet-it-260825D002">PM</a><a href="/mission-chef-de-projet-n11582">category</a>'
        self.assertEqual(adapter.reference_only_links("Freelance Informatique", html)["detail_urls"], ["https://freelance-informatique.fr/mission-chef-de-projet-it-260825D002"])
        with self.assertRaises(ValueError):
            adapter.reference_only_links("Freelance Informatique", '<a href="/mission-chef-de-projet-n11582">category</a>')


class WP6TitansReferenceTests(unittest.TestCase):
    def test_titans_listing_excludes_explicit_occupied(self):
        import dq01_wp6_adapters as adapter
        html='<a href="/en/it-delivery-manager-crm-implementation-260806DCZ">IT Delivery Manager</a><a href="/en/it-project-manager-atlassian-cloud-migration-260623ACZ">Successfully occupied IT Project Manager</a><a href="/en/project-manager-jobs">category</a>'
        out=adapter.titans_open_reference_links(html)
        self.assertEqual(out["detail_urls"], ["https://join.titans.eu/en/it-delivery-manager-crm-implementation-260806DCZ"])
        self.assertFalse(out["coverage_verified"])
        with self.assertRaises(ValueError):
            adapter.titans_open_reference_links('<a href="/en/it-project-manager-atlassian-cloud-migration-260623ACZ">Position filled</a>')


class WP6BatchReferenceTests(unittest.TestCase):
    def test_reference_batch_offline_and_same_origin(self):
        import dq01_wp6_adapters as adapter
        fixtures = [["emagine","/jobs/178191/project-manager-junior-mid-senior","https://portal.emagine.org/jobs/178191/project-manager-junior-mid-senior"],["Silkhom","/annonce/chef-de-projet-applicatif-gpao-2/","https://www.silkhom.com/annonce/chef-de-projet-applicatif-gpao-2/"],["CoolPeople","/en/project-manager/44561","https://www.cooljobs.eu/en/project-manager/44561"],["TechnoJobs","/jobs/eda883ab-1ad7-45eb-80af-883f771d7a1e","https://technojobs.co.uk/jobs/eda883ab-1ad7-45eb-80af-883f771d7a1e"],["Contractor UK","/job/546349-project_manager","https://www.contractoruk.com/job/546349-project_manager"],["The Protocol","/szczegoly/praca/kierownik-projektu---project-manager-k-m-warszawa%2Coferta%2C01000000-302a-ae26-ff37-08df195ac10b","https://theprotocol.it/szczegoly/praca/kierownik-projektu---project-manager-k-m-warszawa%2Coferta%2C01000000-302a-ae26-ff37-08df195ac10b"],["Freeling","/missions-marche/cmxg1jnzc008o4r94bs8g9zh1","https://www.freeling.fr/missions-marche/cmxg1jnzc008o4r94bs8g9zh1"],["Freelance.nl","/opdracht/1195299-projectmanager-crm-erp","https://www.freelance.nl/opdracht/1195299-projectmanager-crm-erp"],["Hays Germany","/jobsuche/stellenangebote-jobs-detail?description=project-manager-fuer-digitale-kampagnenprojekte-berlin&amp;prospectNr=903056%2F1","https://www.hays.de/jobsuche/stellenangebote-jobs-detail?description=project-manager-fuer-digitale-kampagnenprojekte-berlin&prospectNr=903056%2F1"],["Interlance","/pages/jobs.php?bn=52867&amp;bx=","https://www.interlance.de/pages/jobs.php?bn=52867&bx="],["Striive","/nl/opdrachten?id=e0e9390c-4d43-4da2-a915-3452219d3f15","https://striive.com/nl/opdrachten?id=e0e9390c-4d43-4da2-a915-3452219d3f15"]]
        for provider, href, expected in fixtures:
            with self.subTest(provider=provider):
                html = '<a href="' + href + '">Job</a>'
                result = adapter.wp6_reference_batch_links(provider, html + html)
                self.assertEqual(result["detail_urls"], [expected])
                self.assertFalse(result["coverage_verified"])
                with self.assertRaises(ValueError):
                    adapter.wp6_reference_batch_links(provider, '<a href="https://evil.example' + href + '">bad</a>')
                with self.assertRaises(ValueError):
                    adapter.wp6_reference_batch_links(provider, '<a href="/">category</a>')

    def test_query_actions_not_references(self):
        import dq01_wp6_adapters as adapter
        for provider, href in [
            ("Hays Germany", "/jobsuche/stellenangebote-jobs-detail?description=role&prospectNr=12%2F1&apply=true"),
            ("Interlance", "/pages/jobs.php?bn=1&bx=apply"),
            ("Striive", "/nl/opdrachten?id=1"),
        ]:
            with self.assertRaises(ValueError):
                adapter.wp6_reference_batch_links(provider, '<a href="' + href + '">bad</a>')


class WP6FinalReferenceTests(unittest.TestCase):
    def test_four_more_reference_routes(self):
        import dq01_wp6_adapters as adapter
        fixtures = [["Nemensis","/en/job/85652/20-remote-teilprojektleiter-elektrotechnik-m-w-d-energieinfrastruktur-energieanlagen","https://jobs.nemensis.de/en/job/85652/20-remote-teilprojektleiter-elektrotechnik-m-w-d-energieinfrastruktur-energieanlagen"],["LittleBig Connection","/v2/project-brief/project-manager-for-network-focused-industrial-deployment/f61aa077-b286-4aa5-890e-d899b75ea849","https://www.littlebigconnection.com/v2/project-brief/project-manager-for-network-focused-industrial-deployment/f61aa077-b286-4aa5-890e-d899b75ea849"],["Wisefreelance","/missions/chef-de-projet-si-expert-power-bi-moteur-de-calcul-rwa-banqu-931","https://wisefreelance.com/missions/chef-de-projet-si-expert-power-bi-moteur-de-calcul-rwa-banqu-931"],["FreelanceRepublik","/missions/chef-de-projet-technique-technico-fonctionnel-7a293316","https://www.freelancerepublik.com/missions/chef-de-projet-technique-technico-fonctionnel-7a293316"]]
        for provider, href, expected in fixtures:
            with self.subTest(provider=provider):
                self.assertEqual(adapter.wp6_reference_batch_links(provider, '<a href="'+href+'">job</a>')["detail_urls"], [expected])
                with self.assertRaises(ValueError):
                    adapter.wp6_reference_batch_links(provider, '<a href="https://evil.example'+href+'">bad</a>')
        with self.assertRaises(ValueError):
            adapter.wp6_reference_batch_links("Nemensis", '<a href="/en/apply/77525/nearshore-100-remote-seo-project-manager">apply</a>')

    def test_project_pool_inline_ids_not_vacancies(self):
        import dq01_wp6_adapters as adapter
        out=adapter.project_pool_listing_references("Projekt Nr.:\n29813\nRegion: Bundesweit\nProjekt Nr.: 29813\nProjekt Nr.: 29810")
        self.assertEqual([x["provider_posting_id"] for x in out["references"]], ["29813","29810"])
        self.assertFalse(out["coverage_verified"])
        self.assertNotIn("source_url",out["references"][0])
        with self.assertRaises(ValueError):
            adapter.project_pool_listing_references("no offers")


class WP6FinalBrowserAndApiTests(unittest.TestCase):
    def test_inhire_references_and_megapart_unrendered_template(self):
        import dq01_wp6_adapters as adapter
        href="/praca/technical-project-manager-6-months-fixed-term-contract--remote-poland--job-arbeit-106424"
        out=adapter.wp6_reference_batch_links("Inhire", '<a href="'+href+'">Historical listing</a>')
        self.assertEqual(out["detail_urls"], ["https://inhire.io"+href])
        self.assertFalse(out["coverage_verified"])
        with self.assertRaises(ValueError):
            adapter.megapart_rendered_reference_probe("Keine Angebote gefunden\nStelle: {{ job.id }}")
        self.assertEqual(adapter.megapart_rendered_reference_probe("Stelle: 4415-3297\nStelle: 4415-3297")["references"], [{"provider_posting_id":"4415-3297","source_page":"https://www.megapart.de/jobs"}])
        with self.assertRaises(ValueError):
            adapter.megapart_rendered_reference_probe("Keine Angebote gefunden")

    def test_documented_api_bounded_and_no_positive_eligibility(self):
        import dq01_wp6_adapters as adapter
        from unittest.mock import Mock
        import json
        from urllib.parse import parse_qs,urlsplit
        client=Mock()
        factory=Mock(return_value=client)
        review={"provider":"Jobgether","method":"PUBLIC_API","status":"APPROVED","evidence":"synthetic only"}
        with self.assertRaises(PermissionError):
            adapter.collect_jobgether_private_candidate("project manager","romania",owner_scope="SHARED",permission_review=review,client_factory=factory)
        factory.assert_not_called()
        def response(url):
            q=parse_qs(urlsplit(url).query)
            self.assertEqual(q["locations"],["romania"])
            self.assertEqual(q["contractType"],["freelance"])
            page=int(q["page"][0])
            return url,json.dumps({"jobs":[{"id":"fixture","title":"Project Manager","url":"https://www.jobgether.com/offer/fixture","remote":"Full Remote","location":"Romania","postedAt":"2026-12-14T07:00:00.000Z"}],"pagination":{"page":page,"limit":25,"hasMore":True}})
        client.get.side_effect=response
        out=adapter.collect_jobgether_private_candidate("project manager","romania",owner_scope="PRIVATE_OWNER_ONLY",permission_review=review,client_factory=factory)
        self.assertEqual(client.get.call_count,2)
        self.assertEqual(len(out["records"]),1)
        self.assertEqual(out["records"][0]["posting_status"],"UNKNOWN")
        self.assertEqual(out["records"][0]["eligibility_state"],"UNKNOWN")
        self.assertTrue(out["truncated"])
        self.assertFalse(out["coverage_verified"])

    def test_documented_api_denial_not_retried(self):
        import dq01_wp6_adapters as adapter
        from unittest.mock import Mock
        from web_transport import FetchError
        client=Mock()
        client.get.side_effect=FetchError("rate limited","blocked",429)
        with self.assertRaises(FetchError):
            adapter.collect_jobgether_private_candidate("project manager","romania",owner_scope="PRIVATE_OWNER_ONLY",permission_review={"provider":"Jobgether","method":"PUBLIC_API","status":"APPROVED","evidence":"synthetic only"},client_factory=Mock(return_value=client))
        self.assertEqual(client.get.call_count,1)


class DQ01FailedRouteContractTests(unittest.TestCase):
    def test_linked_failed_routes_distinguish_missing_structure_and_http_status(self):
        from urllib.error import HTTPError
        import source_orchestration as orchestration
        for provider in ("Hays Romania","Mantu","GitHub","Fujitsu Belgium"):
            spec=boards.PUBLIC_BOARD_SOURCES[provider]
            with self.subTest(provider=provider):
                with patch.object(boards,"_fetch",return_value=(200,"text/html",b"<html><h1>Careers</h1></html>")):
                    with self.assertRaises(ValueError):
                        boards._linked_job_board(spec["url"],provider,spec["job_path"])
                for status,expected in ((401,"AUTH_REQUIRED"),(403,"ACCESS_DENIED"),(429,"RATE_LIMITED"),(503,"HTTP_SERVER_ERROR")):
                    with patch.object(boards,"_fetch",return_value=(status,"text/html",b"blocked")) as fetch:
                        with self.assertRaises(HTTPError) as error:
                            boards._linked_job_board(spec["url"],provider,spec["job_path"])
                        self.assertEqual(orchestration.classify_exception(error.exception)[0],expected)
                        self.assertEqual(fetch.call_count,1)

    def test_rendered_failed_routes_no_links_is_not_verified_empty(self):
        for provider in ("PowerToFly","Torre","Serco Europe"):
            spec=boards.PUBLIC_BOARD_SOURCES[provider]
            with self.subTest(provider=provider),patch.object(boards.browser,"render",return_value=(spec["url"],"<html><h1>Careers</h1></html>",{})):
                with self.assertRaises(ValueError):
                    boards._rendered_career_board(spec["url"],provider,spec["job_path"])
        with self.assertRaises(ValueError):
            boards._heading_list_records_from_html("<html></html>","https://example.test/","Vector Synergy")





class RetrievePublicDetailTests(unittest.TestCase):
    def test_dynamic_eures_keyword_and_mixed_scope_do_not_use_pm_default(self):
        one = {"_jscc_targeted_collection":True,"target_role_subfamilies":["product_owner"]}
        mixed = {"_jscc_targeted_collection":True,"target_role_subfamilies":["product_owner","project_management"]}
        with patch.object(boards,"_post_json",return_value={"jvs":[]}) as post:
            boards.collect({"name":"EURES"},one)
            boards.collect({"name":"EURES"},mixed)
        self.assertEqual(post.call_args_list[0].args[1]["keywords"],[{"keyword":"product","specificSearchCode":"EVERYWHERE"}])
        self.assertEqual(post.call_args_list[1].args[1]["keywords"],[])

    def test_detail_budget_prioritizes_scope_without_discarding_other_rows(self):
        rows = [{"id":str(i),"job_title":title,"company":"Example",
                 "source_url":f"https://example.com/jobs/{i}","description":title}
                for i,title in enumerate(["Software Engineer","Delivery Manager"])]
        config = {"target_role_families":["PROJECT_DELIVERY_MANAGEMENT"],
                  "target_role_subfamilies":["delivery_management"]}
        reasons = {}
        with patch.object(boards.PublicClient, "get", side_effect=ValueError("detail unavailable")) as get:
            result, unresolved = boards.protect_context_records(rows, "Societe Generale", "socgen",
                "https://example.com/jobs", max_details=1, config=config, detail_diagnostics=reasons)
        self.assertEqual(reasons, {"DETAIL_PARSE_UNVERIFIED": 1, "DETAIL_REQUEST_CAP": 1})
        self.assertEqual(get.call_args.args[0], "https://example.com/jobs/1")
        self.assertEqual({row["id"] for row in result}, {"0","1"})
        self.assertEqual(unresolved,2)

    def test_detail_denial_stops_same_origin_followups(self):
        rows = [{"id": str(i), "job_title": "Project Manager", "source_url": f"https://example.com/jobs/{i}"} for i in range(3)]
        reasons = {}
        with patch.object(boards.PublicClient, "get", side_effect=boards.FetchError("denied", "blocked", 403)) as get:
            retained, unresolved = boards.protect_context_records(rows, "Wellfound", "linked_jobs", "https://example.com/jobs", detail_diagnostics=reasons)
        self.assertEqual(get.call_count, 1)
        self.assertEqual(len(retained), 3)
        self.assertEqual(unresolved, 3)
        self.assertEqual(reasons, {"ACCESS_DENIED": 3})

    def test_crossover_card_salary_never_becomes_description_location_or_employer(self):
        raw = {"id":"legacy-1","job_title":"Project Manager","company":"$100,000 USD/year","source_url":"https://www.crossover.com/jobs","description":"$100,000 USD/year","location":"$100,000 USD/year","date_posted":"2026-11-14"}
        rows, unresolved = boards.protect_context_records([raw],"Crossover","heading_list","https://www.crossover.com/jobs")
        self.assertEqual(unresolved,1)
        self.assertEqual(rows[0]["id"],"legacy-1")
        self.assertEqual(rows[0]["company"],"Crossover")
        self.assertEqual(rows[0]["location"],"")
        self.assertEqual(rows[0]["description"],"")
        self.assertIsNone(rows[0]["date_posted"])
        self.assertNotIn("salary_display",rows[0])

    def test_crossover_links_only_from_individual_heading(self):
        parser = boards._HeadingListJobs()
        parser.feed('<h4><a href="/jobs/5437/trilogy/technical-project-manager">Project Manager</a></h4><a href="/jobs/999/other/other-job">Next job</a>')
        parser.close()
        self.assertEqual(boards._crossover_detail_link(parser.jobs[0],"https://www.crossover.com/jobs"),"https://www.crossover.com/jobs/5437/trilogy/technical-project-manager")
        self.assertIsNone(boards._crossover_detail_link({"heading_links":["https://evil.example/jobs/5437/trilogy/technical-project-manager"]},"https://www.crossover.com/jobs"))

    def test_orange_exact_offer_identity_and_description_only_enrichment(self):
        import json
        import job_search_softgarden as orange
        link = "https://skk.erecruiter.pl/Offer.aspx?oid=42&cfg=public"
        row = {"id":"orange-42","source_url":link,"job_title":"Project Manager","location":"Bucharest, Romania","description":"","_jscc_field_provenance":{"location":"ATS_FIELD"}}
        detail = '<script type="application/ld+json">'+json.dumps({"@type":"JobPosting","title":"Project Manager","description":"Lead delivery.","jobLocation":{"address":{"addressCountry":"US"}}})+'</script>'
        with patch.object(orange.PublicClient,"get",return_value=(link,detail)):
            remaining = orange.enrich_orange_descriptions([row])
        self.assertEqual(remaining,0)
        self.assertEqual(row["description"],"Lead delivery.")
        self.assertEqual(row["location"],"Bucharest, Romania")
        self.assertEqual(row["_jscc_field_provenance"]["description"],"JOB_DETAIL_JSONLD")
        self.assertIsNone(orange._orange_offer_identity("https://evil.example/Offer.aspx?oid=42"))


class ConsolidatedDetailRecoveryTests(unittest.TestCase):

    def test_short_jsonld_description_and_missing_location_are_retained(self):
        import json
        import shared_corpus_repository as corpus
        html = '<script type="application/ld+json">' + json.dumps({
            "@type":"JobPosting","title":"Project Manager","description":"Manage delivery and project risks."}) + '</script>'
        for parse, link in ((boards._luxoft_details,"https://career.luxoft.com/jobs/project-manager-123"),
                            (boards._stripe_details,"https://stripe.com/careers/listing/project-manager/123")):
            row = parse(html,link)
            self.assertEqual(row["description"],"Manage delivery and project risks.")
            self.assertEqual(row["location"],"")
            self.assertEqual(row["description_completeness"],"partial")
            self.assertEqual(corpus.assess_record_quality(row)["verdict"],"INCOMPLETE")
            self.assertIsNotNone(corpus.prepare_posting(row,source_hint="Example"))


    def test_nato_verified_detail_recovery(self):
        import json
        listing = boards.PUBLIC_BOARD_SOURCES["NATO Careers"]["url"]
        link = "https://nato.taleo.net/careersection/2/jobdetail.ftl?job=123&lang=en"
        raw = {"id":"nato:123","job_title":"Project Manager","source_url":link,
               "description":"Project Manager","_jscc_field_provenance":{"description":"LISTING_CARD"}}
        html = '<script type="application/ld+json">' + json.dumps({
            "@type":"JobPosting","title":"Project Manager","description":"Manage delivery and project risks.",
            "jobLocation":{"address":{"addressLocality":"Brussels","addressCountry":"BE"}},
            "datePosted":"2026-11-01"}) + '</script>'
        with patch.object(boards.PublicClient,"get",return_value=(link,html)):
            rows, unresolved = boards.protect_context_records([raw],"NATO Careers","nato_taleo",listing)
        self.assertEqual(unresolved,0)
        self.assertEqual(rows[0]["_jscc_field_provenance"]["description"],"JOB_DETAIL_JSONLD")
        self.assertEqual(rows[0]["id"],"nato:123")

    def test_unscoped_sgi_is_not_allowed_to_publish_context(self):
        spec = boards.PUBLIC_BOARD_SOURCES["Source Group International"]
        row = {"id":"sgi:1","job_title":"Project Manager","description":"Salary EUR 100000",
               "location":"Salary EUR 100000","source_url":spec["url"]}
        with patch.object(boards,"_linked_job_board",return_value=[row]):
            results = boards.collect({"name":"Source Group International"})
        self.assertEqual(len(results),2)
        self.assertEqual(results[0].records[0]["description"],"")
        self.assertEqual(results[0].records[0]["location"],"")


class RiskInventoryRegressionTests(unittest.TestCase):
    def test_all_48_risk_routes_reject_unverified_listing_context(self):
        names = ["Hipo","EuroBrussels","eFinancialCareers","Remote.co","Wellfound","Flexa","No Fluff Jobs","Just Join IT","awork.ro","JustRemote","DailyRemote","PowerToFly","Dynamite Jobs","Torre","Techjobs.be","FlexJobs","SkipTheDrive","Freelancermap","PeoplePerHour","Hubstaff Talent","Altia","Vector Synergy","Serco Europe","Societe Generale","Worldpay / Global Payments","Mantu","Cegeka","Computacenter","SoftServe","EPAM","Eviden","HARMAN","Prohuman","GitHub","RED Global","Salt","Square One Resources","Source Group International","Montreal Associates","Brains Consulting","Next Ventures","Lawrence Harvey","Proactive.IT","W Talent","KEYES / NRB","Trasys International","Thaleria","Fujitsu Belgium"]
        self.assertEqual(len(set(names)),48)
        for name in names:
            with self.subTest(source=name):
                self.assertIn(name,boards.CONTEXT_RISK_SOURCES)
                spec=boards.PUBLIC_BOARD_SOURCES[name]
                raw={"id":"fixture-1","job_title":"Project Manager","company":name,
                     "source_url":spec["url"],"description":"Unverified adjacent card",
                     "location":"Unverified adjacent card","date_posted":"2026-11-01",
                     "remote":True,"countries":["Romania"],"employment_statuses":["contract"]}
                with patch.object(boards.PublicClient,"get") as get:
                    records,unresolved=boards.protect_context_records([raw],name,spec["kind"],spec["url"])
                get.assert_not_called()
                self.assertEqual(unresolved,1)
                self.assertEqual(records[0]["id"],"fixture-1")
                self.assertEqual(records[0]["description"],"")
                self.assertEqual(records[0]["location"],"")
                self.assertIsNone(records[0]["date_posted"])
                self.assertEqual(records[0]["countries"],[])
                self.assertFalse(records[0]["remote"])

    def test_all_48_risk_routes_preserve_verified_detail(self):
        from pathlib import Path
        inventory=Path(__file__).resolve().parents[1]/"docs"/"retrieve-d3-source-dispositions.md"
        names=[line.split("|")[1].strip() for line in inventory.read_text(encoding="utf-8").splitlines() if line.startswith("| ") and "src-" in line]
        self.assertEqual(len(set(names)),48)
        for name in names:
            with self.subTest(source=name):
                spec=boards.PUBLIC_BOARD_SOURCES[name]
                raw={"id":"fixture-2","job_title":"Project Manager","company":"Verified Employer",
                     "source_url":spec["url"],"description":"Verified detail",
                     "_jscc_field_provenance":{"description":"JOB_DETAIL_JSONLD"}}
                records,unresolved=boards.protect_context_records([raw],name,spec["kind"],spec["url"])
                self.assertEqual(unresolved,0)
                self.assertEqual(records,[raw])


class WP6AlternativeReviewTests(unittest.TestCase):
    def test_documented_euro_remote_talent_api_fixture(self):
        import dq01_wp6_adapters as adapter
        from urllib.parse import urlsplit,parse_qs
        self.assertEqual(parse_qs(urlsplit(adapter.euro_remote_talent_query()).query),{"category":["operations-and-project-management"],"country":["ro"],"limit":["30"]})
        row={"id":"remote-example","title":"Project Manager","source":"Euro Remote Talent","url":"https://euroremotetalent.com/remote-jobs/remote-example","posted_at":"2026-12-15T08:00:00Z","added_at":"2026-12-15T09:00:00Z","countries":["RO"],"europe_wide":True,"employment_type":"Contract"}
        def feed(*items):return {"source":"Euro Remote Talent","count":len(items),"jobs":list(items)}
        result=adapter.euro_remote_talent_page(feed(row,row))
        self.assertEqual(len(result["records"]),1)
        self.assertEqual(result["records"][0]["publication_at"],row["posted_at"])
        self.assertEqual(result["records"][0]["eligibility_state"],"UNKNOWN")
        self.assertEqual(result["records"][0]["posting_status"],"UNKNOWN")
        self.assertEqual(result["minimum_fetch_interval_seconds"],3600)
        self.assertEqual(result["attribution"],"Jobs by Euro Remote Talent")
        self.assertFalse(result["coverage_verified"])
        self.assertIsNone(adapter.euro_remote_talent_page(feed({**row,"posted_at":None}))["records"][0]["publication_at"])
        for bad in [feed({**row,"url":"https://evil.example/remote-jobs/a"}),feed({**row,"url":row["url"]+"?token=x"}),feed(row,{**row,"title":"conflict"}),{**feed(row),"count":2}]:
            with self.assertRaises(ValueError):adapter.euro_remote_talent_page(bad)
        self.assertFalse(adapter.euro_remote_talent_page(feed())["coverage_verified"])

    def test_three_new_public_reference_contracts(self):
        import dq01_wp6_adapters as adapter
        for provider,href,expected in [
            ("Etengo","/it-projektsuche/104143/","https://www.etengo.de/it-projektsuche/104143/"),
            ("KeyMan","/en/data-it/senior-nordic-project-manager-hr-erp-workforce-management-wfm-16869/","https://www.keyman.se/en/data-it/senior-nordic-project-manager-hr-erp-workforce-management-wfm-16869/"),
            ("Witted","/projects/flutter-app-developer-6b9304ad","https://witted.com/projects/flutter-app-developer-6b9304ad")]:
            with self.subTest(provider=provider):
                self.assertEqual(adapter.wp6_reference_batch_links(provider,'<a href="'+href+'">Reference</a>')["detail_urls"],[expected])
                with self.assertRaises(ValueError):adapter.wp6_reference_batch_links(provider,'<a href="https://evil.example'+href+'">Reference</a>')

    def test_inventory_all_70_and_original_37_alternative_dispositions(self):
        import json
        from pathlib import Path
        m=json.loads((Path(__file__).resolve().parents[1]/"data"/"dq01-wp6-candidates.json").read_text(encoding="utf-8"))
        self.assertEqual({x["id"] for x in m["candidates"]},set(range(1,71)))
        self.assertEqual(len(m["candidates"]),70)
        reviewed=[x for x in m["candidates"] if "alternative_review" in x]
        self.assertEqual(len(reviewed),37)
        self.assertEqual(sum(bool(x.get("adapter")) for x in m["candidates"]),41)
        for x in m["candidates"]:
            with self.subTest(source=x["name"]):
                self.assertFalse(x["enabled"])
                self.assertFalse(x["operational_readiness"]["activation_authorized"])
                self.assertFalse(x["operational_readiness"]["live_verified"])
                self.assertEqual(x["validation_plan"]["state"],"NOT_READY")
                self.assertTrue(x.get("adapter") or x.get("alternative_review"))



class WP6DispatcherTests(unittest.TestCase):
    def test_denies_before_transport(self):
        import dq01_wp6_dispatch as dispatch
        factory = Mock()
        grant = {"source_id":24,"provider":"Mund Consulting","method":"PUBLIC_HTML",
                 "status":"APPROVED","evidence":"synthetic fixture only"}
        for overrides in ({"environment":"prod"},{"owner_scope":"SHARED"},
                          {"permission_review":{}},{"permission_review":{**grant,"method":"BROWSER"}}):
            args = dict(environment="dev",owner_scope="PRIVATE_OWNER_ONLY",
                        permission_review=grant,client_factory=factory)
            args.update(overrides)
            with self.assertRaises(PermissionError):
                dispatch.dispatch_private_candidate(24,**args)
        with self.assertRaises(ValueError):
            dispatch.dispatch_private_candidate(5,environment="dev",owner_scope="PRIVATE_OWNER_ONLY",
                                                permission_review=grant,client_factory=factory)
        factory.assert_not_called()

    def test_html_dispatch_preserves_unknown_and_failure_evidence(self):
        import dq01_wp6_dispatch as dispatch
        grant = {"source_id":24,"provider":"Mund Consulting","method":"PUBLIC_HTML",
                 "status":"APPROVED","evidence":"synthetic fixture only"}
        with patch.object(dispatch,"collect_public_candidate",return_value={
                "storage":"EPHEMERAL_OWNER_ONLY","records":[{"id":"mund:1","job_title":"PM",
                "source_url":"https://mund-consulting.de/projekt/1","date_posted":"2026-12-15"}],
                "failure_counts":{"DETAIL_FETCH_ERROR":1}}) as collect:
            batch = dispatch.dispatch_private_candidate(24,environment="dev",
                owner_scope="PRIVATE_OWNER_ONLY",permission_review=grant)
        collect.assert_called_once()
        self.assertEqual(batch["source_id"],24)
        self.assertEqual(batch["storage"],"PRIVATE_OWNER_ONLY")
        self.assertEqual(batch["records"][0]["posting_status"],"UNKNOWN")
        self.assertIsNone(batch["records"][0]["publication_at"])
        self.assertEqual(batch["failure_counts"],{"DETAIL_FETCH_ERROR":1})
        self.assertFalse(batch["coverage_verified"])

    def test_api_dispatch_exact_route_and_scope(self):
        import dq01_wp6_dispatch as dispatch
        grant = {"source_id":12,"provider":"Jobgether","method":"PUBLIC_API",
                 "status":"APPROVED","evidence":"synthetic fixture only"}
        expected = {"source_id":12,"storage":"PRIVATE_OWNER_ONLY","records":[]}
        with patch.object(dispatch,"collect_jobgether_private_candidate",return_value=expected) as collect:
            self.assertEqual(dispatch.dispatch_private_candidate(12,environment="dev",
                owner_scope="PRIVATE_OWNER_ONLY",permission_review=grant,
                keyword="project manager",location="europe"),expected)
        collect.assert_called_once_with("project manager","europe",owner_scope="PRIVATE_OWNER_ONLY",
                                        permission_review=grant,client_factory=None)

class WP6PublicationContractTests(unittest.TestCase):
    def test_explicit_utc_normalization(self):
        from dq01_wp6_adapters import explicit_utc_publication
        self.assertEqual(explicit_utc_publication("2026-12-14T09:00:00+02:00"),"2026-12-14T07:00:00.000Z")
        self.assertEqual(explicit_utc_publication("2026-12-14T07:00:00Z"),"2026-12-14T07:00:00.000Z")
        for value in (None,"2026-12-14","2026-12-14T07:00:00","2026-02-30T07:00:00Z","bad"):
            self.assertIsNone(explicit_utc_publication(value))

class WP6AdditionalReferenceTests(unittest.TestCase):
    def test_two_exact_reference_routes_and_no_external_link(self):
        from dq01_wp6_adapters import wp6_reference_batch_links
        for provider,href,host in (
            ("Freelancermap","/project/synthetic-project-manager","https://www.freelancermap.com"),
            ("Work Across","/projects/synthetic-project-manager-123456789a","https://workacross.co")):
            with self.subTest(provider=provider):
                result=wp6_reference_batch_links(provider,f'<a href="{href}">Fixture</a><a href="{href}">Duplicate</a>')
                self.assertEqual(result["detail_urls"],[host+href])
                self.assertFalse(result["coverage_verified"])
                for bad in ("https://evil.example"+href,href+"?token=x",href+"#fragment"):
                    with self.assertRaises(ValueError):
                        wp6_reference_batch_links(provider,f'<a href="{bad}">Bad</a>')

class WP6RemainingSourceContractTests(unittest.TestCase):
    def test_beelance_reference_encoded_slug_and_host_boundary(self):
        from dq01_wp6_adapters import wp6_reference_batch_links
        path="/missions/it-project-manager-waterfall%2C-hybrid-and-agile-2-nv-bridgestone-europe-nv-sa"
        out=wp6_reference_batch_links("Beelance", f'<a href="{path}">Fixture</a><a href="{path}">Duplicate</a>')
        self.assertEqual(out["detail_urls"],["https://beelance.io"+path])
        self.assertFalse(out["coverage_verified"])
        for bad in ("/missions/foo%2fbar",path+"?id=1","https://evil.example"+path,"/register"):
            with self.assertRaises(ValueError):
                wp6_reference_batch_links("Beelance",f'<a href="{bad}">Denied</a>')

    def test_brainville_documented_export_is_offline_only(self):
        from dq01_wp6_adapters import brainville_export_fixture
        row={"id":123,"title":"Project Manager","url":"https://www.brainville.com/Market/RequisitionSearchResult/Details/123",
             "created":"2026-12-16T08:00:00","publicationEndDate":"2027-01-01","allowRemote":"Yes",
             "acceptSubcontractors":True,"accountEmail":"synthetic@example.invalid","text":"not retained"}
        result=brainville_export_fixture({"results":[row,row]})
        self.assertEqual(result["storage"],"OFFLINE_FIXTURE_ONLY")
        self.assertFalse(result["coverage_verified"])
        self.assertEqual(len(result["records"]),1)
        record=result["records"][0]
        self.assertIsNone(record["publication_at"])
        self.assertEqual(record["posting_status"],"UNKNOWN")
        self.assertEqual(record["eligibility_state"],"UNKNOWN")
        self.assertNotIn("accountEmail",record)
        self.assertNotIn("text",record)
        for bad in ({**row,"id":True},{**row,"id":124},{**row,"url":"https://evil.example/Market/RequisitionSearchResult/Details/123"},{**row,"title":"bad\nname"}):
            with self.assertRaises(ValueError):
                brainville_export_fixture({"results":[bad]})
        with self.assertRaises(ValueError):
            brainville_export_fixture({"results":[row,{**row,"title":"conflict"}]})

    def test_remaining_dispositions_have_explicit_gate_and_no_activation(self):
        import json
        from pathlib import Path
        inventory=json.loads((Path(__file__).resolve().parents[1]/"data"/"dq01-wp6-candidates.json").read_text())
        rows=[x for x in inventory["candidates"] if "remaining_route_gate" in x]
        self.assertEqual(len(rows),27)
        self.assertEqual(sum(not x.get("adapter") for x in rows),25)
        for row in rows:
            self.assertTrue(row["remaining_route_gate"]["next_evidence"])
            self.assertFalse(row["enabled"])
            self.assertFalse(row["operational_readiness"]["activation_authorized"])
            self.assertFalse(row["operational_readiness"]["live_verified"])
        brainville=next(x for x in rows if x["id"]==50)
        self.assertEqual(brainville["permission"],"LICENSE_REQUIRED")
        self.assertEqual(brainville["adapter"],"OFFLINE_LICENSED_EXPORT_FIXTURE")

class WP6PrivateAlertContractTests(unittest.TestCase):
    def test_all_seven_routes_have_exact_offline_entitlement(self):
        from dq01_wp6_adapters import PRIVATE_ALERT_ROUTES, private_alert_fixture
        for source_id, provider in PRIVATE_ALERT_ROUTES.items():
            grant={"source_id":source_id,"provider":provider,"method":"OWNER_ALERT_FIXTURE",
                   "status":"SYNTHETIC_ONLY","evidence":"synthetic fixture only",
                   "detail_hosts":["careers.example.invalid"]}
            row={"title":"Project Manager","source_url":"https://careers.example.invalid/jobs/pm",
                 "alert_received_at":"2026-12-16T08:00:00Z"}
            envelope={"source_id":source_id,"records":[row,row]}
            args={"environment":"dev","owner_scope":"PRIVATE_OWNER_ONLY","permission_review":grant}
            with self.subTest(source_id=source_id):
                result=private_alert_fixture(source_id,envelope,**args)
                self.assertEqual(result["storage"],"OFFLINE_FIXTURE_ONLY")
                self.assertEqual(len(result["records"]),1)
                self.assertFalse(result["coverage_verified"])
                record=result["records"][0]
                self.assertIsNone(record["publication_at"])
                self.assertEqual(record["posting_status"],"UNKNOWN")
                self.assertEqual(record["eligibility_state"],"UNKNOWN")
                self.assertNotIn("alert_received_at",record)
                for overrides in ({"environment":"prod"},{"owner_scope":"SHARED"},
                                  {"permission_review":{**grant,"status":"APPROVED"}},
                                  {"permission_review":{**grant,"source_id":999}}):
                    with self.assertRaises(PermissionError):
                        private_alert_fixture(source_id,envelope,**{**args,**overrides})
                for bad in ("https://evil.example/jobs/pm","https://careers.example.invalid/unsubscribe",
                            "https://careers.example.invalid/jobs/pm?token=secret",
                            "https://careers.example.invalid/jobs%2fpm"):
                    with self.assertRaises(ValueError):
                        private_alert_fixture(source_id,{**envelope,"records":[{**row,"source_url":bad}]},**args)
                with self.assertRaises(ValueError):
                    private_alert_fixture(source_id,{**envelope,"records":[{**row,"sender_email":"private@example.invalid"}]},**args)
                with self.assertRaises(ValueError):
                    private_alert_fixture(source_id,{**envelope,"records":[row]*31},**args)

if __name__ == "__main__":
    unittest.main()
