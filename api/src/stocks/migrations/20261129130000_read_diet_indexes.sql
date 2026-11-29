-- Read diet (R31): look a stock up by symbol without scanning the run. The expression matches the queries
-- (json_extract(body, '$.symbol')), one partial index per dataset so each `dataset = '...'` query can use it.
create index if not exists dataset_rows_universe_symbol on dataset_rows (run_id, json_extract(body, '$.symbol')) where dataset = 'universe';
create index if not exists dataset_rows_facts_symbol on dataset_rows (run_id, json_extract(body, '$.symbol')) where dataset = 'facts';
-- This month's spend filters trades by date alone; the existing index leads with account.
create index if not exists trades_date on trades (trade_date);
