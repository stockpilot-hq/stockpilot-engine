"""Cloudflare D1 over its REST query endpoint: the real Source (production) and Target (preview) for the Jobs."""
import json
import urllib.request
from collections.abc import Callable, Iterator

PAGE = 500
MAX_STATEMENT_BYTES = 60_000   # D1 refuses a longer statement (SQLITE_TOOBIG). Bytes, not characters: Bengali is 3 bytes a character.
MAX_ROWS_PER_STATEMENT = 200

Post = Callable[[str, dict[str, str], bytes], dict]


def _post(url: str, headers: dict[str, str], body: bytes) -> dict:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.loads(res.read())


def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _lit(v) -> str:
    """One value as an SQL literal. JSON-lines rows carry only null, numbers and text."""
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, int):
        return str(v)
    if isinstance(v, float):
        if v != v or v in (float("inf"), float("-inf")):
            raise ValueError("a row holds a number SQL cannot store")
        return repr(v)
    if isinstance(v, str):
        if "\x00" in v:
            raise ValueError("a row holds a NUL character")
        return "'" + v.replace("'", "''") + "'"
    raise ValueError(f"a row holds a {type(v).__name__}, which a backup file cannot carry")


def statements(table: str, rows: list[dict], limit: int = MAX_STATEMENT_BYTES) -> Iterator[tuple[str, list]]:
    """Insert statements for `rows`, each at most `limit` UTF-8 bytes, as (sql, params).

    Rows with the same columns share one multi-row insert while it fits. A row that alone passes the limit is sent
    on its own with its values bound, so its text is not in the statement."""
    group: list[str] = []
    head, size = "", 0

    def flush():
        nonlocal group, size
        if group:
            out = (head + ",".join(group), [])
            group, size = [], 0
            return out

    for row in rows:
        cols = list(row)
        new_head = f"insert into {_q(table)} ({', '.join(map(_q, cols))}) values "
        tup = "(" + ",".join(_lit(row[c]) for c in cols) + ")"
        if len((new_head + tup).encode()) > limit:
            if (done := flush()):
                yield done
            yield (new_head + "(" + ",".join("?" * len(cols)) + ")", [row[c] for c in cols])
            continue
        if group and (new_head != head or size + len(tup.encode()) + 1 > limit - len(head.encode())
                      or len(group) >= MAX_ROWS_PER_STATEMENT):
            if (done := flush()):
                yield done
        if not group:
            head, size = new_head, 0
        group.append(tup)
        size += len(tup.encode()) + 1
    if (done := flush()):
        yield done


class D1:
    def __init__(self, account: str, database: str, token: str, post: Post = _post, read_only: bool = False):
        self.read_only = read_only
        self.url = f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{database}/query"
        self.headers = {"authorization": f"Bearer {token}", "content-type": "application/json"}
        self.post = post

    def query(self, sql: str, params: list | None = None) -> list[dict]:
        if self.read_only and sql.lstrip()[:7].lower() not in ("select ", "select\n"):
            raise RuntimeError("This D1 handle is read-only; it sent nothing.")
        out = self.post(self.url, self.headers, json.dumps({"sql": sql, "params": params or []}).encode())
        if not out.get("success"):
            raise RuntimeError(f"D1 refused the query: {out.get('errors')}")
        return out["result"][0].get("results", [])

    def tables(self) -> list[str]:
        return [r["name"] for r in self.query("select name from sqlite_master where type = 'table' order by name")]

    def keys(self, table: str) -> list[str]:
        """The primary key columns, in order; empty for a rowid table without one. `rowid` is an SQL error (HTTP 400) on a `without rowid` table."""
        info = self.query("select name, pk from pragma_table_info(?) where pk > 0 order by pk", [table])
        return [r["name"] for r in info]

    def pages(self, table: str) -> Iterator[list[dict]]:
        """Pages by key (`where key > last`), so each page reads only its own rows; offset paging re-reads every earlier row."""
        keys = self.keys(table)
        cols = [_q(k) for k in keys] or ["rowid"]
        after: list = []
        while True:
            where = f" where ({', '.join(cols)}) > ({', '.join('?' * len(cols))})" if after else ""
            extra = "" if keys else ", rowid as __rowid"
            rows = self.query(f"select *{extra} from {_q(table)}{where} order by {', '.join(cols)} limit {PAGE}", after)
            if not rows:
                return
            after = [r["__rowid"] for r in rows[-1:]] if not keys else [rows[-1][k] for k in keys]
            if not keys:
                for r in rows:
                    del r["__rowid"]
            yield rows
            if len(rows) < PAGE:
                return

    def count(self, table: str) -> int | None:
        try:
            return int(self.query(f"select count(*) as n from {_q(table)}")[0]["n"])
        except RuntimeError:
            return None

    def replace(self, table: str, rows: list[dict]) -> None:
        """Delete the table's rows, then insert `rows` in statements under MAX_STATEMENT_BYTES."""
        self.query(f"delete from {_q(table)}")
        for sql, params in statements(table, rows):
            self.query(sql, params)

    def indexes(self) -> dict[str, int]:
        """Index entries each row of a table writes besides its own: the indexes listed for the table."""
        rows = self.query("select tbl_name, count(*) as n from sqlite_master where type = 'index' group by tbl_name")
        return {r["tbl_name"]: int(r["n"]) for r in rows}

    def applied_migrations(self) -> set[str]:
        """Names in `d1_migrations` (wrangler's table). Reads only: a database without the table has applied none."""
        if not self.query("select 1 as n from sqlite_master where type = 'table' and name = 'd1_migrations'"):
            return set()
        return {r["name"] for r in self.query("select name from d1_migrations")}

    def apply_migration(self, name: str, sql: str) -> None:
        """Run one migration file, then record it in `d1_migrations` (made if missing), like `wrangler d1 migrations apply`."""
        self.query(sql)
        self.query("create table if not exists d1_migrations (id integer primary key autoincrement, "
                   "name text unique, applied_at timestamp not null default current_timestamp)")
        self.query("insert into d1_migrations (name) values (?)", [name])
