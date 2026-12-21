-- Retention (SRS v3 D-06, SRS v7 P-07, ADR 0007, ADR 0008). Run daily by the server host cron:
--   docker exec -i helldivers-db psql -v ON_ERROR_STOP=1 -U <user> -d <db> < scripts/retention.sql
-- The collector itself is called every minute by the host cron (ADR 0008):
--   * * * * * docker exec helldivers-dashboard sh -c 'wget -T 55 ... http://127.0.0.1:3000/api/collect'
-- (-T 55: the run closes within ~52 s, before the next minute's call). Exact lines live in the ops repository.
begin;
-- Planet and major-order snapshots are written every minute. After 48 hours only the
-- 15-minute rows stay, the same density the charts read (epoch seconds: no time zone involved).
delete from planet_snapshot
  where slot < now() - interval '48 hours'
    and extract(epoch from slot)::bigint % 900 <> 0;
delete from assignment_snapshot
  where slot < now() - interval '48 hours'
    and extract(epoch from slot)::bigint % 900 <> 0;
delete from planet_snapshot where slot < now() - interval '30 days';
delete from assignment_snapshot where slot < now() - interval '30 days';
delete from global_snapshot where slot < now() - interval '30 days';
delete from war_stats_snapshot where slot < now() - interval '30 days';
delete from collection_run where started_at < now() - interval '30 days';
delete from campaign where last_seen_at < now() - interval '30 days';
delete from planet_event where expires_at < now() - interval '30 days';
commit;
