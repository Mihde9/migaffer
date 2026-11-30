-- MiGaffer Phase 6: phone notifications. Run after 0003. Safe to re-run.

-- One row per phone/browser you turned notifications on from.
create table if not exists fpl.push_subscriptions (
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  device     text,                          -- e.g. "iPhone", "Android", "Windows" (for Settings)
  created_at timestamptz not null default now(),
  last_ok    timestamptz
);

-- Every notification sent (or held for quiet hours). The key stops the same alert going out twice.
create table if not exists fpl.notifications_log (
  key        text primary key,              -- e.g. deadline24_gw14, price_2026-11-28, summary_gw13
  kind       text not null,                 -- deadline | injury | price | fixtures | chips | summary | test
  title      text not null,
  body       text not null,
  url        text,
  created_at timestamptz not null default now(),
  sent_at    timestamptz,                   -- null = waiting for quiet hours to end
  delivered  smallint not null default 0
);
create index if not exists notifications_log_created_idx on fpl.notifications_log (created_at desc);

grant select, insert, update, delete on fpl.push_subscriptions, fpl.notifications_log to service_role;
grant select, insert, delete on fpl.push_subscriptions to authenticated;
grant select on fpl.notifications_log to authenticated;

alter table fpl.push_subscriptions enable row level security;
alter table fpl.notifications_log enable row level security;
drop policy if exists owner_all on fpl.push_subscriptions;
create policy owner_all on fpl.push_subscriptions for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
drop policy if exists owner_read on fpl.notifications_log;
create policy owner_read on fpl.notifications_log for select to authenticated using (public.is_owner());
-- The app may queue a test notification (delivered by the next job, through the real push path).
grant insert on fpl.notifications_log to authenticated;
drop policy if exists owner_test on fpl.notifications_log;
create policy owner_test on fpl.notifications_log for insert to authenticated
  with check (public.is_owner() and kind = 'test' and sent_at is null);

-- Default alert switches (all on) if none saved yet.
update fpl.settings
   set alerts = '{"deadline": true, "injury": true, "price": true, "fixtures": true, "chips": true, "summary": true}'::jsonb
 where id = 1 and (alerts is null or alerts = '{}'::jsonb);
