"""Which listed stocks a headline names, by name or symbol, against the master list. Pure; no model.
A name matches as whole words, ignoring case and a trailing "Limited" (and "Company" or "Corporation" when what is left is a
name of its own). A symbol matches only as an upper-case word of the headline. Only main-board stocks still listed are
tagged: not SME or trade-for-trade boards, not delisted stocks, not funds. Where one matched name sits inside a longer
matched name, only the longer counts ("Tata Motors Passenger Vehicles" is not also "Tata Motors")."""
import re
from dataclasses import dataclass

MIN_NAME = 5  # characters; a shorter name ("ITC", "LT") is matched by its symbol only
DROPPED = {"ltd", "limited", "the"}
TRAILING = {"company", "corporation", "co", "inc"}
# Words of a headline that are also a listed symbol but nearly always mean something else: the exchanges themselves, and a plain word.
NOT_A_SYMBOL = frozenset({"BSE", "NSE", "MCX", "WEALTH"})
SYMBOL_WORD = re.compile(r"(?<![A-Za-z0-9])[A-Z][A-Z0-9&-]{2,}(?![A-Za-z0-9])")
WORDS = re.compile(r"[a-z0-9&]+")


@dataclass(frozen=True)
class Universe:
    names: dict[str, str]  # normalised whole-word phrase -> ISIN
    symbols: dict[str, str]  # symbol -> ISIN


def _phrase(name: str) -> str:
    return " ".join(w for w in WORDS.findall(name.lower()) if w not in DROPPED)


def universe(master: list[dict]) -> Universe:
    names: dict[str, str] = {}
    symbols: dict[str, str] = {}
    for r in master:
        if r["kind"] != "stock" or r["series"] != "EQ" or r["delisted_on"] or not r["nse_symbol"]:
            continue
        symbols[r["nse_symbol"]] = r["isin"]
        for raw in [r["name"], *(r["name_variants"] or [])]:
            phrase = _phrase(raw)
            words = phrase.split()
            for p in {phrase, " ".join(words[:-1]) if words and words[-1] in TRAILING else phrase}:
                if len(p) >= MIN_NAME:
                    names.setdefault(p, r["isin"])
    return Universe(names, symbols)


def match(title: str, uni: Universe) -> list[str]:
    """The ISINs of the stocks the headline names, sorted."""
    text = f" {' '.join(WORDS.findall(title.lower()))} "
    hits = [p for p in uni.names if f" {p} " in text]
    longest = [p for p in hits if not any(p != q and f" {p} " in f" {q} " for q in hits)]
    found = {uni.names[p] for p in longest}
    found |= {uni.symbols[w] for w in SYMBOL_WORD.findall(title) if w in uni.symbols and w not in NOT_A_SYMBOL}
    return sorted(found)
