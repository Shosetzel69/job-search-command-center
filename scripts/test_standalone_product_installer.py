import unittest
import json
from gcp.standalone_product_installer import native_plan, validate, seed_payloads

def config():
    return dict(project="portable-dev-123",project_number="123456789012",region="europe-west1",
      bucket="portable-dev-123-runtime-123456789012",registry_name="product",service="api-dev",
      job="search-dev",migration_job="migrate-dev",build_sa="product-build",runtime_sa="product-runtime",
      migration_sa="product-migration",frontend_origin="https://dev.example.com",database_host="db.example.com",
      email_enabled=False,secrets={k:k+":1" for k in ("NILE_DATABASE_URL","NILE_MIGRATION_DATABASE_URL","GOOGLE_CLIENT_ID","ALLOWED_GOOGLE_SUB")})

class StandaloneInstallerTest(unittest.TestCase):
    def test_native_fresh_plan(self):
        c=config()
        p=native_plan(c,"a"*40,"sha256:"+"b"*64,"sha256:"+"c"*64)
        self.assertEqual(p["mode"],"REVIEW_ONLY_NEVER_EXECUTED")
        self.assertNotIn("CLOUD_RUN_JOB",p["job_env"])
        self.assertEqual(p["service_env"]["FRONTEND_ORIGIN"],c["frontend_origin"])
        self.assertEqual(p["service_env"]["JSCC_RUNTIME_BACKEND"],"gcp")
        self.assertIn("--no-allow-unauthenticated",p["create_private_service"])
        self.assertIn("REFUSE"," ".join(p["create_migration_job"]))
        self.assertNotIn("execute",p["create_search_job"])
        self.assertNotIn("NILE_MIGRATION_DATABASE_URL"," ".join(p["create_private_service"]))
        self.assertTrue(all("--if-generation-match=0" in x for x in p["seed_commands"]))
        self.assertNotIn("jscc-shared",json.dumps(p))
    def test_reject_old_and_ambiguous(self):
        for delta in ({"project":"jscc-dev"},{"project_number":"828902654738"},
                      {"bucket":"other-bucket"},{"frontend_origin":"http://dev.example.com"},
                      {"migration_sa":"product-runtime"},{"database_host":"https://db.example.com"}):
            with self.subTest(delta=delta),self.assertRaises(ValueError): validate({**config(),**delta})
        with self.assertRaises(ValueError): native_plan(config(),"a"*40,"sha256:"+"b"*64,None)
        c=config();c["secrets"]["NILE_DATABASE_URL"]="projects/old/secrets/db:latest"
        with self.assertRaises(ValueError): validate(c)
    def test_no_historical_data(self):
        p=seed_payloads({"schema_version":"1.0"},{"sources":[]})
        self.assertEqual(p["applications.json"]["applications"],[])
        self.assertEqual(p["jobs.json"]["jobs"],[])
        self.assertEqual(p["run-history.json"]["runs"],[])
        self.assertEqual(len(p),7)


    def test_build_context_excludes_frontend_tests_and_operator_only_transfer(self):
        from pathlib import Path
        root=Path(__file__).resolve().parents[1]
        m=json.loads((root/"scripts/gcp/standalone_product_sources.json").read_text())
        self.assertFalse(any(p.startswith(("frontend/test/","ops/","config/","ai-github-bridge/",".github/")) for p in m["paths"]))
        self.assertNotIn("command-api/scripts/standalone-data-transfer.mjs",m["paths"])
        self.assertIn("frontend/src/main.jsx",m["paths"])
        self.assertIn("command-api/scripts/db-standalone-bootstrap.mjs",m["paths"])
        self.assertNotIn("COPY frontend/ ./frontend/",(root/"Dockerfile.service").read_text())
