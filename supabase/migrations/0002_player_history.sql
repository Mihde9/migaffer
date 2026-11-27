-- MiGaffer: compact per-player, per-Gameweek history (for the player card's chart against the
-- position average, and for Phase 3's model). About 700 players x 38 Gameweeks of small rows, ~3 MB a season.
-- Run after 0001. Safe to re-run.

create table if not exists fpl.player_gw (
  player_id   integer  not null,
  gw          smallint not null,
  minutes     smallint not null default 0,
  points      smallint not null default 0,
  goals       smallint not null default 0,
  assists     smallint not null default 0,
  clean_sheets smallint not null default 0,
  goals_conceded smallint not null default 0,
  bonus       smallint not null default 0,
  bps         smallint not null default 0,
  saves       smallint not null default 0,
  dc          smallint not null default 0,      -- defensive contribution count (CBIT / CBIRT)
  yellow      smallint not null default 0,
  red         smallint not null default 0,
  starts      smallint not null default 0,
  xg          numeric(4,2),
  xa          numeric(4,2),
  n_matches   smallint not null default 1,      -- 2 in a double Gameweek
  primary key (player_id, gw)
);
create index if not exists player_gw_gw_idx on fpl.player_gw (gw);

-- Average points per Gameweek by position, among players who played.
create or replace view fpl.position_gw_avg with (security_invoker = true) as
select g.gw, p.pos,
       round(avg(g.points)::numeric, 2) as avg_points,
       round(avg(g.minutes)::numeric, 1) as avg_minutes,
       count(*) as n_players
from fpl.player_gw g
join fpl.players p on p.id = g.player_id
where g.minutes > 0
group by g.gw, p.pos;

grant select, insert, update, delete on fpl.player_gw to service_role;
grant select on fpl.player_gw, fpl.position_gw_avg to authenticated;
grant select on fpl.position_gw_avg to service_role;
alter table fpl.player_gw enable row level security;
drop policy if exists owner_read on fpl.player_gw;
create policy owner_read on fpl.player_gw for select to authenticated using (public.is_owner());
