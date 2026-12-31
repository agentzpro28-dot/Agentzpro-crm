-- Undo of supabase/migrations/20261231120000_site_visits.sql.
-- Run only after the code that uses it (/site-visits and /api/site-visits) is reverted.
-- WARNING: saved pickup details and visit results are deleted. The visits themselves (tasks), the feedback notes, the
-- statuses and the timeline stay.
begin;
drop function if exists public.get_site_visits(uuid, uuid, jsonb);
drop function if exists public.record_site_visit_result(uuid, uuid, uuid, uuid, text, text, timestamptz);
drop function if exists public.set_site_visit_date(uuid, uuid, uuid, timestamptz);
drop function if exists public.reschedule_site_visit(uuid, uuid, uuid, uuid, timestamptz);
drop function if exists public.save_site_visit_pickup(uuid, uuid, uuid, uuid, text, text, text, time, text);
drop function if exists public.lock_site_visit_lead(uuid, uuid, uuid, uuid);
drop table if exists public.lead_site_visits;
drop function if exists public.is_site_visit_title(text);
notify pgrst, 'reload schema';
commit;
