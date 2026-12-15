"""Chance to verdict, and the call's sentences in English and Bengali. The model forecasts; this alone says Buy, Watch, Hold, Weak
or Sell. The lines and the wording are v2's. A call that holds the stock (Trim, a stop reached) needs what the person holds, which
a public Job never sees: the browser adds those from `money`."""
import re

from stockpilot.contract_generated import NO_VIEW

BUY_AT, WATCH_AT, SELL_AT, SELL_HARD = 0.57, 0.52, 0.40, 0.30
BASE_CASES_MIN = 30  # a base rate on fewer walk-forward cases than this is "limited evidence"
HORIZON_DAYS = 63  # three months of trading days; the only horizon the call shows
MONTH_DAYS = 21
MONTHS = HORIZON_DAYS // MONTH_DAYS

TEXT: dict[str, tuple[str, str]] = {
    "why_buy": ("Our forecast gives it a {chance} in 100 chance of beating the Nifty over {months} months, above our buy line of {line}.",
                "আমাদের পূর্বাভাস বলছে {months} মাসে নিফটিকে হারানোর সম্ভাবনা ১০০-তে {chance}, যা আমাদের কেনার রেখা {line}-এর উপরে।"),
    "why_watch": ("Our forecast gives it a {chance} in 100 chance of beating the Nifty over {months} months, close to our buy line of {line}.",
                  "আমাদের পূর্বাভাস বলছে {months} মাসে নিফটিকে হারানোর সম্ভাবনা ১০০-তে {chance}, কেনার রেখা {line}-এর কাছাকাছি।"),
    "why_hold": ("Our forecast gives it a {chance} in 100 chance of beating the Nifty over {months} months, between our sell and buy lines.",
                 "আমাদের পূর্বাভাস বলছে {months} মাসে নিফটিকে হারানোর সম্ভাবনা ১০০-তে {chance}, বিক্রি ও কেনার রেখার মাঝামাঝি।"),
    "why_weak": ("Our forecast gives it only a {chance} in 100 chance of beating the Nifty over {months} months, near our sell line of {line}.",
                 "আমাদের পূর্বাভাস বলছে {months} মাসে নিফটিকে হারানোর সম্ভাবনা ১০০-তে মাত্র {chance}, বিক্রির রেখা {line}-এর কাছাকাছি।"),
    "why_sell": ("Our forecast gives it only a {chance} in 100 chance of beating the Nifty over {months} months, below our sell line of {line}.",
                 "আমাদের পূর্বাভাস বলছে {months} মাসে নিফটিকে হারানোর সম্ভাবনা ১০০-তে মাত্র {chance}, বিক্রির রেখা {line}-এর নিচে।"),
    "why_none": ("We do not have enough price history to give a view yet.", "মতামত দেওয়ার মতো দামের ইতিহাস এখনও আমাদের কাছে নেই।"),
    "why_thin": ("Too thinly traded to forecast.", "খুব কম লেনদেন হয়, তাই পূর্বাভাস দেওয়া যায় না।"),
    "buy_if": ("We would buy if the chance reaches {line} in 100.", "সম্ভাবনা ১০০-তে {line} ছুঁলে আমরা কিনব।"),
    "limited": ("Limited evidence: the past cases behind this are few or have moved.", "প্রমাণ সীমিত: এর পেছনের আগের ঘটনা কম বা বদলে গেছে।"),
}
WHY = {"Buy": ("why_buy", BUY_AT), "Watch": ("why_watch", BUY_AT), "Hold": ("why_hold", BUY_AT), "Weak": ("why_weak", SELL_AT), "Sell": ("why_sell", SELL_AT)}


def verdict(chance: float | None) -> str:
    if chance is None:
        return NO_VIEW
    if chance >= BUY_AT:
        return "Buy"
    if chance >= WATCH_AT:
        return "Watch"
    if chance > SELL_AT:
        return "Hold"
    if chance > SELL_HARD:
        return "Weak"
    return "Sell"


def say(key: str, **values) -> dict:
    en, bn = TEXT[key]
    return {"key": key, "en": en.format(**values), "bn": bn.format(**values)}


def _sentences(word: str, chance: float, limited: bool) -> list[dict]:
    why, line = WHY[word]
    out = [say(why, chance=round(chance * 100), months=MONTHS, line=round(line * 100))]
    if word in ("Watch", "Hold", "Weak"):
        out.append(say("buy_if", line=round(BUY_AT * 100)))
    return out + [say("limited")] * limited


def call_body(symbol: str, as_of: str, chance: float | None, score: float | None, contributions: dict[str, float], facts: dict[str, float | None],
              cases: int, base_rate: float | None, thin: bool = False) -> dict:
    """The `call` section of a stock's payload, from the Forecast's row. No price range and no levels: the Forecast says no price. `cases` is the
    out-of-sample cases behind the base rate. A stock with no chance says why (too thin to forecast, or no view yet) and nothing else."""
    word = verdict(chance)
    limited = chance is not None and cases < BASE_CASES_MIN
    sentences = _sentences(word, chance, limited) if chance is not None else [say("why_thin" if thin else "why_none")]
    return {"as_of": as_of, "symbol": symbol, "verdict": word, "chance": chance, "horizon_days": HORIZON_DAYS, "months": MONTHS,
            "low": None, "likely": None, "high": None, "could_rise_to": None, "sell_at_once_at": None, "up_at": None, "down_at": None,
            "base_rate": base_rate if chance is not None else None, "base_cases": cases if chance is not None else 0, "limited": limited, "sentences": sentences,
            "score": score, "thin": thin, "contributions": contributions, "facts": facts}


def check(body: dict) -> str | None:
    """The first reason a call is held back: a view needs a chance of 5% to 95% and a Bengali form on every sentence."""
    if body["verdict"] != NO_VIEW and not 0.05 <= body["chance"] <= 0.95:
        return "chance outside 5% to 95%"
    if any(not re.search("[ঀ-৿]", s["bn"]) for s in body["sentences"]):
        return "a sentence has no Bengali"
    return None
