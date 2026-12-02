-- MiGaffer 0007: your transfer rules (Transfers tab): players to keep, must buy, or avoid.
-- Used by the daily plan and by re-planning in the app. Safe to run again.
alter table fpl.settings add column if not exists plan_rules jsonb not null default '{}'::jsonb;
