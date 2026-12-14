-- v4 #407 (ADR 0024): every day's calls and their scores live in the model store's history (`calls`, `call_scores`, one file per date).
-- Run `python -m stockpilot.platform.calls_history import-d1 <d1 file>` against a database before this migration reaches it:
-- it copies every row of these two tables into the history. A plain DROP; nothing reads them any more.
drop table if exists call_scores;
drop table if exists calls;
