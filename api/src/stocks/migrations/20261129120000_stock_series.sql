-- One row a tracked stock (held or watched): its long price series as one JSON blob, written by the history Job's `series`
-- subject from the price files. A blob, not a row a day: the database has a daily write limit, and a year of days
-- for 75 stocks would spend it. The days after `as_of` come from stock_history, which the daily Job appends.
create table if not exists stock_series (
  symbol text not null, exchange text not null, as_of text not null, body text not null,
  primary key (symbol, exchange)
) without rowid;
