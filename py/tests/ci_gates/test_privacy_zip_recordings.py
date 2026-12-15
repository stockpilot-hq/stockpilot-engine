"""The privacy check reads the members of a recorded zip bundle, not only the diff text."""
import io
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "tools"))
from gates import privacy  # noqa: E402

NAME = "Zorro " + "Quimby"  # built at run time so this file passes its own scan
PAN = "QWERT" + "9876Z"
ISIN = "INE" + "009A01021"
DENY = [NAME]
BUNDLE = "py/tests/fixtures/real/host.example/2025.zip"


def bundle(members):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in members.items():
            z.writestr(name, data)
    return buf.getvalue()


def test_a_deny_term_inside_a_member_fails_and_names_the_member_without_the_text():
    found = privacy.scan_zip(BUNDLE, bundle({"abc.200": b"ok\nowner " + NAME.upper().encode() + b"\n"}), DENY)
    assert [(f.where, f.line, f.rule) for f in found] == [(f"{BUNDLE}!abc.200", 2, "deny-term")]
    assert NAME.lower() not in str(found[0]).lower()


def test_a_clean_bundle_passes():
    assert privacy.scan_zip(BUNDLE, bundle({"abc.200": b'{"a": 1}', "def.404": b""}), DENY) == []


def test_members_are_decoded_as_utf8_ignoring_errors():
    data = b"\xff\xfe\x00 caf\xc3\xa9 " + NAME.encode() + b" \x80"
    assert [f.rule for f in privacy.scan_zip(BUNDLE, bundle({"a.200": data}), DENY)] == ["deny-term"]


def test_the_public_data_rules_stay_off_inside_the_fixtures_folder_but_a_pan_fails():
    ok = bundle({"a.200": ("Rs 1,00,000 and " + ISIN).encode()})
    assert privacy.scan_zip(BUNDLE, ok, DENY) == []
    assert [f.rule for f in privacy.scan_zip(BUNDLE, bundle({"a.200": PAN.encode()}), DENY)] == ["pan"]


def test_a_file_that_is_not_a_zip_fails_closed():
    assert [f.rule for f in privacy.scan_zip(BUNDLE, b"not a zip", DENY)] == ["unreadable-zip"]


def test_the_gate_scans_only_the_zips_the_diff_adds_or_changes(monkeypatch, tmp_path):
    from gates import run as gates_run

    (tmp_path / "a.zip").write_bytes(bundle({"x.200": NAME.encode()}))
    monkeypatch.setattr(gates_run, "ROOT", tmp_path)
    assert [f.where for f in gates_run.zip_findings(["a.zip", "gone.zip"], DENY)] == ["a.zip!x.200"]
