-- Undo of supabase/migrations/20261231150000_leads_list.sql.
-- Run only after the code that uses it (POST /api/leads/query with "strength" or withDetails) is reverted. Nothing people
-- typed in is lost.
begin;
set local lock_timeout = '5s';
drop function if exists public.get_lead_list_flags(uuid, uuid[]);
drop index if exists public.lead_data_tenant_phone_idx;
alter table public.lead_data drop column if exists sort_strength;
notify pgrst, 'reload schema';
commit;
