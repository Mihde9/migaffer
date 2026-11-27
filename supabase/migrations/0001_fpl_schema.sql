-- MiGaffer: its own schema `fpl` inside MiPred's Supabase project. Safe to re-run.
-- Run in Supabase -> SQL Editor. Then: Project Settings -> Data API -> Exposed schemas: add `fpl`.
--
-- Access, same model as MiPred:
--   service_role  (GitHub Actions, Edge Functions): full access, bypasses RLS
--   authenticated (you, logged in): read everything; write only your own squads, moves and settings
--   anon          (not logged in): nothing
-- The owner check reuses MiPred's public.is_owner() (the app_owner allow-list).

create schema if not exists fpl;

-- ---------------------------------------------------------------- FPL reference data (from the jobs)

create table if not exists fpl.meta (
  key        text primary key,          -- 'rules', 'last_sync', 'last_team_sync', ...
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists fpl.events (
  id           smallint primary key,    -- Gameweek
  deadline_utc timestamptz not null,
  finished     boolean not null default false,
  data_checked boolean not null default false,
  is_current   boolean not null default false,
  is_next      boolean not null default false,
  average_score smallint,
  highest_score smallint
);

create table if not exists fpl.teams (
  id         smallint primary key,
  code       smallint not null,
  name       text not null,
  short_name text not null,
  strength   smallint
);

create table if not exists fpl.players (
  id            integer primary key,
  code          integer,
  web_name      text not null,
  first_name    text,
  second_name   text,
  team          smallint not null references fpl.teams(id),
  pos           text not null check (pos in ('GKP','DEF','MID','FWD')),
  now_cost      smallint not null,      -- tenths of £m
  cost_change_start smallint,
  status        text not null,          -- a, d, i, s, u, n
  chance_next   smallint,               -- % chance of playing next round (null = no flag)
  news          text,
  news_added    timestamptz,
  selected_by   numeric(5,2),
  form          numeric(4,1),
  points_per_game numeric(4,1),
  total_points  smallint,
  minutes       integer,
  starts        smallint,
  ep_next       numeric(4,1),
  xg90          numeric(5,2),
  xa90          numeric(5,2),
  dc90          numeric(5,2),
  saves90       numeric(5,2),
  pen_order     smallint,
  corner_order  smallint,
  fk_order      smallint,
  transfers_in_event  integer,
  transfers_out_event integer,
  price_change_percent  numeric(6,1),
  price_change_projections jsonb,       -- FPL's official predictor: [{offset, projected_percent, likelihood}]
  price_change_locked_until timestamptz,
  updated_at    timestamptz not null default now()
);
create index if not exists players_team_idx on fpl.players (team);

create table if not exists fpl.fixtures (
  id          integer primary key,
  event       smallint,                 -- null = not yet scheduled (possible blank/double later)
  kickoff_utc timestamptz,
  team_h      smallint not null references fpl.teams(id),
  team_a      smallint not null references fpl.teams(id),
  team_h_difficulty smallint,
  team_a_difficulty smallint,
  started     boolean not null default false,
  finished    boolean not null default false,
  team_h_score smallint,
  team_a_score smallint
);
create index if not exists fixtures_event_idx on fpl.fixtures (event);

-- ---------------------------------------------------------------- my team

-- One row per saved squad version.
--   kind = 'official' : rebuilt from FPL's public data (overwritten on each sync)
--   kind = 'working'  : what MiGaffer believes is in the FPL app right now (official + your edits / "Mark as made")
--   kind = 'whatif'   : sandboxes you create; never touch the real one
create table if not exists fpl.squads (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('official','working','whatif')),
  name        text not null default '',
  gw          smallint not null,        -- the Gameweek this squad is for (the next deadline)
  picks       jsonb not null,           -- [{element, position, is_captain, is_vice_captain, purchase_price, selling_price}]
  bank        smallint not null,        -- tenths of £m
  free_transfers smallint not null,
  chips_left  jsonb not null default '[]',  -- [{name, half, start_event, stop_event}]
  pending     jsonb not null default '[]',  -- moves made since the official snapshot
  updated_at  timestamptz not null default now()
);
create unique index if not exists squads_one_official on fpl.squads (kind) where kind in ('official','working');

-- Every suggestion / manual change you mark as made (transfer, captain, chip, bench).
create table if not exists fpl.moves (
  id         uuid primary key default gen_random_uuid(),
  gw         smallint not null,
  kind       text not null check (kind in ('transfer','captain','vice','chip','bench','edit')),
  payload    jsonb not null,
  source     text not null default 'manual',   -- manual | suggestion
  created_at timestamptz not null default now(),
  reverted   boolean not null default false
);
create index if not exists moves_gw_idx on fpl.moves (gw);

-- Differences found after each deadline between the working squad and the official picks.
create table if not exists fpl.deadline_checks (
  gw          smallint primary key,
  differences jsonb not null,
  checked_at  timestamptz not null default now()
);

create table if not exists fpl.settings (
  id          smallint primary key default 1 check (id = 1),
  team_id     integer,                  -- your FPL Team ID (public, not a secret)
  league_ids  integer[] not null default '{}',
  plan_horizon smallint not null default 5,
  hit_margin  numeric(3,1) not null default 2.0,
  alerts      jsonb not null default '{}',
  quiet_start time not null default '23:00',
  quiet_end   time not null default '07:00',
  updated_at  timestamptz not null default now()
);
insert into fpl.settings (id) values (1) on conflict do nothing;

-- Job runs (for "Last updated" and catch-up).
create table if not exists fpl.job_runs (
  id          bigint generated always as identity primary key,
  job         text not null,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  ok          boolean,
  detail      jsonb
);
create index if not exists job_runs_job_idx on fpl.job_runs (job, started_at desc);

-- ---------------------------------------------------------------- privileges and RLS

grant usage on schema fpl to service_role, authenticated;
grant select, insert, update, delete on all tables in schema fpl to service_role;
grant usage, select on all sequences in schema fpl to service_role;
grant select on all tables in schema fpl to authenticated;
grant insert, update, delete on fpl.squads, fpl.moves to authenticated;
grant update on fpl.settings to authenticated;
revoke all on all tables in schema fpl from anon;
alter default privileges in schema fpl grant select, insert, update, delete on tables to service_role;
alter default privileges in schema fpl grant usage, select on sequences to service_role;
alter default privileges in schema fpl grant select on tables to authenticated;

do $$
declare t text;
begin
  foreach t in array array['meta','events','teams','players','fixtures','squads','moves',
                           'deadline_checks','settings','job_runs'] loop
    execute format('alter table fpl.%I enable row level security', t);
    execute format('drop policy if exists owner_read on fpl.%I', t);
    execute format('create policy owner_read on fpl.%I for select to authenticated using (public.is_owner())', t);
  end loop;
end $$;

drop policy if exists owner_write on fpl.squads;
create policy owner_write on fpl.squads for all to authenticated
  using (public.is_owner() and kind in ('working','whatif'))
  with check (public.is_owner() and kind in ('working','whatif'));

drop policy if exists owner_write on fpl.moves;
create policy owner_write on fpl.moves for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

drop policy if exists owner_write on fpl.settings;
create policy owner_write on fpl.settings for update to authenticated
  using (public.is_owner()) with check (public.is_owner());

-- Size check for MiGaffer's share of the 500 MB.
create or replace function fpl.schema_size_mb() returns numeric
language sql stable security definer set search_path = fpl as $$
  select round(sum(pg_total_relation_size(c.oid)) / 1024.0 / 1024.0, 2)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'fpl' and c.relkind = 'r';
$$;
grant execute on function fpl.schema_size_mb() to service_role, authenticated;
