"""What a Job's items are, and so what its log may say (#281).

This repo is public and so are its Action logs. A Job whose items come from the owners' own lists (the stocks they hold)
prints counts only: read, missed, held back. The names reach the owner through the signed door, in the Job's health report,
which Admin shows. A kind that is not in the Job registry is treated as private, so a new Job is quiet until someone registers it."""
PUBLIC = "public"
PRIVATE = "private"

def item_class(kind: str) -> str:
    """The class `config/jobs.json` gives the Job (see platform/registry.py); an unregistered kind is private."""
    from stockpilot.platform.registry import load

    return load().get(kind, {}).get("class", PRIVATE)


class PrivateItemsError(RuntimeError):
    """A private-list Job's failure. `str()` is what the log may print (counts); `private` is what Admin is told (names)."""

    def __init__(self, public: str, private: str | None = None):
        super().__init__(public)
        self.private = public if private is None else private
