-- v3.2 #306: the publish door takes Parts and files only. Records that lived only in the old store move to kept tables
-- first (plain one-step inserts, then the drop); everything a Job computes is just dropped. DROP TABLE costs no written
-- rows; no DELETE here.

-- 1. Documents: the trades the Documents Job read from the owner's files. The Job now writes document_trades itself;
--    any row still staged in dataset_rows is copied by trade key (a row already kept stays as it is).
insert or ignore into document_trades (trade_key, account, source, source_ref, kind, symbol, isin, side, trade_date, quantity, price)
select json_extract(body, '$.trade_key'), json_extract(body, '$.account'), json_extract(body, '$.source'),
  json_extract(body, '$.source_ref'), json_extract(body, '$.kind'), json_extract(body, '$.symbol'),
  json_extract(body, '$.isin'), json_extract(body, '$.side'), json_extract(body, '$.trade_date'),
  json_extract(body, '$.quantity'), json_extract(body, '$.price')
from dataset_rows
where dataset = 'documents' and json_extract(body, '$.trade_key') is not null and json_extract(body, '$.account') is not null
  and json_extract(body, '$.source') is not null and json_extract(body, '$.quantity') is not null;

-- 2. Fund calls: what was said on a night, one row per fund per night. Past nights are kept from now on; the two nights
--    the old store still holds are copied.
create table if not exists fund_call_days (
  id text not null, as_of text not null, kind text not null, name text not null, category text, call text,
  rank integer, "of" integer, quartile integer not null, chance real, cases integer, periods integer,
  avg_excess real, reasons text not null, caveat text not null,
  primary key (id, as_of)
);
insert or ignore into fund_call_days (id, as_of, kind, name, category, call, rank, "of", quartile, chance, cases, periods, avg_excess, reasons, caveat)
select json_extract(body, '$.id'), json_extract(body, '$.as_of'), json_extract(body, '$.kind'), json_extract(body, '$.name'),
  json_extract(body, '$.category'), json_extract(body, '$.call'), json_extract(body, '$.rank'), json_extract(body, '$.of'),
  json_extract(body, '$.quartile'), json_extract(body, '$.chance'), json_extract(body, '$.cases'),
  json_extract(body, '$.periods'), json_extract(body, '$.avg_excess'), json_extract(body, '$.reasons'),
  json_extract(body, '$.caveat')
from dataset_rows
where dataset = 'fund_calls' and json_extract(body, '$.kind') = 'call' and json_extract(body, '$.as_of') is not null
  and json_extract(body, '$.name') is not null and json_extract(body, '$.quartile') is not null;

-- 2b. Feedback: the one-time v2 copy posted the owners' asks through the door, so any still staged in dataset_rows is
--     copied by id (an ask already kept stays as it is).
insert or ignore into feedback (id, text, understanding, status, ticket, stale_ticket, created_at, reviewed_at, updated_at)
select json_extract(body, '$.id'), json_extract(body, '$.text'), json_extract(body, '$.understanding'),
  json_extract(body, '$.status'), json_extract(body, '$.ticket'), json_extract(body, '$.stale_ticket'),
  json_extract(body, '$.created_at'), json_extract(body, '$.reviewed_at'), json_extract(body, '$.updated_at')
from dataset_rows
where dataset = 'feedback' and json_extract(body, '$.id') is not null and json_extract(body, '$.text') is not null
  and json_extract(body, '$.status') is not null and json_extract(body, '$.created_at') is not null
  and json_extract(body, '$.updated_at') is not null;

-- 3. Run summaries (a night's calls written, scores written, the history window, dividends and prices read, the forecast
--    file): the one summary row of the served run joins the run record's summary, which `/api/data` reads.
update pointers
set summary = json_patch(summary, (select body from dataset_rows d where d.dataset = pointers.dataset and d.run_id = pointers.run_id order by d.seq limit 1))
where dataset in ('calls_runs', 'record_runs', 'history', 'mechanical', 'dividends', 'usprices')
  and exists (select 1 from dataset_rows d where d.dataset = pointers.dataset and d.run_id = pointers.run_id);

-- 4. Lists and news items are published data (ADR 0011): the lists are views of the calls and the screen, and the news
--    judgements are kept in news_impact and news_judged on their own columns. Nothing to move.

-- 5. The old store and the run bookkeeping.
drop table if exists dataset_rows;
drop table if exists held_rows;
drop table if exists runs;

-- 6. Tables no Job writes any more: Parts hold their data, so the rows are rebuilt by rerunning the Job.
drop table if exists calendar;
drop table if exists facts;
drop table if exists funds;
drop table if exists fund_holdings;
drop table if exists fund_calls;
drop table if exists list_rows;
drop table if exists market_health;
drop table if exists news_items;
drop table if exists universe;
drop table if exists stocklist;
drop table if exists calls_runs;
drop table if exists screen_runs;
drop table if exists record_runs;
drop table if exists history_runs;
drop table if exists mechanical_runs;
drop table if exists dividends_runs;
drop table if exists usprices_runs;

-- 7. Flags live in KV only.
drop table if exists flags;
