"""What a Job's items are, and so what its log may say (#281).

This repo is public and so are its Action logs. A Job whose items come from the owners' own lists (the stocks they hold)
prints counts only: read, missed, held back. The names reach the owner through the signed door, in the Job's health report,
which Admin shows. A kind that is not listed here is treated as private, so a new Job is quiet until someone classes it."""
PUBLIC = "public"
PRIVATE = "private"

ITEM_CLASS = {
    # Items from the owners' lists: the symbols they hold.
    "usprices": PRIVATE,
    "dividends": PRIVATE,
    "history": PRIVATE,  # its series run reads the stocks held or watched; its other runs say counts too
    # Items from public lists, files and feeds.
    "analyse": PUBLIC, "archive": PUBLIC, "bench": PUBLIC, "calendar": PUBLIC, "documents": PRIVATE,
    "facts": PUBLIC, "feeds": PUBLIC, "forecast": PUBLIC, "fundcall": PUBLIC, "fundholdings": PUBLIC, "funds": PUBLIC,
    "lists": PUBLIC, "market": PUBLIC, "mechanical": PUBLIC, "move": PUBLIC, "news": PUBLIC, "ping": PUBLIC,
    "postmortem": PUBLIC, "record": PUBLIC, "screen": PUBLIC, "universe": PUBLIC,
}


def item_class(kind: str) -> str:
    return ITEM_CLASS.get(kind, PRIVATE)


class PrivateItemsError(RuntimeError):
    """A private-list Job's failure. `str()` is what the log may print (counts); `private` is what Admin is told (names)."""

    def __init__(self, public: str, private: str | None = None):
        super().__init__(public)
        self.private = public if private is None else private
