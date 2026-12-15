"""The model's reasons (ADR 0032): the brief is the Forecast's score and facts; the answer is reasons only, checked so every number appears in the
brief. Seam: `reasons.build` and `reasons.verify` with a fake model's text. No network, no Claude."""
import json

import pytest

from stockpilot.model import reasons
from stockpilot.model.reasons import PrivateField

CALL = {"verdict": "Buy", "chance": 0.62, "months": 3, "base_rate": 0.48, "score": 0.81,
        "contributions": {"momentum": 0.4, "near_high": 0.41}, "facts": {"m12": 31.4, "gap": 6.0}}


def brief(**over):
    return reasons.build("ABC", "2026-12-03", name="Abc Ltd", sector="Metals", call={**CALL, **over})


def answer(*pairs, **extra):
    return json.dumps({"reasons": [{"text_en": en, "text_bn": bn} for en, bn in pairs], **extra}, ensure_ascii=False)


UP = ("It is up 31.4% in a year.", "এক বছরে ৩১.৪% বেড়েছে।")


def test_a_reason_whose_numbers_are_all_in_the_facts_is_kept_in_both_languages():
    got = reasons.verify(answer(UP, ("Its chance is 62 in 100.", "সম্ভাবনা ১০০-তে ৬২।")), brief())
    assert got.ok, got.reasons
    assert [r["text_en"] for r in got.form["reasons"]] == ["It is up 31.4% in a year.", "Its chance is 62 in 100."]
    assert got.form["reasons"][0]["text_bn"]


def test_a_reason_citing_a_number_not_in_the_facts_is_rejected():
    got = reasons.verify(answer(("It is up 77% in a year.", "এক বছরে ৭৭% বেড়েছে।")), brief())
    assert not got.ok and any("77" in why for why in got.reasons)


def test_one_bad_reason_rejects_the_whole_answer():
    assert not reasons.verify(answer(UP, ("It could double to 200.", "দ্বিগুণ হয়ে ২০০ হতে পারে।")), brief()).ok


def test_a_reason_with_no_bengali_or_one_that_drops_a_number_is_rejected():
    assert not reasons.verify(answer(("It is up 31.4% in a year.", "no bengali")), brief()).ok
    assert not reasons.verify(answer(("It is up 31.4% in a year.", "এক বছরে বেড়েছে।")), brief()).ok


@pytest.mark.parametrize("text", ["not json", answer(), json.dumps({"reasons": "x"}), answer(*[UP] * 4)])
def test_an_answer_that_is_not_one_to_three_reasons_is_rejected(text):
    assert not reasons.verify(text, brief()).ok


def test_the_models_own_call_and_chance_are_not_kept():
    got = reasons.verify(answer(UP, call="avoid", chance_pct=12, summary_en="x"), brief())
    assert got.ok and set(got.form) == {"reasons"}


def test_the_brief_is_the_forecasts_score_and_facts_and_nothing_private():
    b = brief()
    assert (b["verdict"], b["chance_pct"], b["score"], b["facts"]) == ("Buy", 62, 0.81, {"m12": 31.4, "gap": 6.0})
    assert "call" not in b and "code" not in b
    with pytest.raises(PrivateField):
        reasons.render({**b, "facts": {**b["facts"], "holding_qty": 1}}, "p")
