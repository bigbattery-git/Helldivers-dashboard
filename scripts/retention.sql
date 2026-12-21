-- Retention (SRS v3 D-06, SRS v7 P-07, ADR 0007, ADR 0008). Run daily by the server host cron:
--   docker exec -i helldivers-db psql -v ON_ERROR_STOP=1 -U <user> -d <db> < scripts/retention.sql
-- The collector itself is called every minute by the host cron (ADR 0008):
--   * * * * * docker exec helldivers-dashboard sh -c 'wget -T 55 ... http://127.0.0.1:3000/api/collect'
-- (-T 55: the run closes within ~52 s, before the next minute's call). Exact lines live in the ops repository.
begin;
-- Planet and major-order snapshots are written every minute. After 48 hours only the first
-- slot of each 15-minute window stays (normally :00/:15/:30/:45; the next minute's row when that
-- run failed or yielded), the same rows the charts read (SRS v7 P-07). Windows are numbered by
-- epoch seconds / 900, so the session time zone plays no part.
-- Lower bound 7 days: each daily run rescans only already-thinned days plus one new day, and a
-- cron outage of up to 5 days is still caught up. Rows missed by a longer outage only cost space
-- until the 30-day delete; reads pick the first slot per window anyway.
delete from planet_snapshot
  where slot >= now() - interval '7 days'
    and slot < now() - interval '48 hours'
    and slot not in (
      select min(slot) from planet_snapshot
      -- 15 minutes more, so the window cut by the lower bound still finds its first slot.
      where slot >= now() - interval '7 days' - interval '15 minutes'
        and slot < now() - interval '48 hours'
      group by extract(epoch from slot)::bigint / 900);
delete from assignment_snapshot
  where slot >= now() - interval '7 days'
    and slot < now() - interval '48 hours'
    and (assignment_id, slot) not in (
      select assignment_id, min(slot) from assignment_snapshot
      where slot >= now() - interval '7 days' - interval '15 minutes'
        and slot < now() - interval '48 hours'
      group by assignment_id, extract(epoch from slot)::bigint / 900);
delete from planet_snapshot where slot < now() - interval '30 days';
delete from assignment_snapshot where slot < now() - interval '30 days';
delete from global_snapshot where slot < now() - interval '30 days';
delete from war_stats_snapshot where slot < now() - interval '30 days';
delete from collection_run where started_at < now() - interval '30 days';
delete from campaign where last_seen_at < now() - interval '30 days';
delete from planet_event where expires_at < now() - interval '30 days';
commit;
