-- 30-day retention (SRS v3 D-06, ADR 0007). Run daily by the server host cron:
--   docker exec -i helldivers-db psql -v ON_ERROR_STOP=1 -U <user> -d <db> < scripts/retention.sql
begin;
delete from planet_snapshot where slot < now() - interval '30 days';
delete from assignment_snapshot where slot < now() - interval '30 days';
delete from global_snapshot where slot < now() - interval '30 days';
delete from war_stats_snapshot where slot < now() - interval '30 days';
delete from collection_run where started_at < now() - interval '30 days';
delete from campaign where last_seen_at < now() - interval '30 days';
delete from planet_event where expires_at < now() - interval '30 days';
commit;
