-- MiGaffer Phase 7: verdicts you record after Claude checks the team news. Run after 0005. Safe to re-run.
-- A verdict applies to one Gameweek (the next deadline) and changes that week's projections:
--   out   -> the player is projected not to play
--   doubt -> about a 50% chance of playing
--   fit   -> expected to play (overrides an FPL flag)
create table if not exists fpl.verdicts (
  player_id  integer  not null,
  gw         smallint not null,
  verdict    text     not null check (verdict in ('fit', 'doubt', 'out')),
  note       text,
  source     text     not null default 'claude',
  created_at timestamptz not null default now(),
  primary key (player_id, gw)
);

grant select, insert, update, delete on fpl.verdicts to service_role, authenticated;
alter table fpl.verdicts enable row level security;
drop policy if exists owner_all on fpl.verdicts;
create policy owner_all on fpl.verdicts for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
