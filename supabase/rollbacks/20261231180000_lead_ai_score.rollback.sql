-- Undo of supabase/migrations/20261231180000_lead_ai_score.sql.
-- Run only after the code that uses it (AI score card, need and budget in the "+" form) is reverted. The AI scores and
-- reasons are lost; every label, need, budget and lead stays.
begin;
set local lock_timeout = '5s';
drop function if exists public.complete_scored_label_classification(uuid, uuid, uuid, text, numeric, text, integer, text[]);
drop function if exists public.create_call_in_lead_with_details(uuid, uuid, text, text, text, text, text, text, date, text, bigint, bigint);
alter table public.lead_label_classifications drop column if exists ai_score, drop column if exists ai_reasons;
notify pgrst, 'reload schema';
commit;
