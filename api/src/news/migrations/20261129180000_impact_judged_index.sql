-- Newest-first reads of impact rows (the Market & News cards) walk this index instead of the whole table (brief D11).
create index if not exists news_impact_judged on news_impact (judged_at);
