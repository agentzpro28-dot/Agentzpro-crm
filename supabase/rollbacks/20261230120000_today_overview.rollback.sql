-- Undo of supabase/migrations/20261230120000_today_overview.sql.
-- Run only after the code that calls get_today_overview (GET /api/today) is reverted. No data to restore.
begin;
drop function if exists public.get_today_overview(uuid, uuid, integer);
notify pgrst, 'reload schema';
commit;
