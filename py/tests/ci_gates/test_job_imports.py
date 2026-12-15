"""Jobs stand alone: a Job imports no other Job, and the platform imports no Job. What two Jobs share lives outside both.
The check reads import statements only; fixture packages in a temp folder prove it fails, and the repo itself must pass."""
from pathlib import Path

from stockpilot.platform import import_check


def tree(root: Path, files: dict[str, str]) -> Path:
    for rel, text in files.items():
        path = root / "stockpilot" / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    return root / "stockpilot"


def test_a_job_importing_another_job_fails(tmp_path):
    pkg = tree(tmp_path, {"jobs/a/__init__.py": "from stockpilot.jobs.b import X\n", "jobs/b/__init__.py": "X = 1\n"})
    [found] = import_check.problems(pkg)
    assert "jobs/a/__init__.py" in found and "stockpilot.jobs.b" in found


def test_each_way_of_naming_another_job_fails(tmp_path):
    pkg = tree(tmp_path, {"jobs/a/__init__.py": "import stockpilot.jobs.b.deep\n", "jobs/a/m.py": "from stockpilot.jobs import b\n",
                          "jobs/a/n.py": "from .. import b\n", "jobs/a/o.py": "from ..b import X\n", "jobs/b/__init__.py": ""})
    assert len(import_check.problems(pkg)) == 4


def test_the_platform_importing_a_job_fails_even_inside_a_function(tmp_path):
    pkg = tree(tmp_path, {"platform/x.py": "def f():\n    from stockpilot.jobs.a import X\n", "platform/y.py": "import stockpilot.jobs\n", "jobs/a/__init__.py": ""})
    found = import_check.problems(pkg)
    assert len(found) == 2 and all("platform" in p for p in found)


def test_a_job_importing_itself_and_the_platform_passes(tmp_path):
    pkg = tree(tmp_path, {"jobs/a/__init__.py": "from . import m\nfrom .m import X\nfrom stockpilot.jobs.a import m\nfrom stockpilot.platform.job import Job\n",
                          "jobs/a/m.py": "from ..a import X\n", "platform/job.py": "from stockpilot.sources import yahoo\n"})
    assert import_check.problems(pkg) == []


def test_the_repo_passes():
    assert import_check.problems(Path(import_check.__file__).resolve().parents[1]) == []


def test_a_module_that_opens_a_url_itself_fails(tmp_path):
    """#645: every outside request leaves through the outbound call; only its transports (`platform/client.py`) may open a URL."""
    pkg = tree(tmp_path, {"jobs/a/__init__.py": "import urllib.request\n", "io/b.py": "from urllib import request\n", "sources/c.py": "from urllib.request import urlopen\n",
                          "sources/d.py": "import http.client\n", "sources/e.py": "def f():\n    from curl_cffi import requests\n", "sources/f.py": "import requests\n",
                          "platform/g.py": "import socket\n", "platform/client.py": "import urllib.request\nimport http.client\n"})
    found = import_check.problems(pkg)
    assert len(found) == 7 and not any(p.startswith("platform/client.py") for p in found)
    assert all("outbound call" in p for p in found)


def test_urllib_parse_and_urllib_error_open_nothing(tmp_path):
    pkg = tree(tmp_path, {"sources/a.py": "import urllib.parse\nfrom urllib.parse import quote\nimport urllib.error\nfrom urllib import parse\n"})
    assert import_check.problems(pkg) == []
