"""The model's reasons (ADR 0032): the Forecast's verdict, chance, score, families' contributions and facts go in as one public JSON brief; short
reasons in English and Bengali come out. The model has no call and no chance of its own. An answer is stored only when every reason has both
languages, Bengali that keeps every number, and no number that is not in the brief; one failing reason rejects the answer.

The brief holds public data only; `check_public` refuses any private-looking key, as a second lock."""
import json
import re
from dataclasses import dataclass, field

from stockpilot import reasoning
from stockpilot.modeljson import json_in

MAX_REASONS = 3
BENGALI = re.compile(r"[ঀ-৿]")
LATIN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
# Words that mark a private field. A key containing one is refused wherever it sits in the brief.
FORBIDDEN = ("holding", "lot", "quantity", "qty", "avg_price", "average_price", "cost_basis", "tax", "capital_gain", "pnl",
             "account", "owner", "budget", "wealth", "portfolio", "sip", "preference", "feedback")
_WORD = re.compile(r"[a-z]+")


class PrivateField(ValueError):
    """The brief carries a field that belongs to a person's money."""


@dataclass
class Verdict:
    ok: bool
    form: dict | None = None
    reasons: list[str] = field(default_factory=list)


def _private(key: str) -> bool:
    parts = [w[:-1] if w.endswith("s") and len(w) > 3 else w for w in _WORD.findall(str(key).lower())]
    joined = "_".join(parts)
    return any(f in parts or (len(f) > 4 and f in joined) for f in FORBIDDEN)


def check_public(node, path: str = "brief") -> None:
    """Raises PrivateField for the first key anywhere in `node` that names a holding, a tax figure or a person."""
    if isinstance(node, dict):
        for k, v in node.items():
            if _private(k):
                raise PrivateField(f"{path}.{k} is a private field")
            check_public(v, f"{path}.{k}")
    elif isinstance(node, list):
        for i, v in enumerate(node):
            check_public(v, f"{path}[{i}]")


def build(symbol: str, day: str, *, name: str, sector: str, call: dict) -> dict:
    """The brief of one stock: `call` is its Forecast `call` section (verdict, chance, score, contributions, facts)."""
    chance = call.get("chance")
    base = call.get("base_rate")
    brief = {"as_of": day, "symbol": symbol, "name": name, "sector": sector, "months": call.get("months"), "verdict": call["verdict"],
             "chance_pct": None if chance is None else round(100 * chance), "base_rate_pct": None if base is None else round(100 * base),
             "score": call.get("score"), "contributions": call.get("contributions") or {},
             "facts": {k: v for k, v in (call.get("facts") or {}).items() if v is not None}}
    check_public(brief)
    return brief


def render(brief: dict, prompt: str) -> str:
    check_public(brief)
    return prompt + "\n\nBRIEF:\n" + json.dumps(brief, ensure_ascii=False, separators=(",", ":"))


def _errors(form, brief: dict) -> list[str]:
    if not isinstance(form, dict):
        return ["the answer is not an object"]
    items = form.get("reasons")
    if not isinstance(items, list) or not 1 <= len(items) <= MAX_REASONS or not all(isinstance(r, dict) for r in items):
        return [f"reasons is not a list of one to {MAX_REASONS} objects"]
    pool, errs = reasoning.number_pool(brief) | {"100"}, []
    for r in items:
        en, bn = r.get("text_en"), r.get("text_bn")
        if not isinstance(en, str) or not en.strip():
            errs.append("a reason has no English")
        elif not isinstance(bn, str) or not BENGALI.search(bn):
            errs.append("a reason has no Bengali")
        else:
            seen = reasoning.numbers(bn.translate(LATIN_DIGITS))
            errs += [f"the Bengali of a reason drops the number {n}" for n in reasoning.numbers(en) if n not in seen]
        errs += [f"the number {n} in a reason is not in the brief" for n in reasoning.numbers(en if isinstance(en, str) else "") if n not in pool]
    return list(dict.fromkeys(errs))


def verify(text, brief: dict) -> Verdict:
    """`text`: the model's raw answer. The reasons alone, as stored (`{"reasons": [{text_en, text_bn}]}`), or the plain reasons it was rejected."""
    try:
        form = json_in(text)
    except ValueError as err:
        return Verdict(False, None, [f"no JSON in the answer: {err}"])
    errs = _errors(form, brief)
    if errs:
        return Verdict(False, None, errs)
    return Verdict(True, {"reasons": [{"text_en": r["text_en"], "text_bn": r["text_bn"]} for r in form["reasons"]]})
