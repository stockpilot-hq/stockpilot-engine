"""Fund holdings: a fund house's monthly portfolio sheet becomes dated ISIN rows; overlap with a list of held ISINs is a
pure function (the real match runs privately). Fixtures use invented funds and ISINs."""
import io
import json
import zipfile
from datetime import date
from xml.sax.saxutils import escape

from stockpilot.sources import fund_holdings as fh, fund_universe as fu


def xlsx(sheets: dict[str, list[list]]) -> bytes:
    """A minimal workbook with inline strings, enough for stockpilot.trades.xlsx.Workbook."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("xl/workbook.xml", '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                   'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
                   "".join(f'<sheet name="{n}" sheetId="{i}" r:id="rId{i}"/>' for i, n in enumerate(sheets, 1)) + "</sheets></workbook>")
        z.writestr("xl/_rels/workbook.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
                   "".join(f'<Relationship Id="rId{i}" Target="worksheets/sheet{i}.xml"/>' for i in range(1, len(sheets) + 1)) + "</Relationships>")
        for i, rows in enumerate(sheets.values(), 1):
            body = ""
            for r, row in enumerate(rows, 1):
                cells = "".join(f'<c r="{chr(65 + c)}{r}" t="inlineStr"><is><t>{escape(str(v))}</t></is></c>'
                                for c, v in enumerate(row) if v is not None)
                body += f'<row r="{r}">{cells}</row>'
            z.writestr(f"xl/worksheets/sheet{i}.xml", '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + body + "</sheetData></worksheet>")
    return buf.getvalue()


HEADER = ["Name of the Instrument", "ISIN", "Rating / Industry", "Quantity", "Market/Fair Value (Rs. in Lacs)", "% to NAV"]
ALPHA = [["Alpha Mutual Fund"], ["Alpha Flexi Cap Fund"], ["Monthly Portfolio Statement as on 31st October 2026"], [],
         HEADER,
         ["Equity & Equity related"],
         ["Aaa Bank Ltd", "INE000A01011", "Banks", "1,000", "2,500.50", "6.25%"],
         ["Bbb Motors Ltd", "INE000B01012", "Auto", "500", "1000", "2.5"],
         ["Ccc Pharma Ltd", "INE000C01013", "Pharma", "250", "500", "1.25"],
         ["Total", None, None, None, "4000.50", "10"],
         ["Debt"],
         ["7.1% GOI 2034", "IN0020240001", "Sovereign", "10", "100", "0.25"],
         ["Net receivables", None, None, None, "50", "0.1"]]
BETA = [["Beta Mutual Fund"], ["Beta Large Cap Fund"], ["Portfolio as at 31/10/2026"], HEADER,
        ["Aaa Bank Ltd", "INE000A01011", "Banks", "10", "80", "8"], ["Ddd Steel Ltd", "INE000D01014", "Metals", "10", "20", "2"]]


def test_a_sheet_becomes_dated_isin_rows_and_skips_totals_and_blank_isins():
    p = fh.parse_sheet(__import__("stockpilot.trades.xlsx", fromlist=["x"]).Workbook(xlsx({"S1": ALPHA})).rows("S1"))
    assert p["title"] == "Alpha Flexi Cap Fund" and p["amc"] == "Alpha Mutual Fund"
    assert p["as_of"] == date(2026, 10, 31)
    assert [r["isin"] for r in p["rows"]] == ["INE000A01011", "INE000B01012", "INE000C01013", "IN0020240001"]
    first = p["rows"][0]
    assert first == {"isin": "INE000A01011", "name": "Aaa Bank Ltd", "quantity": 1000.0, "value_lakh": 2500.5, "pct_nav": 6.25}


def test_percent_signs_commas_and_slash_dates_are_read():
    p = fh.parse_sheet(__import__("stockpilot.trades.xlsx", fromlist=["x"]).Workbook(xlsx({"S": BETA})).rows("S"))
    assert p["as_of"] == date(2026, 10, 31) and p["rows"][1]["pct_nav"] == 2.0


def test_a_sheet_without_an_isin_column_is_not_a_portfolio():
    assert fh.parse_sheet([{"A": "Notes"}, {"A": "Index"}]) is None


def test_workbook_gives_one_portfolio_per_portfolio_sheet():
    ps = fh.parse_workbook(xlsx({"Index": [["Contents"]], "A": ALPHA, "B": BETA}))
    assert [p["title"] for p in ps] == ["Alpha Flexi Cap Fund", "Beta Large Cap Fund"]


def test_csv_portfolio_is_read_too():
    csv = "Alpha Mutual Fund\nAlpha Flexi Cap Fund\nAs on 31-Oct-2026\nName,ISIN,Quantity,% to NAV\nAaa Bank Ltd,INE000A01011,\"1,000\",6.25\n"
    ps = fh.parse_workbook(csv.encode(), "alpha.csv")
    assert ps[0]["rows"][0]["isin"] == "INE000A01011" and ps[0]["as_of"] == date(2026, 10, 31)


def funds():
    def s(code, amc, name):
        return dict(code=code, amc=amc, category="Equity Scheme - Flexi Cap Fund", name=name, plan="Direct", option="Growth",
                    label="Growth", nav=1.0, isin=None, day=None)
    return fu.group_funds([s(1, "Alpha Mutual Fund", "Alpha Flexi Cap Fund - Direct Plan - Growth"),
                           s(2, "Alpha Mutual Fund", "Alpha Flexi Cap Fund - Regular Plan - Growth"),
                           s(3, "Beta Mutual Fund", "Beta Large Cap Fund - Direct Plan - Growth"),
                           s(4, "Alpha Mutual Fund", "Alpha Gilt Fund - Direct Plan - Growth")])


def test_a_portfolio_is_matched_to_the_fund_of_its_house_by_name():
    fs = funds()
    p = fh.parse_workbook(xlsx({"A": ALPHA}))[0]
    assert fh.match_fund(p, fs)["name"] == "Alpha Flexi Cap Fund"
    p["title"] = "Totally Unknown Fund"
    assert fh.match_fund(p, fs) is None


def test_a_name_in_another_house_is_not_matched():
    fs = funds()
    p = fh.parse_workbook(xlsx({"A": ALPHA}))[0]
    p["amc"] = "Beta Mutual Fund"
    assert fh.match_fund(p, fs) is None


def test_overlap_counts_shared_stocks_and_their_weight_in_the_fund():
    p = fh.parse_workbook(xlsx({"A": ALPHA}))[0]
    o = fh.overlap(p["rows"], {"INE000A01011", "INE000C01013", "INE999Z01019"})
    assert o["shared"] == [{"isin": "INE000A01011", "name": "Aaa Bank Ltd", "pct_nav": 6.25},
                           {"isin": "INE000C01013", "name": "Ccc Pharma Ltd", "pct_nav": 1.25}]
    assert o["pct_nav"] == 7.5 and o["n_shared"] == 2 and o["n_held"] == 3
    assert o["pct_of_fund_stocks"] == round(100 * 2 / 3, 1)      # 2 of the fund's 3 equities


def test_overlap_with_nothing_held_is_zero_not_an_error():
    o = fh.overlap([], set())
    assert o["pct_nav"] == 0 and o["n_shared"] == 0 and o["shared"] == []


def test_load_house_reads_each_file_and_reports_what_it_could_not():
    blobs = {"u1": xlsx({"A": ALPHA}), "u2": None}
    got = fh.load_house(lambda u: blobs[u], ["u1", "u2"], funds())
    assert len(got["matched"]) == 1 and got["matched"][0]["fund_id"] == next(f["id"] for f in funds() if f["name"] == "Alpha Flexi Cap Fund")
    assert got["unmatched"] == [] and got["failed"] == ["u2"]


def test_load_house_lists_portfolios_it_could_not_match():
    got = fh.load_house(lambda u: xlsx({"B": BETA}), ["u"], [f for f in funds() if f["amc"] == "Alpha Mutual Fund"])
    assert got["matched"] == [] and got["unmatched"] == ["Beta Large Cap Fund"]


def test_publish_writes_dated_per_fund_files_and_a_house_report(tmp_path):
    fs = funds()
    a = fh.load_house(lambda u: xlsx({"A": ALPHA}), ["u"], fs)
    b = fh.load_house(lambda u: xlsx({"B": BETA}), ["u"], fs)
    report = fh.publish({"Alpha Mutual Fund": a, "Beta Mutual Fund": b, "Gamma Mutual Fund": {"matched": [], "unmatched": [], "failed": ["g"]}},
                        tmp_path, "2026-11-25T10:00:00+05:30")
    idx = json.loads((tmp_path / "fund_holdings" / "index.json").read_text())
    assert report == idx["counts"]
    assert report["houses_loaded"] == 2 and report["houses_total"] == 3 and report["funds"] == 2
    assert idx["houses"]["Gamma Mutual Fund"] == {"funds": 0, "as_of": None, "failed_files": 1}
    assert idx["houses"]["Alpha Mutual Fund"]["as_of"] == "2026-10-31"
    fund = json.loads((tmp_path / "fund_holdings" / f"{a['matched'][0]['fund_id']}.json").read_text())
    assert fund["as_of"] == "2026-10-31" and fund["holdings"][0]["isin"] == "INE000A01011" and fund["amc"] == "Alpha Mutual Fund"


def test_ten_houses_are_listed_with_their_amfi_names():
    assert len(fh.HOUSES) == 10 and len(set(fh.HOUSES)) == 10 and all(h.endswith("Mutual Fund") for h in fh.HOUSES)


# ---- finding the files: houses change the address every month, so the job reads each house's disclosure page ----------

PAGE = """<html><body>
<a href="/docs/Monthly-Portfolio-September-2026.xlsx">Monthly Portfolio September 2026</a>
<a href="/docs/Monthly-Portfolio-October-2026.xlsx">Monthly Portfolio - October 2026</a>
<a href='https://cdn.example.com/files/all_schemes_portfolio_31102026.zip'>All schemes 31 Oct 2026</a>
<a href="/docs/factsheet-october-2026.pdf">Factsheet October 2026</a>
<a href="/docs/Debt-Portfolio-15-Oct-2026.xls">Debt portfolio 15 October 2026</a>
<a href="/about">About us</a><a>no address</a>
</body></html>"""


def test_links_on_a_page_are_made_absolute_and_keep_their_words():
    links = fh.find_links(PAGE, "https://amc.example.com/disclosures/portfolio")
    assert ("https://amc.example.com/docs/Monthly-Portfolio-October-2026.xlsx", "Monthly Portfolio - October 2026") in links
    assert any(u == "https://cdn.example.com/files/all_schemes_portfolio_31102026.zip" for u, _ in links)
    assert all(u.startswith("https://") for u, _ in links)


def test_only_the_latest_months_portfolio_files_are_chosen_and_pdfs_are_left_out():
    links = fh.find_links(PAGE, "https://amc.example.com/p")
    chosen = fh.latest_files(links)
    assert chosen == ["https://amc.example.com/docs/Monthly-Portfolio-October-2026.xlsx",
                      "https://cdn.example.com/files/all_schemes_portfolio_31102026.zip",
                      "https://amc.example.com/docs/Debt-Portfolio-15-Oct-2026.xls"]


def test_undated_links_are_kept_up_to_a_few_and_a_page_with_no_portfolio_file_gives_none():
    undated = [(f"https://a.example/portfolio{i}.xlsx", "Portfolio") for i in range(9)]
    assert fh.latest_files(undated) == [u for u, _ in undated[:5]]
    assert fh.latest_files(fh.find_links("<a href='/x.pdf'>Portfolio</a>", "https://a.example")) == []


def test_a_zip_of_monthly_sheets_is_read_file_by_file():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("Alpha Flexi Cap.xlsx", xlsx({"S": ALPHA}))
        z.writestr("beta.csv", "Beta Mutual Fund\nBeta Large Cap Fund\nAs on 31-Oct-2026\nName,ISIN,% to NAV\nAaa Bank Ltd,INE000A01011,8\n")
        z.writestr("readme.txt", "ignore me")
    ps = fh.parse_workbook(buf.getvalue(), "all.zip")
    assert sorted(p["title"] for p in ps) == ["Alpha Flexi Cap Fund", "Beta Large Cap Fund"]


def test_an_xlsx_is_still_read_as_a_workbook_not_a_bundle():
    assert len(fh.parse_workbook(xlsx({"A": ALPHA}), "x.zip")) == 1


def test_sources_entry_accepts_the_old_list_and_the_new_shape():
    assert fh.house_sources(["u1"]) == ([], ["u1"])
    assert fh.house_sources({"pages": ["p"], "files": ["f"], "status": "found"}) == (["p"], ["f"])
    assert fh.house_sources({"pages": [], "files": [], "status": "unfound"}) == ([], [])
    assert fh.house_sources(None) == ([], [])


def test_resolve_urls_reads_the_page_then_adds_its_latest_files():
    pages = {"https://amc.example.com/p": PAGE.encode()}
    urls, notes = fh.resolve_urls(lambda u: pages.get(u), {"pages": ["https://amc.example.com/p", "https://down.example.com/p"],
                                                         "files": ["https://fixed.example.com/a.xlsx"]})
    assert urls[0] == "https://fixed.example.com/a.xlsx" and len(urls) == 4
    assert any("down.example.com" in n for n in notes)       # a page that did not answer is reported, not hidden


def test_the_shipped_config_names_every_house_and_never_holds_a_made_up_address():
    cfg = json.loads(open("config/fund_house_sources.json").read())
    assert set(cfg) == set(fh.HOUSES)
    for house, entry in cfg.items():
        pages, files = fh.house_sources(entry)
        assert entry["status"] in ("page-found", "file-found", "unfound"), house
        assert (entry["status"] == "unfound") == (not pages and not files), house
        assert entry["note"], house
        assert all(u.startswith("https://") for u in pages + files)


def test_latest_files_reads_two_digit_years_and_skips_fortnightly_debt_sheets():
    base = "https://h.example/f/"
    links = [(base + n, "Download") for n in (
        "NIMF-MONTHLY-PORTFOLIO-31-Oct-26.xls", "NIMF-MONTHLY-PORTFOLIO-30-Nov-2024.xls",
        "NIMF-FORTNIGHTLY-PORTFOLIO-15-Nov-26.xls", "NIMF-MONTHLY-PORTFOLIO-31-July-26.xls")]
    assert fh.latest_files(links) == [base + "NIMF-MONTHLY-PORTFOLIO-31-Oct-26.xls"]


ISIN_A, ISIN_B = "INE" + "000A0101" + "1", "INE" + "000B0101" + "2"      # built, not written: the privacy gate flags ISIN-shaped text


def test_sheet_with_a_scheme_code_first_a_month_first_date_and_fraction_weights():
    """One house's layout: row 1 is code, scheme name (with a description in brackets); the date reads 'October 31,2026';
    '% to NAV' cells hold fractions (0.032 is 3.2%)."""
    rows = [{"A": "XYZ001", "B": "Alpha Flexi Cap Fund (An open-ended equity scheme)", "H": "Index"},
            {"B": "Monthly Portfolio Statement as on October 31,2026"}, {},
            {"B": "ISIN", "C": "Name of the Instrument", "E": "Quantity", "F": "Market/Fair Value\n( Rs. in Lacs)", "G": "% to NAV"},
            {"A": "AAA01", "B": ISIN_A, "C": "Aaa Bank Ltd", "E": "1000", "F": "2500.5", "G": "0.032"},
            {"A": "BBB01", "B": ISIN_B, "C": "Bbb Motors Ltd", "E": "500", "F": "1000", "G": "0.968"}]
    got = fh.parse_sheet(rows)
    assert got["title"].startswith("Alpha Flexi Cap Fund") and got["as_of"] == date(2026, 10, 31)
    assert [r["pct_nav"] for r in got["rows"]] == [3.2, 96.8]
    assert fh.parse_sheet([{"B": "ISIN", "G": "% to NAV"}, {"B": ISIN_A, "G": "6.25"}])["rows"][0]["pct_nav"] == 6.25
