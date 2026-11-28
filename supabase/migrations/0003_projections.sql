-- MiGaffer Phase 3: MiPred's match numbers, player projections, accuracy. Run after 0002. Safe to re-run.

-- Written daily by MiPred (python -m mipred.fpl_export): one row per upcoming Premier League fixture.
create table if not exists fpl.match_model (
  fixture_id  integer primary key,          -- FPL fixture id
  event       smallint,
  team_h      smallint not null,
  team_a      smallint not null,
  xg_h        numeric(5,3) not null,        -- expected goals, home
  xg_a        numeric(5,3) not null,
  xg_h_lo     numeric(5,3), xg_h_hi numeric(5,3),   -- 80% range across model draws
  xg_a_lo     numeric(5,3), xg_a_hi numeric(5,3),
  p_cs_h      numeric(5,4),                 -- chance the home side keeps a clean sheet
  p_cs_a      numeric(5,4),
  p_h numeric(5,4), p_d numeric(5,4), p_a numeric(5,4), p_over25 numeric(5,4),
  source      text not null default 'model', -- model | blend (model + bookmaker odds)
  as_of       timestamptz not null default now()
);
create index if not exists match_model_event_idx on fpl.match_model (event);

-- Compact projections: each player's numbers for the next 6 Gameweeks. Rebuilt daily.
create table if not exists fpl.projections (
  player_id   integer  not null,
  gw          smallint not null,
  n_matches   smallint not null default 1,
  p_play      numeric(4,3),   -- any minutes
  p_start     numeric(4,3),
  p_60        numeric(4,3),   -- 60+ minutes (in at least one match)
  x_mins      numeric(5,1),
  p_goal      numeric(4,3),
  p_assist    numeric(4,3),
  p_cs        numeric(4,3),
  p_dc        numeric(4,3),   -- defensive contribution points
  p_bonus     numeric(4,3),   -- any bonus
  xg          numeric(5,3),
  xa          numeric(5,3),
  xpts        numeric(5,2),   -- expected points (mean of the simulations)
  p10         smallint,       -- a bad day (10th percentile)
  p50         smallint,
  p90         smallint,       -- a good day (90th percentile)
  p_return    numeric(4,3),   -- 4+ points
  p_haul      numeric(4,3),   -- 10+ points
  model       text not null default 'mg1',
  made_at     timestamptz not null default now(),
  primary key (player_id, gw)
);
create index if not exists projections_gw_idx on fpl.projections (gw);

-- Accuracy each finished Gameweek (forever; tiny). One row per model / benchmark.
create table if not exists fpl.accuracy (
  gw          smallint not null,
  model       text not null,          -- mg1 | form | fpl_ep
  n_players   integer not null,
  mae         numeric(5,3),
  rmse        numeric(5,3),
  corr        numeric(5,3),           -- rank correlation of predicted vs actual points
  top_hits    numeric(5,3),           -- share of the predicted top 20 who returned (4+)
  calib       jsonb,                  -- predicted vs actual return rate in bins
  made_at     timestamptz not null default now(),
  primary key (gw, model)
);

-- Projections for finished Gameweeks are deleted 30 days after they finish.
create or replace function fpl.prune_projections() returns integer
language plpgsql security definer set search_path = fpl as $$
declare n integer;
begin
  delete from fpl.projections p using fpl.events e
   where e.id = p.gw and e.finished and e.deadline_utc < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;

grant select, insert, update, delete on fpl.match_model, fpl.projections, fpl.accuracy to service_role;
grant select on fpl.match_model, fpl.projections, fpl.accuracy to authenticated;
grant execute on function fpl.prune_projections() to service_role;
do $$
declare t text;
begin
  foreach t in array array['match_model','projections','accuracy'] loop
    execute format('alter table fpl.%I enable row level security', t);
    execute format('drop policy if exists owner_read on fpl.%I', t);
    execute format('create policy owner_read on fpl.%I for select to authenticated using (public.is_owner())', t);
  end loop;
end $$;
