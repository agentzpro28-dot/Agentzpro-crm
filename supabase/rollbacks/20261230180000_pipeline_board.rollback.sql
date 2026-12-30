-- Undo of supabase/migrations/20261230180000_pipeline_board.sql.
-- Run only after the code that uses it (GET /api/pipeline, and need / budget in /api/leads/[id]) is reverted.
-- WARNING: the needs and budgets the team typed in are deleted with their columns. Export them first if they matter.
begin;
drop function if exists public.get_pipeline_board(uuid, uuid, boolean, jsonb);
alter table public.lead_data drop column if exists buyer_need, drop column if exists budget_from, drop column if exists budget_to;
notify pgrst, 'reload schema';
commit;
