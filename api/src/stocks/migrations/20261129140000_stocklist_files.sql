-- R35: the stock list as a published file. One row a run: the gzip bytes (base64) of the list the browser searches.
-- Served at /data/<name> with a year of caching (the name carries the content hash), so a cold Worker reads one row, not the universe.
create table if not exists stocklist_files (
  name text primary key, run_id text not null, body text not null, stored_at text not null
);
-- The `stocklist` dataset's table: it publishes a file per run, so only the row shape lives here (previews seed it).
create table if not exists stocklist (
  symbol text not null, name text not null, exchange text not null, segment text not null, aliases text not null, status text not null
);
