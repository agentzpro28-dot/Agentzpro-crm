-- Scenario check for supabase/migrations/20261222120000_mobile_push.sql: saves one call-in lead in a TEST company with
-- the real functions, follows its push event to the end, then rolls everything back (begin ... rollback): no lead, no
-- event and no wake-up stays (pg_net sends only after a commit). Run only after the migration is applied, only on the
-- owner's OK, and only with a test company's tenant id (never BRIQ FOUNDATION).
-- Each check raises an exception on failure; the final notice MOBILE_PUSH_SCENARIO_PASSED means every check passed.
--
-- Before running: replace TEST_TENANT_ID below (one place) with the test company's tenant_id.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '20s';
create temporary table scenario_input on commit drop as select 'TEST_TENANT_ID'::uuid as tenant_id;

do $$
declare
  v_tenant uuid := (select tenant_id from scenario_input);
  v_user uuid;
  v_lead uuid;
  v_batch uuid;
  v_claim jsonb;
  v_found jsonb;
begin
  if v_tenant::text like 'aaec9489%' then
    raise exception 'Refused: this is BRIQ FOUNDATION (real leads). Use a test company.';
  end if;
  select user_id into v_user from public.tenant_memberships
  where tenant_id = v_tenant and membership_status = 'active' order by membership_role = 'owner' desc limit 1;
  if v_user is null then raise exception 'No active member in tenant %', v_tenant; end if;

  -- The insert create_call_in_lead makes, without its "Came from" rules (they depend on the company's connections).
  insert into public.lead_data (tenant_id, lead_source, label_source, lead_created_time, field_data)
  values (v_tenant, 'telecaller', 'telecaller', now(),
    '[{"name":"full_name","values":["Push scenario"]},{"name":"phone_number","values":["+910000000000"]}]')
  returning id into v_lead;
  update public.lead_data set assigned_user_id = v_user where id = v_lead;

  select batch_id into v_batch from public.lead_push_events where lead_id = v_lead and tenant_id = v_tenant and status = 'pending';
  if v_batch is null then raise exception 'The lead has no waiting push event'; end if;
  if not private.lead_push_worker_has_work() then raise exception 'The timer does not see the waiting event'; end if;

  v_claim := public.claim_lead_push_events(200, 300);
  select b into v_found from jsonb_array_elements(v_claim -> 'batches') as b where b ->> 'batchId' = v_batch::text;
  if v_found is null then raise exception 'The claim did not return the lead''s batch'; end if;
  if v_found #>> '{leads,0,lead_name}' <> 'Push scenario' or v_found #>> '{leads,0,assigned_user_id}' <> v_user::text then
    raise exception 'The claimed lead is wrong: %', v_found;
  end if;
  if public.finish_lead_push_events((v_claim ->> 'claimToken')::uuid,
       jsonb_build_array(jsonb_build_object('tenantId', v_tenant, 'batchId', v_batch, 'status', 'sent'))) <> 1 then
    raise exception 'The batch was not finished';
  end if;

  insert into public.mobile_push_tokens (tenant_id, user_id, token, platform) values (v_tenant, v_user, 'ExponentPushToken[scenario]', 'android');
  if not exists (select 1 from jsonb_array_elements(public.list_mobile_push_recipients(array[v_tenant])) as r where r ->> 'token' = 'ExponentPushToken[scenario]') then
    raise exception 'The registered phone is not a recipient';
  end if;

  delete from public.lead_data where id = v_lead;
  if exists (select 1 from public.lead_push_events where lead_id = v_lead) then raise exception 'Deleting a lead left its event'; end if;
  raise notice 'MOBILE_PUSH_SCENARIO_PASSED';
end $$;

rollback;
