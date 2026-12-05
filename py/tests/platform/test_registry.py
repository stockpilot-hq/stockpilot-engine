"""The Job registry (ADR 0026, design B2): one file maps each Job to its group, privacy class and environment.
The platform runs a group and refuses a name that is not registered; a registration check keeps the file and the modules equal."""
import importlib
import pkgutil

import pytest

import stockpilot.jobs as jobs_pkg
from stockpilot.platform import registry
from stockpilot.platform.__main__ import resolve


def entry(group="morning", cls="public", env="public"):
    return {"group": group, "class": cls, "env": env}


def modules_and_after():
    names = [m.name for m in pkgutil.iter_modules(jobs_pkg.__path__)]
    return names, {n: tuple(getattr(importlib.import_module(f"stockpilot.jobs.{n}"), "AFTER", ())) for n in names}


def test_the_repo_registry_matches_the_job_modules():
    names, after = modules_and_after()
    assert registry.problems(registry.load(), names, after) == []


def test_a_module_nobody_registered_fails():
    assert any("no registry entry" in p for p in registry.problems({"a": entry()}, ["a", "b"], {}))


def test_an_entry_without_a_module_fails():
    assert any("no module" in p for p in registry.problems({"a": entry(), "ghost": entry()}, ["a"], {}))


def test_an_after_naming_an_unknown_job_fails():
    assert any("unknown" in p for p in registry.problems({"a": entry()}, ["a"], {"a": ("nope",)}))


def test_an_after_cycle_fails():
    reg = {"a": entry(), "b": entry()}
    assert any("cycle" in p for p in registry.problems(reg, ["a", "b"], {"a": ("b",), "b": ("a",)}))


def test_an_entry_needs_a_known_class_and_environment():
    assert registry.problems({"a": entry(cls="secret")}, ["a"], {})
    assert registry.problems({"a": entry(env="elsewhere")}, ["a"], {})


def test_a_group_names_its_jobs_in_registry_order():
    reg = {"x": entry("morning"), "y": entry("other"), "z": entry("morning")}
    assert registry.in_group(reg, "morning") == ["x", "z"]


def test_the_morning_group_is_what_the_morning_run_needs():
    assert registry.in_group(registry.load(), "morning")[:3] == ["prices_nse", "master", "indices"]


def test_a_name_that_is_not_registered_is_refused():
    with pytest.raises(registry.Unregistered):
        resolve(jobs="prices_nse,not_a_job", group=None, env="models")


def test_a_group_runs_every_job_in_it():
    assert resolve(jobs=None, group="morning", env="models") == registry.in_group(registry.load(), "morning")


def test_an_unknown_group_is_refused():
    with pytest.raises(registry.Unregistered):
        resolve(jobs=None, group="nightly", env="models")


def test_the_public_run_refuses_a_job_that_needs_the_models_environment():
    with pytest.raises(registry.Unregistered):
        resolve(jobs="news_tag", group=None, env="public")
    assert resolve(jobs="news_tag", group=None, env="models") == ["news_tag"]


def test_privacy_class_comes_from_the_registry():
    from stockpilot.runtime.itemclass import PRIVATE, PUBLIC, item_class

    assert item_class("documents") == PRIVATE
    assert item_class("analyse") == PUBLIC
    assert item_class("a-new-job") == PRIVATE
