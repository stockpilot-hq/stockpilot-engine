-- v4.1 #451: Jobs start by workflow dispatch and tell Admin through the controls store; nothing queues, locks or counts a Job
-- in the database. Derived data (a Job's own bookkeeping), no owner or record table: a plain DROP.
drop table if exists job_runs;
drop table if exists job_locks;
drop table if exists model_usage;
