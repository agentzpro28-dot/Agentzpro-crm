-- pgTAP tests for supabase/migrations/20261222120000_mobile_push.sql. Run with:
--
--     supabase test db
--
-- Covers: a lead save never fails because of push, one outbox row per lead, one batch per insert statement, whole
-- batches per claim, lease and stale rules, finishing a claim, the timers, recipients, and receipts.
-- Two workers claiming at the same moment need two connections, so that is not covered here. It was checked by hand on
-- PostgreSQL 17 (2026-12-22): 8 parallel claims over 21 batches (2,100 leads), no batch split or handed out twice.

begin;

select plan(33);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'push-owner@example.com'),
  ('00000000-0000-0000-0000-0000000000a2', 'push-telecaller@example.com');
insert into public.tenants (tenant_id, tenant_name, tenant_status, timezone) values
  ('10000000-0000-0000-0000-0000000000a1', 'Push Tenant', 'active', 'Asia/Kolkata');
insert into public.profiles (user_id, full_name, phone_number, professional_role) values
  ('00000000-0000-0000-0000-0000000000a1', 'Owner', '9990000201', 'Agent'),
  ('00000000-0000-0000-0000-0000000000a2', 'Telecaller', '9990000202', 'Agent');
insert into public.tenant_memberships (tenant_id, user_id, membership_role, membership_status) values
  ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'owner', 'active'),
  ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2', 'employee', 'active');
insert into public.tenants_subscriptions (tenant_id, subscription_status, trial_started_at, trial_ends_at) values
  ('10000000-0000-0000-0000-0000000000a1', 'trialing', now(), now() + interval '14 days');

-- Saves p_count leads in ONE statement and returns their batch id.
create function pg_temp.save_leads(p_count integer) returns uuid language plpgsql as $$
declare v_id uuid; v_batch uuid;
begin
  with saved as (
    insert into public.lead_data (tenant_id, lead_source, label_source, lead_created_time, field_data)
    select '10000000-0000-0000-0000-0000000000a1', 'telecaller', 'telecaller', now(),
      jsonb_build_array(jsonb_build_object('name', 'full_name', 'values', jsonb_build_array('Lead ' || n)))
    from generate_series(1, p_count) as n
    returning id
  ) select id into v_id from saved limit 1;
  select batch_id into v_batch from public.lead_push_events where lead_id = v_id;
  return v_batch;
end $$;

-- Counts the worker wake-ups instead of calling the network. Rolled back with everything else.
create table public.test_wakes (path text);
create or replace function private.invoke_scheduled_worker(p_path text) returns bigint language plpgsql set search_path = '' as $$
begin insert into public.test_wakes values (p_path); return 1; end $$;

create temp table t (name text primary key, batch uuid, claim jsonb);

-- 1. The trigger
insert into t (name, batch) values ('three', pg_temp.save_leads(3));
select is((select count(*)::int from public.lead_push_events where batch_id = (select batch from t where name = 'three')), 3, 'one statement saving 3 leads makes 3 events in one batch');
select is((select count(*)::int from public.test_wakes), 1, 'one statement wakes the worker once');
insert into t (name, batch) values ('one', pg_temp.save_leads(1));
select ok((select batch from t where name = 'one') <> (select batch from t where name = 'three'), 'a separate save is a separate batch');
select is((select count(*)::int from public.lead_push_events), (select count(*)::int from public.lead_data), 'exactly one event per lead');
insert into public.lead_data (tenant_id, lead_source, lead_created_time, field_data) select tenant_id, lead_source, lead_created_time, field_data from public.lead_data where false;
select is((select count(*)::int from public.test_wakes), 2, 'a statement that inserted nothing wakes nobody');
update public.lead_data set status = 'Working';
select is((select count(*)::int from public.test_wakes), 2, 'updating leads makes no event and no wake-up');

-- 2. Claims take whole batches, oldest first. now() is the same for the whole test transaction, so the first batch is
-- made older by hand.
update public.lead_push_events set created_at = now() - interval '1 minute' where batch_id = (select batch from t where name = 'three');
update t set claim = public.claim_lead_push_events(1, 300) where name = 'three';
select is((select jsonb_array_length(claim -> 'batches') from t where name = 'three'), 1, 'a claim of one batch returns one batch');
select is((select jsonb_array_length(claim #> '{batches,0,leads}') from t where name = 'three'), 3, 'the batch comes whole: all 3 leads');
update t set claim = public.claim_lead_push_events(50, 300) where name = 'one';
select is((select claim #>> '{batches,0,batchId}' from t where name = 'one'), (select batch::text from t where name = 'one'), 'the next claim gets only the other batch');
select is(jsonb_array_length(public.claim_lead_push_events(50, 300) -> 'batches'), 0, 'nothing is handed out twice');
select ok(not private.lead_push_worker_has_work(), 'a fresh claim is not work for the timer');

-- 3. Finishing
select is(public.finish_lead_push_events(gen_random_uuid(), (select jsonb_build_array(jsonb_build_object('tenantId', '10000000-0000-0000-0000-0000000000a1', 'batchId', batch, 'status', 'sent')) from t where name = 'three')), 0, 'another claim token cannot finish a batch');
select is(public.finish_lead_push_events((select (claim ->> 'claimToken')::uuid from t where name = 'three'), (select jsonb_build_array(jsonb_build_object('tenantId', '10000000-0000-0000-0000-0000000000a1', 'batchId', batch, 'status', 'sent')) from t where name = 'three')), 3, 'the claim finishes its batch');
select is(public.finish_lead_push_events((select (claim ->> 'claimToken')::uuid from t where name = 'one'), (select jsonb_build_array(jsonb_build_object('tenantId', '10000000-0000-0000-0000-0000000000a1', 'batchId', batch, 'status', 'pending')) from t where name = 'one')), 1, 'a batch can be put back for another try');
select ok(private.lead_push_worker_has_work(), 'a batch put back is work again');

-- 4. Crashed worker and stale leads
select public.claim_lead_push_events(50, 300);
update public.lead_push_events set claimed_at = now() - interval '10 minutes' where status = 'claimed';
select ok(private.lead_push_worker_has_work(), 'an expired claim is work for the timer');
select is(jsonb_array_length(public.claim_lead_push_events(50, 300) -> 'batches'), 1, 'an expired claim is taken again');
update public.lead_push_events set claimed_at = now() - interval '10 minutes', created_at = now() - interval '61 minutes' where status = 'claimed';
select is(jsonb_array_length(public.claim_lead_push_events(50, 300) -> 'batches'), 0, 'an expired claim older than an hour is not sent');
select is((select status from public.lead_push_events where batch_id = (select batch from t where name = 'one')), 'skipped', 'it is skipped instead');
insert into t (name, batch) values ('stale', pg_temp.save_leads(1));
update public.lead_push_events set created_at = now() - interval '61 minutes' where batch_id = (select batch from t where name = 'stale');
select is(jsonb_array_length(public.claim_lead_push_events(50, 300) -> 'batches'), 0, 'a lead waiting over an hour is skipped');

-- 5. The call-in telecaller is known when the worker reads the lead, although it is set after the insert
do $$ begin perform public.create_call_in_lead('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2', 'Call In', '9812345670', null, 'Project', null, null, null); end $$;
select is(public.claim_lead_push_events(50, 300) #>> '{batches,0,leads,0,assigned_user_id}', '00000000-0000-0000-0000-0000000000a2', 'the claim carries the telecaller who added the call-in lead');

-- 6. Recipients, reminders, receipts
insert into public.mobile_push_tokens (tenant_id, user_id, token, platform, updated_at) values
  ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'ExponentPushToken[owner]', 'android', now() - interval '1 hour'),
  ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2', 'ExpoPushToken[tele]', 'ios', now() + interval '1 hour'),
  ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000ff', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'ios', now());
select is(jsonb_array_length(public.list_mobile_push_recipients(array['10000000-0000-0000-0000-0000000000a1']::uuid[])), 2, 'a phone whose member left the company is not listed');
select is(public.list_mobile_push_recipients(array['10000000-0000-0000-0000-0000000000a1']::uuid[]) #>> '{0,isInternal}', 'false', 'the access facts are included');
select is(public.list_mobile_push_reminders('{}'::uuid[]), '[]'::jsonb, 'no reminders answers an empty list');
insert into public.mobile_push_receipts (ticket_id, token) values ('r1', 'ExponentPushToken[owner]'), ('r2', 'ExpoPushToken[tele]'), ('r3', 'ExpoPushToken[x]');
select public.finish_mobile_push_receipts(array['r1', 'r2'], array['r1', 'r2']);
select ok(not exists (select 1 from public.mobile_push_tokens where token = 'ExponentPushToken[owner]'), 'a gone phone is removed');
select ok(exists (select 1 from public.mobile_push_tokens where token = 'ExpoPushToken[tele]'), 'a phone registered again after the push stays');
select is((select string_agg(ticket_id, ',') from public.mobile_push_receipts), 'r3', 'only handled receipts are removed');

-- 7. Timers
delete from public.test_wakes;
update public.lead_push_events set status = 'sent', claimed_at = null, claim_token = null;
select ok(private.run_lead_push_timer('2026-12-22 10:07+00') is null, 'the lead timer sleeps when nothing waits');
select ok(private.run_lead_push_timer('2026-12-22 10:15+00') is not null, 'the lead timer has a safety run every 15 minutes');

-- 8. Push can never fail a lead save
create or replace function private.invoke_scheduled_worker(p_path text) returns bigint language plpgsql as $$ begin raise exception 'wake is broken'; end $$;
select lives_ok($$ select pg_temp.save_leads(1) $$, 'a broken wake-up does not fail the save');
select is((select count(*)::int from public.lead_push_events where status = 'pending'), 1, 'and the event is still saved for the timer');
alter table public.lead_push_events add constraint test_broken check (false) not valid;
select lives_ok($$ select pg_temp.save_leads(2) $$, 'a broken outbox does not fail the save');
select is((select count(*)::int from public.lead_data as l where not exists (select 1 from public.lead_push_events as e where e.lead_id = l.id)), 2, 'and the leads are really saved');

select * from finish();
rollback;
