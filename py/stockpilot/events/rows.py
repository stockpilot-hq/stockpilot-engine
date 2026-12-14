"""Row helpers for the `events` table, shared by the Jobs that read it."""


def with_kinds(row: dict) -> dict:
    """A row written before the table had `source_kind` and `region` was a filing or an Indian wire story: it takes those."""
    return {**row, "source_kind": row.get("source_kind") or ("filing" if row["filing_kind"] else "wire"), "region": row.get("region") or "india"}


def for_haiku(row: dict) -> bool:
    """Code decides what Haiku reads: a news story from India, or a world story that names a listed stock. A world story that names none
    stays in the World section untagged. A filing is not a story. Rows from before `region` existed are Indian."""
    return not row["filing_kind"] and (row.get("region") != "world" or bool(row["isins"]))
