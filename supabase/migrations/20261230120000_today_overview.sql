-- The Today page (/today): who to call next, today's site visits, leads going cold and two numbers, in one read.
--
-- Read-only and new: no table, trigger or existing function changes, nothing is locked.
--
--   calls    open tasks due today or earlier, plus every "New Lead" without an open task (the CRM refuses a task on a
--            New Lead, so a list made from tasks alone would never show one). A New Lead counts from its arrival.
--            Most days late first, then Hot, Warm, Cold, then the earlier due time.
--   visits   open "Site Visit" tasks due today, also once their time has passed. From the next day a visit nobody
--            closed is an ordinary late follow-up in `calls`, so it cannot disappear.
--   cold     no note, status change or task change for more than 4 days, and not already in calls or visits.
--   hotOpen / sales   leads labelled Hot that are still open / leads with status Sale.
--
-- Leads in a final status (Sale, Closed, Disqualified, Archived) appear only in `sales`. Keep the lists of statuses in
-- step with FINAL_LEAD_STATUSES in src/features/leads/lead-options.ts (a unit test compares them).
--
-- Whose lead: the rule of public.lead_task_owner() (active assignee, else active task creator, else the company owner),
-- written as joins because calling that function once per lead is too slow for a large company.
-- p_owner_user_id null = everyone (the company owner's view); the server decides it from the session.
--
-- ORDER: apply this first, then deploy the code that calls it.
-- Undo: supabase/rollbacks/20261230120000_today_overview.rollback.sql (only after the calling code is reverted).

begin;

create or replace function public.get_today_overview(
  p_tenant_id uuid, p_owner_user_id uuid default null, p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz text := public.lead_task_tenant_timezone(p_tenant_id);
  v_today date := (now() at time zone v_tz)::date;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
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
  scoped as materialized (
    select l.id, l.status, l.lead_created_time as arrived_at,
      case l.label when 'Hot' then 1 when 'Warm' then 2 when 'Cold' then 3 else 4 end as label_rank,
      l.status in ('Sale', 'Closed', 'Disqualified', 'Archived') as is_final,
      t.id as task_id, t.due_at,
      (t.due_at at time zone v_tz)::date as due_day,
      lower(btrim(t.title)) = 'site visit' as is_visit,
      coalesce(assignee.user_id, creator.user_id, v_company_owner) as owner_id
    from public.lead_data as l
    left join public.lead_tasks as t on t.tenant_id = l.tenant_id and t.lead_id = l.id and t.status = 'open'
    left join members as assignee on assignee.user_id = l.assigned_user_id
    left join members as creator on creator.user_id = t.created_by
    where l.tenant_id = p_tenant_id
      and (p_owner_user_id is null or coalesce(assignee.user_id, creator.user_id, v_company_owner) = p_owner_user_id)
  ),
  placed as materialized (
    select s.*,
      case
        when s.is_final then null
        when s.task_id is null then case when s.status = 'New Lead' then 'call' end
        when s.is_visit and s.due_day = v_today then 'visit'
        when s.due_day <= v_today then 'call'
      end as place,
      greatest(v_today - coalesce(s.due_day, (s.arrived_at at time zone v_tz)::date), 0) as days_late
    from scoped as s
  ),
  calls as (
    select p.*, row_number() over (order by p.days_late desc, p.label_rank, coalesce(p.due_at, p.arrived_at), p.id) as position
    from placed as p where p.place = 'call'
  ),
  visits as (
    select p.*, row_number() over (order by p.due_at, p.id) as position from placed as p where p.place = 'visit'
  ),
  quiet as materialized (
    select p.*, activity.last_at,
      row_number() over (order by p.label_rank, activity.last_at, p.id) as position
    from placed as p
    cross join lateral (
      -- Arriving and being handed to someone is not contact. A lead without any contact counts from its arrival.
      select coalesce((
        select a.created_at from public.lead_activities as a
        where a.tenant_id = p_tenant_id and a.lead_id = p.id and a.type not in ('lead_created', 'lead_assigned')
        order by a.created_at desc limit 1
      ), p.arrived_at) as last_at
    ) as activity
    where p.place is null and not p.is_final and p.status <> 'New Lead'
      and activity.last_at < now() - interval '4 days'
  ),
  shown as (
    select 'calls' as list, c.position, c.id, c.task_id, c.owner_id, c.days_late, null::timestamptz as last_at
      from calls as c where c.position <= v_limit
    union all
    select 'visits', v.position, v.id, v.task_id, v.owner_id, v.days_late, null from visits as v where v.position <= v_limit
    union all
    select 'cold', q.position, q.id, q.task_id, q.owner_id, 0, q.last_at from quiet as q where q.position <= 3
  ),
  -- Names, phones and pages are read only for the rows that are shown.
  detailed as (
    select s.list, s.position, jsonb_build_object(
      'leadId', l.id, 'leadName', l.lead_name, 'phone', l.lead_phone, 'email', l.lead_email,
      'status', l.status, 'label', l.label, 'adName', l.ad_name, 'facebookPage', page.facebook_page_name,
      'arrivedAt', l.lead_created_time, 'assignedUserId', l.assigned_user_id, 'ownerName', owner.full_name,
      'daysLate', s.days_late, 'lastActivityAt', s.last_at,
      'task', case when t.id is not null then jsonb_build_object(
        'id', t.id, 'title', t.title, 'dueAt', t.due_at, 'repeatRule', t.repeat_rule) end
    ) as item
    from shown as s
    join public.lead_data as l on l.tenant_id = p_tenant_id and l.id = s.id
    left join public.lead_tasks as t on t.tenant_id = p_tenant_id and t.id = s.task_id
    left join public.facebook_pages as page on page.id = l.facebook_page_record_id
    left join public.profiles as owner on owner.user_id = s.owner_id
  )
  select jsonb_build_object(
    'calls', coalesce((select jsonb_agg(d.item order by d.position) from detailed as d where d.list = 'calls'), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(d.item order by d.position) from detailed as d where d.list = 'visits'), '[]'::jsonb),
    'cold', coalesce((select jsonb_agg(d.item order by d.position) from detailed as d where d.list = 'cold'), '[]'::jsonb),
    'callsTotal', (select count(*) from calls),
    'visitsTotal', (select count(*) from visits),
    'coldTotal', (select count(*) from quiet),
    'hotOpen', (select count(*) from placed as p where p.label_rank = 1 and not p.is_final),
    'sales', (select count(*) from placed as p where p.status = 'Sale')
  ) into v_result;
  return v_result;
end;
$$;

revoke all on function public.get_today_overview(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.get_today_overview(uuid, uuid, integer) to service_role;

notify pgrst, 'reload schema';

commit;
