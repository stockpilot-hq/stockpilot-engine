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
    for path in ("py/stockpilot/jobs/master.py", "web/src/search/search.tsx", "docs/notes.md", "py/tests/fixtures_extra/x.json", "py/tests/helpers.py"):
        assert {"isin", "rupee-amount", "email", "account-number"} <= {r for line in PUBLIC_LINES for r in rules(path, line)}, path


def test_an_invented_owner_name_or_amount_fails_outside_the_fixtures_folder():
    assert rules("py/tests/jobs/test_x.py", "holder Zed Quill sold") == {"deny-term"}
    assert rules("py/stockpilot/jobs/x.py", OWNER_AMOUNT) == {"rupee-amount"}


def test_an_owner_name_or_pan_still_fails_inside_the_fixtures_folder():
    assert rules("py/tests/fixtures/real/a/b", "holder Zed Quill sold") == {"deny-term"}
    assert rules("py/tests/fixtures/real/a/b", "pan " + "QWERT" + "1234Z") == {"pan"}


# ---- owner's change of 5 Dec 2026: INE000 placeholder ISINs everywhere, rupee figures in test files and the e2e checks ----

TEST_FILES = ("py/tests/jobs/test_stock_call.py", "api/src/today/today.test.ts", "web/src/panes/stock/stock.test.tsx",
              "money/src/callline/holdcalls.test.ts", "tools/e2e/checks.json")
NOT_TEST_FILES = ("py/stockpilot/jobs/x.py", "web/src/panes/stock/stock.tsx", "docs/notes.md", "py/tests/helpers.py", "tools/e2e/other.json",
                  "tools/e2e/checks.json.bak", "py/tests/jobs/test_x.py.txt", "api/src/today.test.ts.md")
REAL_ISIN_LINE, EMAIL_LINE, ACCOUNT_LINE = PUBLIC_LINES[0], PUBLIC_LINES[2], PUBLIC_LINES[3]


def test_a_placeholder_isin_starting_ine000_passes_everywhere():
    for path in TEST_FILES + NOT_TEST_FILES:
        assert rules(path, 'isin: "INE000A01010",') == set(), path
    assert privacy.scan_text("title", "fix INE000A01010", DENY) == [] and privacy.scan_text("body", "INE000A01010", DENY) == []


def test_a_real_looking_isin_still_fails_everywhere_outside_the_fixtures_folder():
    for path in TEST_FILES + NOT_TEST_FILES:
        assert rules(path, REAL_ISIN_LINE) == {"isin"}, path
    assert rules("py/stockpilot/jobs/x.py", 'isin: "INE00' + '1A01010", "INE000A01010"') == {"isin"}  # one real shape among placeholders


def test_a_rupee_amount_passes_in_test_files_and_the_e2e_checks_only():
    for path in TEST_FILES:
        assert rules(path, "Sell at once if it falls to ₹1,200.") == set(), path
        assert rules(path, "price Rs. 1,336 and INR 2,500") == set(), path
    for path in NOT_TEST_FILES:
        assert rules(path, "Sell at once if it falls to ₹1,200.") == {"rupee-amount"}, path
    assert {f.rule for f in privacy.scan_text("body", "₹1,200", DENY)} == {"rupee-amount"}
    assert {f.rule for f in privacy.scan_text("title", "₹1,200", DENY)} == {"rupee-amount"}


def test_every_other_rule_stays_on_in_test_files_and_the_e2e_checks():
    for path in TEST_FILES:
        assert rules(path, "holder Zed Quill sold") == {"deny-term"}, path
        assert rules(path, "pan " + "QWERT" + "1234Z") == {"pan"}, path
        assert rules(path, EMAIL_LINE) == {"email"}, path
        assert rules(path, ACCOUNT_LINE) == {"account-number"}, path
        assert rules(path, "holder Zed Quill sold ₹1,200 INE000A01010") == {"deny-term"}, path
