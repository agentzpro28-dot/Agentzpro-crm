-- Leads part 2: the AI score with its reasons, and need + budget on a lead added by hand.
--
-- 1. lead_label_classifications.ai_score, ai_reasons   nullable and add-only: every lead labelled before this stays null.
-- 2. complete_scored_label_classification()   complete_label_classification (unchanged) plus the score and reasons, in
--    one transaction. The checks, the claim and "a person's label always wins" stay in that one function.
-- 3. create_call_in_lead_with_details()       create_call_in_lead (unchanged) plus the need and budget, in one
--    transaction: a lead is never saved without the details that were typed with it.
--
-- New names on purpose, not new arguments on the old functions: the live app keeps calling the old ones until the new code
-- is deployed, and an old browser tab or an undo of the code keeps working.
-- ORDER: apply this first, then deploy the code that uses it. The live app ignores all of it.
-- Undo: supabase/rollbacks/20261231180000_lead_ai_score.rollback.sql (only after the calling code is reverted).

begin;
-- Fail cleanly instead of holding up incoming leads.
set local lock_timeout = '5s';

alter table public.lead_label_classifications
  add column ai_score smallint null,
  add column ai_reasons text[] null,
  add constraint lead_label_classifications_ai_score_check check (ai_score between 0 and 100),
  add constraint lead_label_classifications_ai_reasons_check check (pg_catalog.cardinality(ai_reasons) <= 4);

create function public.complete_scored_label_classification(
  p_lead_id uuid, p_tenant_id uuid, p_claim_token uuid,
  p_ai_label text, p_ai_confidence numeric, p_ai_reason text, p_ai_score integer, p_ai_reasons text[]
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  -- False when the claim was lost or taken over: then nothing may be written here either.
  if not public.complete_label_classification(p_lead_id, p_tenant_id, p_claim_token, p_ai_label, p_ai_confidence, p_ai_reason) then
    return false;
  end if;
  update public.lead_label_classifications
  set ai_score = p_ai_score, ai_reasons = p_ai_reasons
  where lead_id = p_lead_id and tenant_id = p_tenant_id;
  return true;
end;
$$;

create function public.create_call_in_lead_with_details(
  p_tenant_id uuid, p_actor_user_id uuid, p_lead_name text, p_phone text, p_whatsapp text, p_project_name text,
  p_came_from_platform text, p_came_from_ref_id text, p_call_date date,
  p_buyer_need text, p_budget_from bigint, p_budget_to bigint
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_lead_id uuid := public.create_call_in_lead(p_tenant_id, p_actor_user_id, p_lead_name, p_phone, p_whatsapp, p_project_name,
    p_came_from_platform, p_came_from_ref_id, p_call_date);
  v_need text := nullif(pg_catalog.btrim(coalesce(p_buyer_need, '')), '');
begin
  if v_need is not null or p_budget_from is not null or p_budget_to is not null then
    update public.lead_data
    set buyer_need = v_need, budget_from = p_budget_from, budget_to = p_budget_to
    where tenant_id = p_tenant_id and id = v_lead_id;
  end if;
  return v_lead_id;
end;
$$;

revoke all on function public.complete_scored_label_classification(uuid, uuid, uuid, text, numeric, text, integer, text[]) from public, anon, authenticated;
revoke all on function public.create_call_in_lead_with_details(uuid, uuid, text, text, text, text, text, text, date, text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.complete_scored_label_classification(uuid, uuid, uuid, text, numeric, text, integer, text[]) to service_role;
grant execute on function public.create_call_in_lead_with_details(uuid, uuid, text, text, text, text, text, text, date, text, bigint, bigint) to service_role;

notify pgrst, 'reload schema';

commit;
