"""One stock's `results` section: its filed quarters (newest first, with the rise or fall on the same quarter a year earlier), the
price-to-earnings figure and the plain sentences in English and Bengali. Only figures from the filings and the day's close appear.

Price-to-earnings is the close over the last four quarters' basic EPS added up. It needs four quarters in a row on one basis
(consolidated or standalone, never a mix) and a profit: a stock that lost money over the year has no price-to-earnings figure."""
from datetime import date
from itertools import pairwise

KEEP = 8  # quarters shown
BN_MONTHS = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"]
EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def _day(d) -> date:
    return d if isinstance(d, date) else date.fromisoformat(d)


def _month_no(d: date) -> int:
    return d.year * 12 + d.month


def _rise(now, before) -> float | None:
    """The change from `before` to `now` in percent; None when there is nothing to compare or `before` was not a profit or sale."""
    return None if now is None or before is None or before <= 0 else (now / before - 1) * 100


def _year_ago(period: date, by_period: dict) -> dict | None:
    try:
        return by_period.get(period.replace(year=period.year - 1))
    except ValueError:
        return None


def _crore(v: float) -> str:
    """Whole crore the Indian way: 3,32,861."""
    digits = f"{v:.0f}"
    if len(digits) <= 3:
        return digits
    head, tail = digits[:-3], digits[-3:]
    groups = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return ",".join([head, *groups, tail]) if head else ",".join([*groups, tail])


def _label(period: date, lang: str) -> str:
    return f"{(BN_MONTHS if lang == 'bn' else EN_MONTHS)[period.month - 1]} {period.year}"


def _quarter_sentences(q: dict) -> list[dict]:
    period = _day(q["period_end"])
    out = []
    for key, fig, rise, en_name, bn_name in (("revenue", q["revenue_cr"], q["revenue_yoy"], "Revenue", "আয়"),
                                              ("profit", q["profit_cr"], q["profit_yoy"], "Profit", "মুনাফা")):
        if fig is None:
            continue
        en, bn = _label(period, "en"), _label(period, "bn")
        if key == "profit" and fig <= 0:
            out.append({"key": key, "en": f"Loss of ₹{_crore(-fig)} crore in the quarter to {en}.", "bn": f"{bn} শেষের ত্রৈমাসিকে ₹{_crore(-fig)} কোটি টাকা লোকসান।"})
            continue
        head_en = f"{en_name} was ₹{_crore(fig)} crore in the quarter to {en}"
        head_bn = f"{bn} শেষের ত্রৈমাসিকে {bn_name} ₹{_crore(fig)} কোটি টাকা"
        if rise is None:
            out.append({"key": key, "en": f"{head_en}.", "bn": f"{head_bn}।"})
            continue
        n = f"{abs(rise):.0f}"
        out.append({"key": key, "en": f"{head_en}, {'up' if rise >= 0 else 'down'} {n}% on the same quarter a year earlier.",
                    "bn": f"{head_bn}, এক বছর আগের একই ত্রৈমাসিকের চেয়ে {n}% {'বেশি' if rise >= 0 else 'কম'}।"})
    return out


def _four_in_a_row(rows: list[dict]) -> list[dict] | None:
    """The newest four quarters when they are consecutive and share the newest one's basis; None otherwise. `rows` is newest first."""
    four = rows[:4]
    if len(four) < 4 or any(r["basis"] != four[0]["basis"] or r["eps"] is None for r in four):
        return None
    months = [_month_no(_day(r["period_end"])) for r in four]
    return four if all(a - b == 3 for a, b in pairwise(months)) else None


def _valuation(rows: list[dict], close: float, price_on: str) -> tuple[dict | None, list[dict]]:
    four = _four_in_a_row(rows)
    if four is None:
        return None, []
    eps = round(sum(r["eps"] for r in four), 2)
    if eps <= 0:
        return None, [{"key": "loss", "en": "The company lost money over the last four quarters, so there is no price-to-earnings figure.",
                       "bn": "কোম্পানি শেষ চার ত্রৈমাসিকে লোকসান করেছে, তাই দাম-আয়ের অনুপাত (P/E) নেই।"}]
    pe = close / eps
    valuation = {"price": close, "price_on": price_on, "eps_ttm": eps, "pe": round(pe, 1), "through": str(_day(four[0]["period_end"]))}
    n = f"{pe:.0f}"
    return valuation, [{"key": "pe",
                        "en": f"The price is {n} times what the company earned per share over the last four quarters (₹{eps:.2f}). Lower means you pay less for each rupee of profit.",
                        "bn": f"শেয়ারের দাম শেষ চার ত্রৈমাসিকে প্রতি শেয়ারে কোম্পানির আয়ের (₹{eps:.2f}) {n} গুণ। অনুপাত যত কম, প্রতি টাকা মুনাফার জন্য তত কম দিতে হয়।"}]


def build(rows: list[dict], *, close: float, price_on: str, as_of: str, symbol: str) -> dict | None:
    """The section from one stock's `results` rows; None when it has none. A stock files one basis for a quarter, so `rows` hold
    at most one row a period."""
    if not rows:
        return None
    newest_first = sorted(rows, key=lambda r: str(r["period_end"]), reverse=True)
    by_period = {_day(r["period_end"]): r for r in newest_first}
    quarters = []
    for r in newest_first[:KEEP]:
        before = _year_ago(_day(r["period_end"]), by_period)
        same = before is not None and before["basis"] == r["basis"]
        quarters.append({"period_end": str(_day(r["period_end"])), "filed_on": str(_day(r["filed_on"])), "basis": r["basis"],
                         "revenue_cr": r["revenue_cr"], "revenue_yoy": _round(_rise(r["revenue_cr"], before["revenue_cr"])) if same else None,
                         "profit_cr": r["profit_cr"], "profit_yoy": _round(_rise(r["profit_cr"], before["profit_cr"])) if same else None, "eps": r["eps"]})
    valuation, pe_sentence = _valuation(newest_first, close, price_on)
    return {"as_of": as_of, "symbol": symbol, "quarters": quarters, "valuation": valuation,
            "sentences": _quarter_sentences(quarters[0]) + pe_sentence}


def _round(x: float | None) -> float | None:
    return None if x is None else round(x, 1)
