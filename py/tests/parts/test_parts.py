import json
import zlib

from stockpilot.parts import LAYOUT, PART_BYTES, build_parts, slice_of


def size(body):
    return len(json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode())


def test_slice_is_crc32_of_symbol():
    assert slice_of("TCS", 8) == zlib.crc32(b"TCS") % 8
    assert slice_of("M&M", 3) == zlib.crc32(b"M&M") % 3


def test_small_dataset_is_one_all_part_and_meta():
    rows = [{"id": "b", "x": 1}, {"id": "a", "x": 2}]
    parts = build_parts("calendar", rows, as_of="2026-11-29")
    assert set(parts) == {"meta", "all"}
    assert [r["id"] for r in parts["all"]["rows"]] == ["a", "b"]
    assert parts["meta"] == {"n": 1, "rows": 2, "as_of": "2026-11-29", "parts": ["all"]}


def test_all_part_splits_when_too_big():
    rows = [{"id": f"{i:05d}", "pad": "x" * 1000} for i in range(500)]
    parts = build_parts("calendar", rows, as_of="d")
    names = parts["meta"]["parts"]
    assert names[0] == "all" and names[1] == "all1" and len(names) > 2
    assert all(size(parts[n]) <= PART_BYTES for n in names)
    assert sum(len(parts[n]["rows"]) for n in names) == 500


def test_stock_dataset_slices_by_symbol_and_every_part_fits():
    rows = [{"id": f"NSE:S{i}", "symbol": f"S{i}", "exchange": "NSE", "pad": "y" * 400} for i in range(3000)]
    parts = build_parts("facts", rows, as_of="d")
    n = parts["meta"]["n"]
    assert n > 1 and parts["meta"]["rows"] == 3000
    assert size(parts["s0000"]) <= PART_BYTES
    for name, body in parts.items():
        if name == "meta":
            continue
        k = int(name[1:])
        assert all(slice_of(r["symbol"], n) == k for r in body["rows"])
        assert [r["symbol"] for r in body["rows"]] == sorted(r["symbol"] for r in body["rows"])
    # every slice exists, even an empty one, so a reader never meets a gap
    assert {f"s{k:04d}" for k in range(n)} <= set(parts)


def test_funds_list_has_no_heavy_field_and_it_is_in_detail_slices_by_id():
    rows = [{"id": f"f{i:04d}", "name": f"Fund {i}", "navs_json": "z" * 6000} for i in range(300)]
    parts = build_parts("funds", rows, as_of="d")
    meta = parts["meta"]
    lists = [n for n in meta["parts"] if n.startswith("all")]
    assert lists and all("navs_json" not in r for n in lists for r in parts[n]["rows"])
    assert sum(len(parts[n]["rows"]) for n in lists) == 300
    n = meta["n"]
    assert n > 1
    for k in range(n):  # every slice exists; a row sits in the slice of crc32(id) % n
        body = parts[f"d{k:04d}"]
        assert size(body) <= PART_BYTES
        assert all(slice_of(r["id"], n) == k and set(r) == {"id", "navs_json"} for r in body["rows"])
    assert sum(len(parts[f"d{k:04d}"]["rows"]) for k in range(n)) == 300


def test_fund_holdings_keep_holdings_in_detail_slices():
    rows = [{"id": f"h{i}", "name": f"H{i}", "holdings_json": "[]"} for i in range(5)]
    parts = build_parts("fund_holdings", rows, as_of="d")
    assert "holdings_json" not in parts["all"]["rows"][0]
    assert parts["d0000"]["rows"][0]["holdings_json"] == "[]"


def test_layout_names_the_in_scope_datasets():
    for d in ("calendar", "funds", "fund_calls", "fund_holdings", "market", "lists", "facts", "universe", "screen"):
        assert d in LAYOUT


def test_unknown_dataset_has_no_parts():
    assert build_parts("dividends", [{"id": "1"}], as_of="d") is None


def test_universe_also_writes_the_search_index_in_a_few_parts():
    rows = [{"id": f"NSE:S{i}", "symbol": f"S{i}", "exchange": "NSE", "segment": "EQ", "name": f"Name {i}", "isin": "x", "aliases": "", "status": "listed"}
            for i in range(2000)]
    parts = build_parts("universe", rows, as_of="d")
    idx = [n for n in parts if n.startswith("idx")]
    assert idx and len(idx) < 10 and all(size(parts[n]) <= PART_BYTES for n in idx)
    assert sum(len(parts[n]["rows"]) for n in idx) == 2000
    assert set(parts["idx0000"]["rows"][0]) == {"symbol", "name", "exchange", "segment", "aliases", "status"}
    assert set(idx) <= set(parts["meta"]["parts"])


def test_a_row_too_big_for_any_part_is_an_error_not_a_loop():
    import pytest
    with pytest.raises(ValueError, match="alone is over"):
        build_parts("facts", [{"symbol": "BIG", "exchange": "NSE", "x": "y" * (PART_BYTES + 10)}], as_of="d")
    with pytest.raises(ValueError, match="no symbol"):
        build_parts("screen", [{"exchange": "NSE"}], as_of="d")


def test_news_items_are_one_part_that_holds_90_days_of_items():
    from stockpilot.parts import build_parts
    rows = [{"id": f"g{i:04d}", "link": "https://example.com/" + "x" * 80, "title": "t" * 100, "source": "Mint",
             "published_at": "2026-11-28T09:00:00+05:30", "source_count": 1, "weight": 2} for i in range(500)]
    parts = build_parts("news_items", rows, "2026-11-28")
    assert sorted(parts) == ["all", "meta"] and len(parts["all"]["rows"]) == 500
