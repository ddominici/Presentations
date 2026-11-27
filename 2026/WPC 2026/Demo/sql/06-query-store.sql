-- Demo 6: da eseguire sul database azure_sys:  psql -d azure_sys -f sql/06-query-store.sql
\echo '== Query più costose registrate da Query Store (solo quelle su orders) =='
select left(query_sql_text, 80) as query, calls,
       round(total_time::numeric, 1) as total_ms,
       round(mean_time::numeric, 2) as mean_ms,
       start_time
from query_store.qs_view
where query_sql_text ilike '%orders%'
  and is_system_query = false
order by total_time desc
limit 5;

\echo '== Attese campionate (tutte le query) =='
select event_type, event, sum(calls) as campioni
from query_store.pgms_wait_sampling_view
group by event_type, event
order by campioni desc
limit 10;
