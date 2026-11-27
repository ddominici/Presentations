-- Demo 3: dati da proteggere
drop table if exists precious;
create table precious(id int primary key, note text, created_at timestamptz default now());
insert into precious(id, note) select g, 'riga ' || g from generate_series(1, 1000) g;
select count(*) as righe_inserite from precious;
