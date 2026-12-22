-- Read-only check for supabase/migrations/20261222120000_mobile_push.sql. Run it on production right after applying.
-- It reads the catalogs and calls one read-only work check; it never wakes a worker and never writes. A clean run ends
-- with the NOTICE 'MOBILE_PUSH_VERIFIED'.

do $$
declare
  v_bad text;
begin
  select string_agg(n, ', ') into v_bad
  from unnest(array['mobile_push_tokens', 'lead_push_events', 'mobile_push_receipts']) as n
  where not exists (select 1 from pg_class c where c.oid = to_regclass('public.' || n) and c.relrowsecurity and c.relforcerowsecurity)
     or has_table_privilege('anon', 'public.' || n, 'select, insert, update, delete')
     or has_table_privilege('authenticated', 'public.' || n, 'select, insert, update, delete')
     or not has_table_privilege('service_role', 'public.' || n, 'select')
     or not has_table_privilege('service_role', 'public.' || n, 'insert')
     or not has_table_privilege('service_role', 'public.' || n, 'delete')
     or exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = n);
  if v_bad is not null then raise exception 'Table missing or readable by a browser: %', v_bad; end if;

  select string_agg(sig, ', ') into v_bad
  from (values ('public.claim_lead_push_events(integer,integer)', true), ('public.finish_lead_push_events(uuid,jsonb)', true),
    ('public.list_mobile_push_recipients(uuid[])', true), ('public.list_mobile_push_reminders(uuid[])', true),
    ('public.finish_mobile_push_receipts(text[],text[])', true), ('public.enqueue_lead_push()', null),
    ('private.lead_push_worker_has_work()', false), ('private.run_lead_push_timer(timestamptz)', false),
    ('private.run_mobile_push_receipts_timer(timestamptz)', false), ('private.purge_mobile_push_history()', false)) as f(sig, for_server)
  where to_regprocedure(sig) is null
     or has_function_privilege('anon', sig, 'execute') or has_function_privilege('authenticated', sig, 'execute')
     or (for_server is not null and has_function_privilege('service_role', sig, 'execute') <> for_server);
  if v_bad is not null then raise exception 'Function missing or wrong grants: %', v_bad; end if;

  if not exists (select 1 from pg_trigger where tgrelid = 'public.lead_data'::regclass and tgname = 'lead_data_push_insert'
      and tgenabled = 'O' and tgfoid = 'public.enqueue_lead_push()'::regprocedure) then
    raise exception 'The lead_data trigger is missing or switched off';
  end if;

  select string_agg(j.name, ', ') into v_bad
  from (values ('crm-lead-push', '* * * * *'), ('crm-mobile-push-receipts', '*/15 * * * *'), ('crm-mobile-push-cleanup', '45 23 * * *')) as j(name, schedule)
  where not exists (select 1 from cron.job where jobname = j.name and active and cron.job.schedule = j.schedule);
  if v_bad is not null then raise exception 'Timer missing or not active: %', v_bad; end if;

  raise notice 'MOBILE_PUSH_VERIFIED (lead pushes waiting now: %)', private.lead_push_worker_has_work();
end $$;
