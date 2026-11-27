-- Demo 1: dentro il server. Esegui con:  psql -f sql/01-inspect.sql
-- Usa solo viste e funzioni standard di PostgreSQL.

\echo '== 1. Versione e parametri del motore =='
select version();

select name, setting, unit, context
from pg_settings
where name in ('shared_buffers','work_mem','effective_cache_size','maintenance_work_mem',
               'max_connections','wal_level','synchronous_commit','full_page_writes',
               'checkpoint_timeout','max_wal_size','checkpoint_completion_target')
order by name;

\echo '== 2. Una connessione = un processo (il pid è un processo del sistema operativo) =='
select pid, usename, application_name, state, backend_type
from pg_stat_activity
order by backend_type, pid;

\echo '== 3. Il WAL avanza a ogni commit =='
select pg_current_wal_lsn() as lsn_prima;
create table if not exists wal_demo(id serial primary key, ts timestamptz default clock_timestamp());
insert into wal_demo default values;
select pg_current_wal_lsn() as lsn_dopo;
select pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), '0/0')) as wal_totale_dalla_origine;

\echo '== 4. Una tabella è un file =='
select pg_relation_filepath('wal_demo') as file_della_tabella;

\echo '== 5. Database presenti (postgres, azure_maintenance, azure_sys) =='
select datname from pg_database order by datname;

drop table wal_demo;
