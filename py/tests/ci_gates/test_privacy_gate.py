"""The privacy gate allows public market data under py/tests/fixtures/ only; owner data fails everywhere."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools"))
from gates import privacy  # noqa: E402

DENY = ["Zed Quill"]  # an invented owner name, as the CI secret would hold
# A public stock id, a rupee figure, a contact address and a bank account, as public filings print them. They sit in the
# fixtures folder because this test file itself is held to the strict rules.
PUBLIC_LINES = (ROOT / "py/tests/fixtures/privacy/public_lines.txt").read_text().splitlines()


OWNER_AMOUNT = (ROOT / "py/tests/fixtures/privacy/owner_amount.txt").read_text().strip()


def diff_of(path, line):
    return f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n@@ -0,0 +1 @@\n+{line}\n"


def rules(path, line):
    return {f.rule for f in privacy.scan_diff(diff_of(path, line), DENY)}


def test_public_market_data_passes_inside_the_fixtures_folder():
    for line in PUBLIC_LINES:
        assert rules("py/tests/fixtures/real/www.nseindia.in/abc", line) == set(), line
        assert rules("py/tests/fixtures/master/list.csv", line) == set(), line


def test_the_same_lines_fail_anywhere_else():
    for path in ("py/tests/jobs/test_master.py", "web/src/search/search.test.tsx", "docs/notes.md", "py/tests/fixtures_extra/x.json"):
        assert {"isin", "rupee-amount", "email", "account-number"} <= {r for line in PUBLIC_LINES for r in rules(path, line)}, path


def test_an_invented_owner_name_or_amount_fails_outside_the_fixtures_folder():
    assert rules("py/tests/jobs/test_x.py", "holder Zed Quill sold") == {"deny-term"}
    assert rules("py/tests/jobs/test_x.py", OWNER_AMOUNT) == {"rupee-amount"}


def test_an_owner_name_or_pan_still_fails_inside_the_fixtures_folder():
    assert rules("py/tests/fixtures/real/a/b", "holder Zed Quill sold") == {"deny-term"}
    assert rules("py/tests/fixtures/real/a/b", "pan " + "QWERT" + "1234Z") == {"pan"}
