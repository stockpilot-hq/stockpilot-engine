"""The six platform Jobs over the whole recorded window (spec #372, #374): every request answers from the real recordings
under fixtures/real, a missing recording fails the Job, so a green run means no replay miss."""
import pytest


@pytest.mark.parametrize("name", ["prices_nse", "master", "indices", "announcements", "flows", "movers"])
def test_every_job_runs_on_the_real_recordings_with_no_replay_miss(real_run, name):
    _, reports = real_run
    rep = reports[name]
    assert rep.ok, rep.error
