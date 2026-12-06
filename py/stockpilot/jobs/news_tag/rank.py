"""News ranking, the Job's half (v2's ranking, ported; #445). A Job never sees the owners' stocks, so it publishes only what is true of the
story itself: source weight (filing 3, wire 2, blog 1), agreement (how many sources told it, `source_count`), fade and size. The browser
adds closeness (holding 4, watchlist 3, sector 2) and multiplies (`contract/src/news/rank.ts`).

Most news halves in 12 hours (`fade`). A large story that touches a holding or a watched stock fades in a straight line over seven days
(`slow_fade`); the browser picks that one when it knows the story is close to us."""
from stockpilot.jobs.events.merge import KIND_WEIGHT

HALF_LIFE_HOURS = 12
SLOW_FADE_HOURS = 7 * 24
SIZES = ("small", "medium", "large")


def weight(source_kind: str) -> int:
    return KIND_WEIGHT[source_kind]


def fade(age_hours: float) -> float:
    return 1.0 / (1.0 + max(age_hours, 0) / HALF_LIFE_HOURS)


def slow_fade(age_hours: float) -> float:
    return max(0.0, 1.0 - max(age_hours, 0) / SLOW_FADE_HOURS)


def size_of(tags: list[dict]) -> str | None:
    """The largest size among a story's tags; None when it moves no listed stock."""
    return max((t["size"] for t in tags), key=SIZES.index, default=None)
