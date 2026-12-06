-- R38: the file of any `delivery: file` dataset (screen) lives in the database as one gzip row, like the stock list,
-- and is served at /data/<name>. No release upload step. Only the newest two files of a dataset are kept.
create table if not exists dataset_files (
  name text primary key, dataset text not null, run_id text not null, body text not null, stored_at text not null
);
