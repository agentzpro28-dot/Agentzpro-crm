-- Phone push notifications for the mobile app (sent by the CRM server through Expo's push service).
--
-- Additive only. No existing table, function, trigger or timer changes, no lead row is updated or deleted, and no lead
-- platform's own code is touched. New objects:
--   public.mobile_push_tokens    each phone's Expo push key and the member it belongs to (like push_subscriptions).
--   public.lead_push_events      outbox: one row per new lead, waiting for its "New lead" push.
--   public.mobile_push_receipts  tickets Expo gave for sent pushes, checked about 15 minutes later.
--   trigger lead_data_push_insert on lead_data: covers every lead source, because every source inserts into lead_data.
--   timers crm-lead-push, crm-mobile-push-receipts, crm-mobile-push-cleanup.
--
-- A lead save can never fail because of push: the trigger's two steps each swallow their own errors, separately, so a
-- failed wake-up keeps the saved event (the every-minute timer then sends it).
--
-- One notification per insert statement: batch_id is one uuid per trigger call. A claim always takes whole batches, so
-- an import can never be split into several "{n} new leads arrived" notifications.
--
-- Undo: supabase/rollbacks/20261222120000_mobile_push.rollback.sql
-- Check after applying (read-only): scripts/sql/mobile-push-verify.sql

begin;
-- The trigger and the foreign key need a short lock on lead_data. Fail cleanly instead of queueing lead saves behind it.
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Phones
-- ---------------------------------------------------------------------------
create table public.mobile_push_tokens (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(tenant_id) on delete cascade,
  user_id uuid not null,
  -- The same three shapes expo-server-sdk's isExpoPushToken accepts.
  token text not null unique check (
    length(token) <= 200
    and (token ~ '^(ExponentPushToken|ExpoPushToken)\[.*\]$'
      or token ~* '^[a-z0-9]{8}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{12}$')),
  platform text not null check (platform in ('android', 'ios')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mobile_push_tokens_user_idx on public.mobile_push_tokens (tenant_id, user_id);
-- updated_at = when the phone last registered. A late "device gone" receipt never removes a key registered after it.
create trigger mobile_push_tokens_set_updated_at before update on public.mobile_push_tokens
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. New-lead outbox
-- ---------------------------------------------------------------------------
create table public.lead_push_events (
  lead_id uuid primary key references public.lead_data(id) on delete cascade,
  tenant_id uuid not null references public.tenants(tenant_id) on delete cascade,
  batch_id uuid not null,
  status text not null default 'pending' check (status in ('pending', 'claimed', 'sent', 'skipped')),
  claimed_at timestamptz,
  claim_token uuid,
  created_at timestamptz not null default now(),
  constraint lead_push_events_claim_check check (
    (status = 'claimed') = (claim_token is not null) and (status = 'claimed') = (claimed_at is not null))
);
create index lead_push_events_open_idx on public.lead_push_events (created_at) where status in ('pending', 'claimed');
-- Every claim and finish looks rows up by claim_token alone; without this each lead save would scan a week of events.
create index lead_push_events_claim_idx on public.lead_push_events (claim_token) where claim_token is not null;
create index lead_push_events_batch_idx on public.lead_push_events (batch_id, tenant_id);
create index lead_push_events_tenant_idx on public.lead_push_events (tenant_id);

-- ---------------------------------------------------------------------------
-- 3. Receipts
-- ---------------------------------------------------------------------------
create table public.mobile_push_receipts (
  ticket_id text primary key check (length(ticket_id) <= 200),
  token text not null check (length(token) <= 200),
  sent_at timestamptz not null default now()
);
create index mobile_push_receipts_sent_idx on public.mobile_push_receipts (sent_at);

alter table public.mobile_push_tokens enable row level security;
alter table public.mobile_push_tokens force row level security;
alter table public.lead_push_events enable row level security;
alter table public.lead_push_events force row level security;
alter table public.mobile_push_receipts enable row level security;
alter table public.mobile_push_receipts force row level security;
revoke all on table public.mobile_push_tokens, public.lead_push_events, public.mobile_push_receipts from public, anon, authenticated;
grant select, insert, update, delete on table public.mobile_push_tokens, public.lead_push_events, public.mobile_push_receipts to service_role;

-- ---------------------------------------------------------------------------
-- 4. The trigger
-- ---------------------------------------------------------------------------
create or replace function public.enqueue_lead_push()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_batch uuid := pg_catalog.gen_random_uuid();
  v_saved integer := 0;
begin
  begin
    insert into public.lead_push_events (lead_id, tenant_id, batch_id)
    select new_rows.id, new_rows.tenant_id, v_batch from new_rows
    on conflict do nothing;
    get diagnostics v_saved = row_count;
  exception when others then
    v_saved := 0; -- push must never fail a lead save
  end;

  -- A statement trigger also fires when a statement inserted nothing (a duplicate lead): nothing to send then.
  if v_saved > 0 then
    begin
      perform private.invoke_scheduled_worker('/api/queues/leads/push');
    exception when others then
      null; -- the event is saved; crm-lead-push wakes the worker within a minute
    end;
  end if;
  return null;
end;
$$;
revoke all on function public.enqueue_lead_push() from public, anon, authenticated;

create trigger lead_data_push_insert after insert on public.lead_data
  referencing new table as new_rows
  for each statement execute function public.enqueue_lead_push();

-- ---------------------------------------------------------------------------
-- 5. Worker functions (service role). They answer one json value, so the API's row limit can never cut a list short.
-- ---------------------------------------------------------------------------

-- Takes up to p_max_batches whole batches, oldest first, with each lead as it is now (the call-in form sets the
-- telecaller after inserting the lead). Claims run one at a time (advisory lock, a few milliseconds): row-level
-- SKIP LOCKED could hand two workers parts of one batch, which would send one import as two notifications.
-- A claim whose worker died is taken again after p_lease_seconds. Leads waiting over an hour are skipped.
create or replace function public.claim_lead_push_events(p_max_batches integer default 50, p_lease_seconds integer default 300)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_token uuid := pg_catalog.gen_random_uuid();
  v_lease_cutoff timestamptz;
  v_batches jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('public.claim_lead_push_events', 0));
  v_lease_cutoff := pg_catalog.clock_timestamp() - pg_catalog.make_interval(secs => greatest(p_lease_seconds, 60));

  update public.lead_push_events as e
  set status = 'skipped', claimed_at = null, claim_token = null
  where (e.status = 'pending' or (e.status = 'claimed' and e.claimed_at <= v_lease_cutoff))
    and e.created_at < pg_catalog.now() - interval '1 hour';

  with picked as (
    select e.tenant_id, e.batch_id
    from public.lead_push_events as e
    where e.status = 'pending' or (e.status = 'claimed' and e.claimed_at <= v_lease_cutoff)
    group by e.tenant_id, e.batch_id
    order by min(e.created_at), e.batch_id, e.tenant_id
    limit least(greatest(p_max_batches, 1), 200)
  )
  update public.lead_push_events as e
  set status = 'claimed', claimed_at = pg_catalog.clock_timestamp(), claim_token = v_token
  from picked
  where e.tenant_id = picked.tenant_id and e.batch_id = picked.batch_id
    and (e.status = 'pending' or (e.status = 'claimed' and e.claimed_at <= v_lease_cutoff));

  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('tenantId', b.tenant_id, 'batchId', b.batch_id, 'leads', b.leads)
                              order by b.first_saved, b.batch_id, b.tenant_id)
  into v_batches
  from (
    select e.tenant_id, e.batch_id, min(e.created_at) as first_saved,
           pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'lead_name', l.lead_name, 'lead_source', l.lead_source, 'lead_platform', l.lead_platform,
             'assigned_user_id', l.assigned_user_id) order by l.created_at desc, l.id desc) as leads
    from public.lead_push_events as e
    join public.lead_data as l on l.id = e.lead_id and l.tenant_id = e.tenant_id
    where e.claim_token = v_token
    group by e.tenant_id, e.batch_id
  ) as b;

  return pg_catalog.jsonb_build_object('claimToken', v_token, 'batches', coalesce(v_batches, '[]'::jsonb));
end;
$$;

-- Records what happened to each claimed batch: 'sent', 'skipped' (nobody to tell) or 'pending' (Expo could not be
-- reached: try again). Only rows still held by this claim change. p_results: [{ tenantId, batchId, status }].
create or replace function public.finish_lead_push_events(p_claim_token uuid, p_results jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  update public.lead_push_events as e
  set status = r.status, claimed_at = null, claim_token = null
  from pg_catalog.jsonb_to_recordset(p_results) as r("tenantId" uuid, "batchId" uuid, status text)
  where e.claim_token = p_claim_token and e.tenant_id = r."tenantId" and e.batch_id = r."batchId"
    and r.status in ('sent', 'skipped', 'pending');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- The phones of these companies with the facts evaluateCrmAccess (src/lib/server/auth/access.ts) needs. The rule itself
-- stays in that one place; this function only reads. A key whose member left the company has no membership: not listed.
create or replace function public.list_mobile_push_recipients(p_tenant_ids uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'tenantId', k.tenant_id, 'userId', k.user_id, 'token', k.token,
    'membershipStatus', m.membership_status, 'tenantStatus', t.tenant_status,
    'subscriptionStatus', s.subscription_status, 'trialEndsAt', s.trial_ends_at,
    'currentPeriodEndsAt', s.current_period_ends_at, 'isInternal', s.is_internal is true) order by k.tenant_id, k.id), '[]'::jsonb)
  from public.mobile_push_tokens as k
  join public.tenant_memberships as m on m.tenant_id = k.tenant_id and m.user_id = k.user_id
  join public.tenants as t on t.tenant_id = k.tenant_id
  join public.tenants_subscriptions as s on s.tenant_id = k.tenant_id
  where k.tenant_id = any (p_tenant_ids)
$$;

-- Task title and lead name for the reminder pushes.
create or replace function public.list_mobile_push_reminders(p_notification_ids uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', n.id, 'tenantId', n.tenant_id, 'userId', n.user_id, 'kind', n.kind,
    'title', task.title, 'leadName', l.lead_name) order by n.id), '[]'::jsonb)
  from public.task_notifications as n
  left join public.lead_tasks as task on task.tenant_id = n.tenant_id and task.id = n.task_id
  left join public.lead_data as l on l.tenant_id = n.tenant_id and l.id = n.lead_id
  where n.id = any (p_notification_ids)
$$;

-- Removes the handled receipts, and the keys of phones Expo says are gone. A key the phone registered again after that
-- push was sent stays.
create or replace function public.finish_mobile_push_receipts(p_handled text[], p_unregistered text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.mobile_push_tokens as k
  using public.mobile_push_receipts as r
  where r.ticket_id = any (p_unregistered) and k.token = r.token and k.updated_at <= r.sent_at;
  delete from public.mobile_push_receipts as r where r.ticket_id = any (p_handled) or r.ticket_id = any (p_unregistered);
end;
$$;

revoke all on function public.claim_lead_push_events(integer, integer) from public, anon, authenticated;
revoke all on function public.finish_lead_push_events(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.list_mobile_push_recipients(uuid[]) from public, anon, authenticated;
revoke all on function public.list_mobile_push_reminders(uuid[]) from public, anon, authenticated;
revoke all on function public.finish_mobile_push_receipts(text[], text[]) from public, anon, authenticated;
grant execute on function public.claim_lead_push_events(integer, integer) to service_role;
grant execute on function public.finish_lead_push_events(uuid, jsonb) to service_role;
grant execute on function public.list_mobile_push_recipients(uuid[]) to service_role;
grant execute on function public.list_mobile_push_reminders(uuid[]) to service_role;
grant execute on function public.finish_mobile_push_receipts(text[], text[]) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Timers: wake the server only when there is work (the pattern of 20261116120000), plus a regular safety run.
-- ---------------------------------------------------------------------------

-- True when claim_lead_push_events would change anything: a waiting row, or a claim older than its default lease.
create or replace function private.lead_push_worker_has_work()
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.lead_push_events as e
    where e.status = 'pending'
       or (e.status = 'claimed' and e.claimed_at <= pg_catalog.clock_timestamp() - interval '290 seconds'))
$$;

-- p_at is the job's start time; a parameter only so tests can choose the minute of the safety run.
create or replace function private.run_lead_push_timer(p_at timestamptz default now())
returns bigint language plpgsql set search_path = '' as $$
declare
  v_wake boolean := extract(minute from p_at)::integer % 15 = 0;
begin
  if not v_wake then
    begin
      v_wake := private.lead_push_worker_has_work();
    exception when others then
      raise warning 'crm-lead-push: work check failed (SQLSTATE %), waking the worker anyway', sqlstate;
      v_wake := true;
    end;
  end if;
  if v_wake then
    return private.invoke_scheduled_worker('/api/queues/leads/push');
  end if;
  return null;
end;
$$;

create or replace function private.run_mobile_push_receipts_timer(p_at timestamptz default now())
returns bigint language plpgsql set search_path = '' as $$
declare
  -- Runs every 15 minutes; the first run of each hour is the unconditional safety run.
  v_wake boolean := extract(minute from p_at)::integer < 15;
begin
  if not v_wake then
    begin
      v_wake := exists (select 1 from public.mobile_push_receipts as r
                        where r.sent_at <= pg_catalog.clock_timestamp() - interval '15 minutes' + interval '10 seconds');
    exception when others then
      raise warning 'crm-mobile-push-receipts: work check failed (SQLSTATE %), waking the worker anyway', sqlstate;
      v_wake := true;
    end;
  end if;
  if v_wake then
    return private.invoke_scheduled_worker('/api/queues/push/receipts');
  end if;
  return null;
end;
$$;

-- Expo keeps receipts 24 hours, so an older ticket can never be answered.
create or replace function private.purge_mobile_push_history()
returns void language plpgsql set search_path = '' as $$
begin
  delete from public.lead_push_events
  where status in ('sent', 'skipped') and created_at < pg_catalog.now() - interval '7 days';
  delete from public.mobile_push_receipts where sent_at < pg_catalog.now() - interval '1 day';
end;
$$;

-- Same access as the other private timer functions: only postgres (the cron job owner) may run these.
revoke all on function private.lead_push_worker_has_work() from public, anon, authenticated, service_role;
revoke all on function private.run_lead_push_timer(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.run_mobile_push_receipts_timer(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.purge_mobile_push_history() from public, anon, authenticated, service_role;

select cron.schedule('crm-lead-push', '* * * * *', $$ select private.run_lead_push_timer() $$);
select cron.schedule('crm-mobile-push-receipts', '*/15 * * * *', $$ select private.run_mobile_push_receipts_timer() $$);
-- 05:15 India time (cron.timezone is GMT). No other job runs at this minute (cron.job read on prod 2026-12-22).
select cron.schedule('crm-mobile-push-cleanup', '45 23 * * *', $$ select private.purge_mobile_push_history() $$);

notify pgrst, 'reload schema';

commit;
