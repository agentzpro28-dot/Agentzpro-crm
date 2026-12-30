-- The Pipeline page (/pipeline): every lead in the column of its sales stage, with the buyer's need and budget.
--
-- 1. lead_data.buyer_need, budget_from, budget_to   nullable and add-only: every existing lead stays null. Typed in by
--    the team in the lead details; no lead platform and no AI writes them. Whole rupees. They have no timeline.
-- 2. get_pipeline_board()   read-only. Counts and budgets cover every lead in a column; the cards are the first
--    p_limits->>stage of it (50 when not given), Hot first, then the newest.
--
-- The stage follows from the main status (never the second status). Keep the list in step with LEAD_STAGES in
-- src/features/today/lead-stages.ts (a unit test compares them).
-- A lead's budget is its upper limit, or the lower one when only that is known. A lead without a budget counts as 0.
--
-- Whose lead: the same rule as get_today_overview (active assignee, else active task creator, else the company owner).
-- p_owner_user_id null = everyone (the company owner's view); the server decides it from the session.
--
-- ORDER: apply this first, then deploy the code that uses it.
-- Undo: supabase/rollbacks/20261230180000_pipeline_board.rollback.sql (only after the calling code is reverted).

begin;

alter table public.lead_data
  add column buyer_need text null,
  add column budget_from bigint null,
  add column budget_to bigint null,
  add constraint lead_data_buyer_need_check check (char_length(buyer_need) between 1 and 200),
  add constraint lead_data_budget_check check (
    budget_from between 1 and 100000000000 and budget_to between 1 and 100000000000 and budget_from <= budget_to
  );

create or replace function public.get_pipeline_board(
  p_tenant_id uuid, p_owner_user_id uuid default null, p_include_lost boolean default false, p_limits jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_company_owner uuid;
  v_result jsonb;
begin
  select m.user_id into v_company_owner from public.tenant_memberships as m
  where m.tenant_id = p_tenant_id and m.membership_role = 'owner' and m.membership_status = 'active'
  order by m.created_at limit 1;

  with members as materialized (
    select m.user_id from public.tenant_memberships as m
    where m.tenant_id = p_tenant_id and m.membership_status = 'active'
  ),
  stages (status, stage) as (
    values
      ('New Lead', 'New'), ('Working', 'New'),
      ('Didn''t pick the call', 'Trying to reach'), ('Not reachable', 'Trying to reach'),
      ('Details send via WhatsApp', 'Details shared'), ('WhatsApp Done', 'Details shared'),
      ('Site visit pending', 'Site visit'), ('Site visit done', 'Site visit'),
      ('Final call', 'Deciding'), ('Asking Time for Taking Decision', 'Deciding'), ('Next project', 'Deciding'),
      ('Sale', 'Won'), ('Closed', 'Won'),
      ('Disqualified', 'Lost'), ('Archived', 'Lost')
  ),
  scoped as materialized (
    select l.id, s.stage, l.lead_created_time as arrived_at, coalesce(l.budget_to, l.budget_from, 0) as budget,
      case l.label when 'Hot' then 1 when 'Warm' then 2 when 'Cold' then 3 else 4 end as label_rank,
      coalesce(assignee.user_id, creator.user_id, v_company_owner) as owner_id
    from public.lead_data as l
    join stages as s on s.status = l.status
    left join public.lead_tasks as t on t.tenant_id = l.tenant_id and t.lead_id = l.id and t.status = 'open'
    left join members as assignee on assignee.user_id = l.assigned_user_id
    left join members as creator on creator.user_id = t.created_by
    where l.tenant_id = p_tenant_id
      and (p_include_lost or s.stage <> 'Lost')
      and (p_owner_user_id is null or coalesce(assignee.user_id, creator.user_id, v_company_owner) = p_owner_user_id)
  ),
  ranked as (
    select s.*, row_number() over (partition by s.stage order by s.label_rank, s.arrived_at desc, s.id) as position
    from scoped as s
  ),
  -- Names, phones and pages are read only for the cards that are shown.
  cards as (
    select r.stage, r.position, jsonb_build_object(
      'leadId', l.id, 'leadName', l.lead_name, 'phone', l.lead_phone, 'email', l.lead_email,
      'status', l.status, 'label', l.label, 'adName', l.ad_name, 'facebookPage', page.facebook_page_name,
      'assignedUserId', l.assigned_user_id, 'ownerName', owner.full_name,
      'need', l.buyer_need, 'budgetFrom', l.budget_from, 'budgetTo', l.budget_to
    ) as item
    from ranked as r
    join public.lead_data as l on l.tenant_id = p_tenant_id and l.id = r.id
    left join public.facebook_pages as page on page.id = l.facebook_page_record_id
    left join public.profiles as owner on owner.user_id = r.owner_id
    where r.position <= least(greatest(coalesce((p_limits ->> r.stage)::integer, 50), 1), 1000)
  )
  select coalesce(jsonb_object_agg(totals.stage, jsonb_build_object(
    'count', totals.leads, 'budget', totals.budget,
    'cards', (select jsonb_agg(c.item order by c.position) from cards as c where c.stage = totals.stage)
  )), '{}'::jsonb) into v_result
  from (select s.stage, count(*) as leads, sum(s.budget) as budget from scoped as s group by s.stage) as totals;
  return v_result;
end;
$$;

revoke all on function public.get_pipeline_board(uuid, uuid, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.get_pipeline_board(uuid, uuid, boolean, jsonb) to service_role;

notify pgrst, 'reload schema';

commit;
