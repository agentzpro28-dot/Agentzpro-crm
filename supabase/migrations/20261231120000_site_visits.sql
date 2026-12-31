-- The Site visits page (/site-visits): planned visits, pickup details, and how each visit went.
--
-- A visit stays what it is today: a follow-up task (lead_tasks) titled "Site Visit". Today, Tasks and the reminders keep
-- working on it unchanged. New here:
--   lead_site_visits             one row per visit task: its pickup details and its result. Read and written ONLY by the
--                                functions below; no role has direct access, service_role included.
--   get_site_visits              the whole page in one read.
--   save_site_visit_pickup, reschedule_site_visit, set_site_visit_date, record_site_visit_result   the saves.
--
-- Who may do what is decided HERE from the actor's own membership, for the read and for every save: the company owner
-- has every visit, anyone else only their own (active assignee, else active task creator, else the company owner; the
-- rule of lead_task_owner()). A visit that is not theirs looks exactly like one that does not exist (SV404).
--
-- Every save locks the lead first, so two people can never both record the same visit, and each is one transaction:
-- the feedback, the lead's status, the note and the next task are all saved or none is.
--
-- Error codes the server turns into messages:
--   SV404 not found / not theirs   SV001 result already recorded   SV002 lead is already won or lost
--   SV003 before the visit's day   SV004 another open task   SV005 already has a visit date
--   SV006 a repeating task is open   SV007 the visit is closed   22023 bad input or a time in the past
--
-- Add-only: no existing table, function, trigger or row changes.
-- ORDER: apply this first, then deploy the code that uses it.
-- Undo: supabase/rollbacks/20261231120000_site_visits.rollback.sql (deletes saved pickup details and results).

begin;
-- The foreign keys need a short lock on lead_data and lead_tasks. Fail cleanly instead of holding up incoming leads.
set local lock_timeout = '5s';

create table public.lead_site_visits (
  task_id uuid primary key references public.lead_tasks(id) on delete cascade,
  tenant_id uuid not null,
  lead_id uuid not null,
  pickup_type text not null default 'not_needed' check (pickup_type in ('not_needed', 'pickup_booked', 'buyer_drives')),
  driver_name text check (length(driver_name) between 1 and 100),
  driver_phone text check (length(driver_phone) between 1 and 30),
  -- A time only: the day is the visit's own, so a rescheduled visit can never keep an old pickup date.
  pickup_time time,
  pickup_place text check (length(pickup_place) between 1 and 200),
  result text check (result in ('loved_it', 'price_high', 'needs_time', 'not_suitable', 'no_show')),
  result_at timestamptz,
  result_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lead_site_visits_lead_fk foreign key (tenant_id, lead_id)
    references public.lead_data(tenant_id, id) on delete cascade,
  constraint lead_site_visits_pickup_details_check check (
    pickup_type = 'pickup_booked'
    or (driver_name is null and driver_phone is null and pickup_time is null and pickup_place is null)
  ),
  constraint lead_site_visits_result_complete_check check (
    (result is null) = (result_at is null) and (result is null) = (result_by is null)
  )
);
create index lead_site_visits_lead_idx on public.lead_site_visits (tenant_id, lead_id);
create index lead_site_visits_result_idx on public.lead_site_visits (tenant_id, result_at desc) where result is not null;
create trigger lead_site_visits_set_updated_at before update on public.lead_site_visits
  for each row execute function public.set_updated_at();

alter table public.lead_site_visits enable row level security;
alter table public.lead_site_visits force row level security;
revoke all on table public.lead_site_visits from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Shared by the saves
-- ---------------------------------------------------------------------------
create or replace function public.is_site_visit_title(p_title text)
returns boolean language sql immutable set search_path = '' as $$
  select pg_catalog.lower(pg_catalog.btrim(p_title)) = 'site visit';
$$;

-- Locks the lead and returns its status, after proving that the actor may act on it. p_task_id = the visit, or null
-- when the lead has none yet (its open task then says who works on it).
create or replace function public.lock_site_visit_lead(p_tenant_id uuid, p_lead_id uuid, p_task_id uuid, p_actor_user_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_lead record;
  v_creator uuid;
begin
  perform public.assert_active_tenant_member(p_tenant_id, p_actor_user_id);
  -- NO KEY: a note or task being added to this lead elsewhere does not have to wait, so it cannot deadlock with this.
  select l.status, l.assigned_user_id into v_lead from public.lead_data as l
  where l.tenant_id = p_tenant_id and l.id = p_lead_id for no key update;
  if not found then
    raise exception 'Visit not found' using errcode = 'SV404';
  end if;

  if p_task_id is not null then
    select t.created_by into v_creator from public.lead_tasks as t
    where t.tenant_id = p_tenant_id and t.lead_id = p_lead_id and t.id = p_task_id and public.is_site_visit_title(t.title)
    for update;
    if not found then
      raise exception 'Visit not found' using errcode = 'SV404';
    end if;
  else
    select t.created_by into v_creator from public.lead_tasks as t
    where t.tenant_id = p_tenant_id and t.lead_id = p_lead_id and t.status = 'open' for update;
  end if;

  if not exists (
    select 1 from public.tenant_memberships as m
    where m.tenant_id = p_tenant_id and m.user_id = p_actor_user_id and m.membership_status = 'active' and m.membership_role = 'owner'
  ) and public.lead_task_owner(p_tenant_id, v_lead.assigned_user_id, v_creator) is distinct from p_actor_user_id then
    raise exception 'Visit not found' using errcode = 'SV404';
  end if;
  return v_lead.status;
end;
$$;

-- ---------------------------------------------------------------------------
-- Saves
-- ---------------------------------------------------------------------------
create or replace function public.save_site_visit_pickup(
  p_tenant_id uuid, p_lead_id uuid, p_task_id uuid, p_actor_user_id uuid,
  p_pickup_type text, p_driver_name text, p_driver_phone text, p_pickup_time time, p_pickup_place text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_site_visit_lead(p_tenant_id, p_lead_id, p_task_id, p_actor_user_id);
  if not exists (select 1 from public.lead_tasks as t where t.id = p_task_id and t.status = 'open') then
    raise exception 'Visit is closed' using errcode = 'SV007';
  end if;
  insert into public.lead_site_visits as v (task_id, tenant_id, lead_id, pickup_type, driver_name, driver_phone, pickup_time, pickup_place)
  values (p_task_id, p_tenant_id, p_lead_id, p_pickup_type, p_driver_name, p_driver_phone, p_pickup_time, p_pickup_place)
  on conflict (task_id) do update set pickup_type = excluded.pickup_type, driver_name = excluded.driver_name,
    driver_phone = excluded.driver_phone, pickup_time = excluded.pickup_time, pickup_place = excluded.pickup_place;
end;
$$;

create or replace function public.reschedule_site_visit(
  p_tenant_id uuid, p_lead_id uuid, p_task_id uuid, p_actor_user_id uuid, p_due_at timestamptz
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_site_visit_lead(p_tenant_id, p_lead_id, p_task_id, p_actor_user_id);
  if not exists (select 1 from public.lead_tasks as t where t.id = p_task_id and t.status = 'open') then
    raise exception 'Visit is closed' using errcode = 'SV007';
  end if;
  perform public.reschedule_lead_task(p_tenant_id, p_lead_id, p_task_id, p_due_at, p_actor_user_id);
end;
$$;

-- Plans a visit for a lead that has none. A lead holds one open task, so an ordinary one is marked done for it.
create or replace function public.set_site_visit_date(p_tenant_id uuid, p_lead_id uuid, p_actor_user_id uuid, p_due_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_status text := public.lock_site_visit_lead(p_tenant_id, p_lead_id, null, p_actor_user_id);
  v_open record;
begin
  if v_status in ('Sale', 'Closed', 'Disqualified', 'Archived') then
    raise exception 'Lead is already won or lost' using errcode = 'SV002';
  end if;
  if p_due_at is null or p_due_at <= now() then
    raise exception 'The due time must be in the future' using errcode = '22023';
  end if;
  select t.id, t.title, t.repeat_rule into v_open from public.lead_tasks as t
  where t.tenant_id = p_tenant_id and t.lead_id = p_lead_id and t.status = 'open';
  if found then
    if public.is_site_visit_title(v_open.title) then
      raise exception 'The lead already has a visit date' using errcode = 'SV005';
    elsif v_open.repeat_rule <> 'none' then
      raise exception 'A repeating task is open' using errcode = 'SV006';
    end if;
    update public.lead_tasks set status = 'completed', closed_at = now(), closed_by = p_actor_user_id where id = v_open.id;
  end if;
  insert into public.lead_tasks (tenant_id, lead_id, title, due_at, created_by)
  values (p_tenant_id, p_lead_id, 'Site Visit', p_due_at, p_actor_user_id);
  if v_status <> 'Site visit pending' then
    perform pg_catalog.set_config('app.current_user_id', p_actor_user_id::text, true);
    update public.lead_data set status = 'Site visit pending' where tenant_id = p_tenant_id and id = p_lead_id;
    perform pg_catalog.set_config('app.current_user_id', '', true);
  end if;
end;
$$;

-- How the visit went. The status and, for the first three, the next task follow from the result here, never from the
-- browser: a call at 11:00 am on the day after today, on the company clock. "Not suitable" and "Did not come" need the
-- next step from the team. The visit may already be marked done elsewhere (Tasks, the lead details).
create or replace function public.record_site_visit_result(
  p_tenant_id uuid, p_lead_id uuid, p_task_id uuid, p_actor_user_id uuid, p_result text,
  p_next_title text default null, p_next_due_at timestamptz default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_status text := public.lock_site_visit_lead(p_tenant_id, p_lead_id, p_task_id, p_actor_user_id);
  v_tz text := public.lead_task_tenant_timezone(p_tenant_id);
  v_today date := (now() at time zone v_tz)::date;
  v_visit record;
  v_next_status text;
  v_title text := pg_catalog.btrim(p_next_title);
  v_due timestamptz := p_next_due_at;
  v_note text;
begin
  select t.status, t.due_at into v_visit from public.lead_tasks as t where t.id = p_task_id;
  if exists (select 1 from public.lead_site_visits as v where v.task_id = p_task_id and v.result is not null) then
    raise exception 'Result already recorded' using errcode = 'SV001';
  end if;
  if v_visit.status = 'cancelled' then
    raise exception 'Visit is closed' using errcode = 'SV007';
  end if;
  if v_status in ('Sale', 'Closed', 'Disqualified', 'Archived') then
    raise exception 'Lead is already won or lost' using errcode = 'SV002';
  end if;
  if v_visit.status = 'open' and (v_visit.due_at at time zone v_tz)::date > v_today then
    raise exception 'The visit is on a later day' using errcode = 'SV003';
  end if;
  if exists (
    select 1 from public.lead_tasks as t
    where t.tenant_id = p_tenant_id and t.lead_id = p_lead_id and t.status = 'open' and t.id <> p_task_id
  ) then
    raise exception 'Another task is open' using errcode = 'SV004';
  end if;

  case p_result
    when 'loved_it' then v_next_status := 'Final call'; v_title := 'Call Back'; v_note := 'Visit feedback: Loved it';
    when 'price_high' then v_next_status := 'Site visit done'; v_title := 'Price Call'; v_note := 'Visit feedback: Price is high';
    when 'needs_time' then v_next_status := 'Asking Time for Taking Decision'; v_title := 'Call Back'; v_note := 'Visit feedback: Needs time';
    when 'not_suitable' then v_next_status := 'Next project'; v_note := 'Visit feedback: Not suitable';
    -- The status stays. Only a "New Lead" moves on, because it cannot hold a task.
    when 'no_show' then
      v_next_status := case when v_status = 'New Lead' then 'Site visit pending' else v_status end;
      v_note := 'Site visit: the buyer did not come';
    else raise exception 'Unknown result' using errcode = '22023';
  end case;
  if p_result in ('loved_it', 'price_high', 'needs_time') then
    v_due := (v_today + 1 + time '11:00') at time zone v_tz;
  elsif v_title is null or v_title = '' or v_due is null then
    raise exception 'A next step is required' using errcode = '22023';
  elsif v_due <= now() then
    raise exception 'The due time must be in the future' using errcode = '22023';
  end if;

  if v_visit.status = 'open' then
    -- Not close_lead_task(): on a repeating visit that would open the next one, and the lead must get its call instead.
    -- A visit nobody came to is cancelled, so it never counts as work done.
    update public.lead_tasks
    set status = case when p_result = 'no_show' then 'cancelled' else 'completed' end, closed_at = now(), closed_by = p_actor_user_id
    where id = p_task_id;
  end if;
  insert into public.lead_site_visits (task_id, tenant_id, lead_id, result, result_at, result_by)
  values (p_task_id, p_tenant_id, p_lead_id, p_result, now(), p_actor_user_id)
  on conflict (task_id) do update set result = excluded.result, result_at = excluded.result_at, result_by = excluded.result_by;
  insert into public.lead_notes (tenant_id, lead_id, body, created_by) values (p_tenant_id, p_lead_id, v_note, p_actor_user_id);
  insert into public.lead_tasks (tenant_id, lead_id, title, due_at, created_by)
  values (p_tenant_id, p_lead_id, v_title, v_due, p_actor_user_id);
  if v_next_status <> v_status then
    perform pg_catalog.set_config('app.current_user_id', p_actor_user_id::text, true);
    update public.lead_data set status = v_next_status where tenant_id = p_tenant_id and id = p_lead_id;
    perform pg_catalog.set_config('app.current_user_id', '', true);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The page
--   planned   open visits still to come, soonest first.
--   waiting   how did it go? Open visits whose time has passed, and visits of the last 30 days that were marked done
--             elsewhere while the lead is still "Site visit pending" and has no other open task.
--   undated   leads in "Site visit pending" with neither.
--   feedback  results of the last 30 days, newest first, with the lead's open task as the next step.
-- Each list holds its first p_limits->>list rows (50 when not given); the totals count all of them.
-- ---------------------------------------------------------------------------
create or replace function public.get_site_visits(p_tenant_id uuid, p_actor_user_id uuid, p_limits jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz text := public.lead_task_tenant_timezone(p_tenant_id);
  v_today date := (now() at time zone v_tz)::date;
  v_company_owner uuid;
  v_all boolean;
  v_result jsonb;
begin
  perform public.assert_active_tenant_member(p_tenant_id, p_actor_user_id);
  select m.user_id into v_company_owner from public.tenant_memberships as m
  where m.tenant_id = p_tenant_id and m.membership_role = 'owner' and m.membership_status = 'active'
  order by m.created_at limit 1;
  select m.membership_role = 'owner' into v_all from public.tenant_memberships as m
  where m.tenant_id = p_tenant_id and m.user_id = p_actor_user_id and m.membership_status = 'active';

  with members as materialized (
    select m.user_id from public.tenant_memberships as m
    where m.tenant_id = p_tenant_id and m.membership_status = 'active'
  ),
  open_visits as materialized (
    select t.lead_id, t.id as task_id, t.created_by, t.due_at from public.lead_tasks as t
    where t.tenant_id = p_tenant_id and t.status = 'open' and public.is_site_visit_title(t.title)
  ),
  -- The newest finished visit of each lead that nobody has given feedback on.
  unanswered as materialized (
    select distinct on (t.lead_id) t.lead_id, t.id as task_id, t.created_by, t.due_at, v.result
    from public.lead_tasks as t
    left join public.lead_site_visits as v on v.task_id = t.id
    where t.tenant_id = p_tenant_id and t.status = 'completed' and t.closed_at > now() - interval '30 days'
      and public.is_site_visit_title(t.title)
    order by t.lead_id, t.closed_at desc
  ),
  found_rows as (
    select case when o.due_at < now() then 'waiting' else 'planned' end as list, o.lead_id, o.task_id, o.created_by, o.due_at as sort_at
    from open_visits as o
    join public.lead_data as l on l.tenant_id = p_tenant_id and l.id = o.lead_id
    where l.status not in ('Sale', 'Closed', 'Disqualified', 'Archived')
    union all
    select case when u.task_id is null then 'undated' else 'waiting' end, l.id, u.task_id, coalesce(u.created_by, t.created_by),
      coalesce(u.due_at, l.lead_created_time)
    from public.lead_data as l
    left join public.lead_tasks as t on t.tenant_id = p_tenant_id and t.lead_id = l.id and t.status = 'open'
    left join unanswered as u on u.lead_id = l.id and u.result is null
    where l.tenant_id = p_tenant_id and l.status = 'Site visit pending'
      and (t.id is null or (u.task_id is null and not public.is_site_visit_title(t.title)))
    union all
    select 'feedback', v.lead_id, v.task_id, t.created_by, v.result_at
    from public.lead_site_visits as v
    join public.lead_tasks as t on t.id = v.task_id
    where v.tenant_id = p_tenant_id and v.result <> 'no_show' and v.result_at > now() - interval '30 days'
  ),
  ranked as materialized (
    select f.list, f.lead_id, f.task_id, f.sort_at, owned.owner_id,
      row_number() over (partition by f.list order by
        case when f.list = 'feedback' then f.sort_at end desc, f.sort_at, f.lead_id, f.task_id) as position
    from found_rows as f
    join public.lead_data as l on l.tenant_id = p_tenant_id and l.id = f.lead_id
    left join members as assignee on assignee.user_id = l.assigned_user_id
    left join members as creator on creator.user_id = f.created_by
    cross join lateral (select coalesce(assignee.user_id, creator.user_id, v_company_owner) as owner_id) as owned
    where v_all or owned.owner_id = p_actor_user_id
  ),
  -- Names, phones and pickup details are read only for the rows that are shown.
  detailed as (
    select r.list, r.position, jsonb_build_object(
      'leadId', l.id, 'leadName', l.lead_name, 'phone', l.lead_phone, 'email', l.lead_email,
      'status', l.status, 'label', l.label, 'adName', l.ad_name, 'facebookPage', page.facebook_page_name,
      'assignedUserId', l.assigned_user_id, 'ownerName', owner.full_name,
      'need', l.buyer_need, 'budgetFrom', l.budget_from, 'budgetTo', l.budget_to,
      'visit', case when visit.id is not null then jsonb_build_object(
        'taskId', visit.id, 'dueAt', visit.due_at, 'open', visit.status = 'open', 'repeats', visit.repeat_rule <> 'none',
        'pickupType', coalesce(v.pickup_type, 'not_needed'), 'driverName', v.driver_name, 'driverPhone', v.driver_phone,
        'pickupTime', pg_catalog.to_char(v.pickup_time, 'HH24:MI'), 'pickupPlace', v.pickup_place) end,
      'result', v.result, 'resultAt', v.result_at,
      'nextTask', case when other.id is not null then jsonb_build_object(
        'title', other.title, 'dueAt', other.due_at, 'repeats', other.repeat_rule <> 'none') end
    ) as item
    from ranked as r
    join public.lead_data as l on l.tenant_id = p_tenant_id and l.id = r.lead_id
    left join public.lead_tasks as visit on visit.tenant_id = p_tenant_id and visit.id = r.task_id
    left join public.lead_site_visits as v on v.tenant_id = p_tenant_id and v.task_id = r.task_id
    left join public.lead_tasks as other on other.tenant_id = p_tenant_id and other.lead_id = l.id and other.status = 'open'
      and other.id is distinct from r.task_id
    left join public.facebook_pages as page on page.id = l.facebook_page_record_id
    left join public.profiles as owner on owner.user_id = r.owner_id
    where r.position <= least(greatest(coalesce((p_limits ->> r.list)::integer, 50), 1), 1000)
  )
  select jsonb_build_object(
    'planned', coalesce((select jsonb_agg(d.item order by d.position) from detailed as d where d.list = 'planned'), '[]'::jsonb),
    'waiting', coalesce((select jsonb_agg(d.item order by d.position) from detailed as d where d.list = 'waiting'), '[]'::jsonb),
    'undated', coalesce((select jsonb_agg(d.item order by d.position) from detailed as d where d.list = 'undated'), '[]'::jsonb),
    'feedback', coalesce((select jsonb_agg(d.item order by d.position) from detailed as d where d.list = 'feedback'), '[]'::jsonb),
    'totals', jsonb_build_object(
      'planned', (select count(*) from ranked as r where r.list = 'planned'),
      'waiting', (select count(*) from ranked as r where r.list = 'waiting'),
      'undated', (select count(*) from ranked as r where r.list = 'undated'),
      'feedback', (select count(*) from ranked as r where r.list = 'feedback'),
      'open', (select count(*) from ranked as r join open_visits as o on o.task_id = r.task_id),
      'today', (select count(*) from ranked as r join open_visits as o on o.task_id = r.task_id
        where (o.due_at at time zone v_tz)::date = v_today)
    )
  ) into v_result;
  return v_result;
end;
$$;

revoke all on function public.is_site_visit_title(text) from public, anon, authenticated, service_role;
revoke all on function public.lock_site_visit_lead(uuid, uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.save_site_visit_pickup(uuid, uuid, uuid, uuid, text, text, text, time, text) from public, anon, authenticated;
revoke all on function public.reschedule_site_visit(uuid, uuid, uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.set_site_visit_date(uuid, uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.record_site_visit_result(uuid, uuid, uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.get_site_visits(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_site_visit_pickup(uuid, uuid, uuid, uuid, text, text, text, time, text) to service_role;
grant execute on function public.reschedule_site_visit(uuid, uuid, uuid, uuid, timestamptz) to service_role;
grant execute on function public.set_site_visit_date(uuid, uuid, uuid, timestamptz) to service_role;
grant execute on function public.record_site_visit_result(uuid, uuid, uuid, uuid, text, text, timestamptz) to service_role;
grant execute on function public.get_site_visits(uuid, uuid, jsonb) to service_role;

notify pgrst, 'reload schema';

commit;
