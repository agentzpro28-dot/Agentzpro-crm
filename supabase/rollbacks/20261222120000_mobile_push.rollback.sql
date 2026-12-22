-- ROLLBACK for supabase/migrations/20261222120000_mobile_push.sql. Never applied automatically: this folder is not
-- supabase/migrations. Run by hand, only on the owner's explicit OK.
--
-- To only STOP phone pushes, do not run this: revoke the Expo access token on expo.dev instead.
--
-- It removes every object that migration created and nothing else. No lead row changes. The phones' saved keys are
-- deleted, so every member has to switch phone notifications on again if push comes back.
-- The app code may stay live: without these tables the device routes answer 500 and reminders still send web push.

begin;
set local lock_timeout = '5s';

-- First the parts that produce work, then what they use.
drop trigger if exists lead_data_push_insert on public.lead_data;
do $$
begin
  perform cron.unschedule(jobname) from cron.job
  where jobname in ('crm-lead-push', 'crm-mobile-push-receipts', 'crm-mobile-push-cleanup');
end;
$$;

drop function if exists public.enqueue_lead_push();
drop function if exists private.run_lead_push_timer(timestamptz);
drop function if exists private.run_mobile_push_receipts_timer(timestamptz);
drop function if exists private.lead_push_worker_has_work();
drop function if exists private.purge_mobile_push_history();
drop function if exists public.claim_lead_push_events(integer, integer);
drop function if exists public.finish_lead_push_events(uuid, jsonb);
drop function if exists public.list_mobile_push_recipients(uuid[]);
drop function if exists public.list_mobile_push_reminders(uuid[]);
drop function if exists public.finish_mobile_push_receipts(text[], text[]);
drop table if exists public.mobile_push_receipts;
drop table if exists public.lead_push_events;
drop table if exists public.mobile_push_tokens;

notify pgrst, 'reload schema';
commit;
