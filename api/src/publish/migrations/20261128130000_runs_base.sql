-- The run that was being served when this run began: rows identical to it are not written again (api/src/publish/routes.ts).
alter table runs add column base_run_id text;
