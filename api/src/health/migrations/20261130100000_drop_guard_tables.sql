-- v3.2 (#296): the production guards are deleted. Their tables go with them. DROP TABLE costs no written rows.
drop table if exists backup_reports;
drop table if exists watcher_alerts;
drop table if exists promise_results;
drop table if exists dep_checks;
drop table if exists rollbacks;
drop table if exists write_count;
drop table if exists write_budget;
drop table if exists job_pauses;
drop table if exists deploys;
drop table if exists bench_state;
