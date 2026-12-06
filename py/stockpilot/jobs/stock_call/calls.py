"""Chance to verdict, and the call's sentences in English and Bengali. The model forecasts; this alone says Buy, Watch, Hold, Weak
or Sell. The lines and the wording are v2's. A call that holds the stock (Trim, a stop reached) needs what the person holds, which
a public Job never sees: the browser adds those from `money`."""
import re

import numpy as np

BUY_AT, WATCH_AT, SELL_AT, SELL_HARD = 0.57, 0.52, 0.40, 0.30
BASE_CASES_MIN = 30  # a base rate on fewer walk-forward cases than this is "limited evidence"
HORIZON_DAYS = 63  # three months of trading days; the only horizon the call shows
MONTH_DAYS = 21
MONTHS = HORIZON_DAYS // MONTH_DAYS

TEXT: dict[str, tuple[str, str]] = {
    "why_buy": ("Our model gives it a {chance} in 100 chance of beating the Nifty over {months} months, above our buy line of {line}.",
                "আমাদের মডেল বলছে {months} মাসে নিফটিকে হারানোর সম্ভাবনা ১০০-তে {chance}, যা আমাদের কেনার রেখা {line}-এর উপরে।"),
    "why_watch": ("Our model gives it a {chance} in 100 chance of beating the Nifty over {months} months, close to our buy line of {line}.",
                  "আমাদের মডেল বলছে {months} মাসে নিফটিকে হারানোর সম্ভাবনা ১০০-তে {chance}, কেনার রেখা {line}-এর কাছাকাছি।"),
    "why_hold": ("Our model gives it a {chance} in 100 chance of beating the Nifty over {months} months, between our sell and buy lines.",
                 "আমাদের মডেল বলছে {months} মাসে নিফটিকে হারানোর সম্ভাবনা ১০০-তে {chance}, বিক্রি ও কেনার রেখার মাঝামাঝি।"),
    "why_weak": ("Our model gives it only a {chance} in 100 chance of beating the Nifty over {months} months, near our sell line of {line}.",
                 "আমাদের মডেল বলছে {months} মাসে নিফটিকে হারানোর সম্ভাবনা ১০০-তে মাত্র {chance}, বিক্রির রেখা {line}-এর কাছাকাছি।"),
    "why_sell": ("Our model gives it only a {chance} in 100 chance of beating the Nifty over {months} months, below our sell line of {line}.",
                 "আমাদের মডেল বলছে {months} মাসে নিফটিকে হারানোর সম্ভাবনা ১০০-তে মাত্র {chance}, বিক্রির রেখা {line}-এর নিচে।"),
    "why_none": ("We do not have enough price history to give a view yet.", "মতামত দেওয়ার মতো দামের ইতিহাস এখনও আমাদের কাছে নেই।"),
    "wrong_range": ("It could still fall to about ₹{low}; our range for {months} months runs from ₹{low} to ₹{high}.",
                    "এটি তবুও প্রায় ₹{low}-এ নামতে পারে; {months} মাসের জন্য আমাদের সীমা ₹{low} থেকে ₹{high}।"),
    "wrong_odds": ("Even a good chance is not sure: about {miss} in 100 times like this, it did not beat the Nifty.",
                   "ভালো সম্ভাবনাও নিশ্চিত নয়: এমন ১০০ বারের মধ্যে প্রায় {miss} বার এটি নিফটিকে হারাতে পারেনি।"),
    "buy_if": ("We would buy if the chance reaches {line} in 100.", "সম্ভাবনা ১০০-তে {line} ছুঁলে আমরা কিনব।"),
    "sell_if": ("Sell at once if it falls to ₹{low}.", "₹{low}-এ নামলে সঙ্গে সঙ্গে বিক্রি করুন।"),
    "could_rise": ("It could rise to about ₹{high}.", "এটি প্রায় ₹{high}-এ উঠতে পারে।"),
    "limited": ("Limited evidence: the past cases behind this are few or have moved.", "প্রমাণ সীমিত: এর পেছনের আগের ঘটনা কম বা বদলে গেছে।"),
}
WHY = {"Buy": ("why_buy", BUY_AT), "Watch": ("why_watch", BUY_AT), "Hold": ("why_hold", BUY_AT), "Weak": ("why_weak", SELL_AT), "Sell": ("why_sell", SELL_AT)}


def verdict(chance: float | None) -> str:
    if chance is None:
        return "No view yet"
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


def _sentences(word: str, chance: float, low: float, high: float, limited: bool) -> list[dict]:
    why, line = WHY[word]
    rupees = {"low": f"{low:,.0f}", "high": f"{high:,.0f}"}
    out = [say(why, chance=round(chance * 100), months=MONTHS, line=round(line * 100)),
           say("wrong_range", months=MONTHS, **rupees), say("wrong_odds", miss=round((1 - chance) * 100)), say("could_rise", **rupees)]
    if word in ("Watch", "Hold", "Weak"):
        out.append(say("buy_if", line=round(BUY_AT * 100)))
    out.append(say("sell_if", **rupees))
    return out + [say("limited")] * limited


ORDER = ["Sell", "Weak", "Hold", "Watch", "Buy"]


def step_levels(price: float, chance: float | None, moves: np.ndarray, curve: np.ndarray) -> tuple[float | None, float | None]:
    """The prices that change our view: (up, down). `curve[k]` is the model's chance with the price at `price * moves[k]` (NaN where it could
    not score). Up is the nearest tried price above where the verdict is better than now, down the nearest below where it is worse; None when
    the verdict is already at that end or no tried price moves it."""
    if chance is None:
        return None, None
    now = ORDER.index(verdict(chance))
    rank = np.array([ORDER.index(verdict(float(c))) if np.isfinite(c) else now for c in curve])
    up = [m for m, r in zip(moves, rank) if m > 1 and r > now]
    down = [m for m, r in zip(moves, rank) if m < 1 and r < now]
    return (round(price * min(up), 2) if up else None), (round(price * max(down), 2) if down else None)


def call_body(symbol: str, as_of: str, chance: float, band: tuple[float, float, float], cases: int, base_rate: float | None,
              limited: bool | None = None, levels: tuple[float | None, float | None] = (None, None)) -> dict:
    """The `call` section of a stock's payload. `band` is the price at the 10th, 50th and 90th percentile after the horizon;
    its edges are the levels (could rise to, sell at once at). `levels` are the prices that move the verdict up and down one step
    (`step_levels`). `cases` is the walk-forward cases behind the base rate."""
    low, likely, high = band
    limited = cases < BASE_CASES_MIN if limited is None else limited
    word = verdict(chance)
    return {"as_of": as_of, "symbol": symbol, "verdict": word, "chance": chance, "horizon_days": HORIZON_DAYS, "months": MONTHS,
            "low": low, "likely": likely, "high": high, "could_rise_to": high, "sell_at_once_at": low,
            "up_at": levels[0], "down_at": levels[1], "base_rate": base_rate, "base_cases": cases, "limited": limited, "sentences": _sentences(word, chance, low, high, limited)}


def no_view(symbol: str, as_of: str) -> dict:
    """A stock the model cannot score (too little history): the verdict says so and nothing else is claimed."""
    return {"as_of": as_of, "symbol": symbol, "verdict": "No view yet", "chance": None, "horizon_days": HORIZON_DAYS, "months": MONTHS,
            "low": None, "likely": None, "high": None, "could_rise_to": None, "sell_at_once_at": None,
            "up_at": None, "down_at": None, "base_rate": None, "base_cases": 0, "limited": False, "sentences": [say("why_none")]}


def check(body: dict) -> str | None:
    """The first reason a call is held back (v2's rule): a view needs a chance of 5% to 95% and a Bengali form on every sentence."""
    if body["verdict"] != "No view yet" and not 0.05 <= body["chance"] <= 0.95:
        return "chance outside 5% to 95%"
    if any(not re.search("[ঀ-৿]", s["bn"]) for s in body["sentences"]):
        return "a sentence has no Bengali"
    return None
