import json
from pathlib import Path
import unittest
from geography_reference import recognize_country, recognize_scope, region_members, remote_geography_decision

FIXTURES = json.loads((Path(__file__).resolve().parents[1] / "shared" / "geography-reference-fixtures.json").read_text(encoding="utf-8"))

class GeographyReferenceTests(unittest.TestCase):
    def test_country_scope_and_membership(self):
        for value, expected in FIXTURES["country"]:
            with self.subTest(country=value):
                self.assertEqual(recognize_country(value), expected)
        for value, expected in FIXTURES["scope"]:
            with self.subTest(scope=value):
                self.assertEqual(recognize_scope(value), expected)
        for region, code, expected in FIXTURES["membership"]:
            with self.subTest(region=region, code=code):
                self.assertEqual(code in region_members(region), expected)

    def test_remote_geography_decisions(self):
        for args, expected in FIXTURES["remote_decisions"]:
            with self.subTest(args=args):
                self.assertEqual(remote_geography_decision(*args), expected)
