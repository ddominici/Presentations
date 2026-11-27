-- Demo 6: tabella grande, senza indice sulla colonna filtrata dal carico.
drop table if exists orders;
create table orders as
select g as id,
       (random() * 100000)::int as customer_id,
       now() - random() * interval '365 days' as created_at,
       repeat('x', 100) as note
from generate_series(1, 2000000) g;
alter table orders add primary key (id);
analyze orders;
select count(*) as righe, pg_size_pretty(pg_total_relation_size('orders')) as dimensione from orders;
