-- A new lead is "Unlabelled" until AI scores it or a person picks a label. Before this it was saved as Warm, so a lead AI
-- never reached (an outage) looked like a scored one.
--
-- 1. lead_data.label and lead_label_classifications.final_label accept 'Unlabelled' and start with it. Both must: with
--    only the first, create_lead_label_classification hides the error and the lead never reaches AI. ai_label and
--    telecaller_label keep refusing it: neither AI nor a person can choose it.
-- 2. Order: Unlabelled ranks with Warm, where new leads were until now, so an outage never hides new leads at the bottom
--    (lead_data.sort_strength, get_today_overview, get_pipeline_board).
-- 3. get_dashboard_platform_stats_v2 counts Unlabelled, so "Leads by label" still adds up to the total.
--
-- The functions are the live ones with that one line changed. No saved lead changes. Changing the sort_strength rule
-- rewrites lead_data once (a short lock; no trigger runs).
-- Leads added by hand (create_call_in_lead) take the column default too: Unlabelled until someone picks a label.
-- ORDER: deploy the code first (it works with and without this), then apply this. The older app has no colour or filter
-- for the new label.
-- Undo: supabase/rollbacks/20261231200000_unlabelled_leads.rollback.sql

begin;
-- Fail cleanly instead of holding up incoming leads.
set local lock_timeout = '5s';

alter table public.lead_data drop constraint lead_data_label_check;
alter table public.lead_data add constraint lead_data_label_check
  check (label in ('Hot', 'Warm', 'Cold', 'Not Interested', 'Unlabelled'));
alter table public.lead_label_classifications drop constraint lead_label_classifications_final_label_check;
alter table public.lead_label_classifications add constraint lead_label_classifications_final_label_check
  check (final_label in ('Hot', 'Warm', 'Cold', 'Not Interested', 'Unlabelled'));

alter table public.lead_data alter column label set default 'Unlabelled';
alter table public.lead_label_classifications alter column final_label set default 'Unlabelled';

alter table public.lead_data alter column sort_strength set expression as (
  case
    when status in ('Sale', 'Closed', 'Disqualified', 'Archived') then 5
    when label = 'Hot' then 1
    when label in ('Warm', 'Unlabelled') then 2
    when label = 'Cold' then 3
    else 4
  end
);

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
      case l.label when 'Hot' then 1 when 'Warm' then 2 when 'Unlabelled' then 2 when 'Cold' then 3 else 4 end as label_rank,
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
      case l.label when 'Hot' then 1 when 'Warm' then 2 when 'Unlabelled' then 2 when 'Cold' then 3 else 4 end as label_rank,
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

create or replace function public.get_dashboard_platform_stats_v2(
  p_tenant_id uuid,
  p_lead_source text,
  p_from timestamptz,
  p_to timestamptz,
  p_month_from timestamptz,
  p_month_to timestamptz,
  p_prev_month_from timestamptz,
  p_prev_month_to timestamptz,
  p_page_record_id uuid,
  p_ad_id text,
  p_status text,
  p_label text,
  p_tz text,
  p_granularity text,
  p_campaign_id text
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if p_tenant_id is null then
    raise exception 'tenant is required';
  end if;
  if p_lead_source is null or p_lead_source = '' then
    raise exception 'lead source is required';
  end if;
  if p_granularity not in ('hour', 'day', 'month') then
    raise exception 'invalid granularity';
  end if;

  with base as (
    select ld.id, ld.ad_id, ld.ad_name, ld.facebook_page_record_id, ld.lead_created_time, ld.status, ld.label,
           ld.google_campaign_id, ld.google_adgroup_id, ld.google_asset_group_id,
           ld.lead_source, ld.lead_ad_ref, ld.came_from_ref_name, ld.second_status
    from public.lead_data as ld
    where ld.tenant_id = p_tenant_id
      and (case when p_lead_source = 'telecaller' then ld.lead_source = 'telecaller'
                else ld.lead_platform = p_lead_source end)
      and (p_page_record_id is null or ld.facebook_page_record_id = p_page_record_id)
      and (p_ad_id is null
           or (p_ad_id = 'unattributed' and ld.lead_ad_ref is null and ld.lead_platform = 'facebook')
           or (p_ad_id <> 'unattributed' and ld.lead_ad_ref = p_ad_id and ld.lead_platform = 'facebook'))
      and (p_campaign_id is null
           or (p_campaign_id = 'unattributed' and ld.lead_platform = 'google_ads'
               and ld.google_campaign_id is null and ld.lead_ad_ref is null)
           or (p_campaign_id <> 'unattributed' and ld.lead_platform = 'google_ads'
               and coalesce(ld.google_campaign_id, ld.lead_ad_ref) = p_campaign_id))
      and (p_status is null or ld.status = p_status or ld.second_status = p_status)
      and (p_label is null or ld.label = p_label)
  ), filtered as (
    select * from base b
    where (p_from is null or b.lead_created_time >= p_from)
      and (p_to is null or b.lead_created_time < p_to)
  ), bounds as (
    -- Tenant-local naive timestamps. With a date window the timeline covers exactly that window;
    -- without one it covers the tenant's history, capped at the 24 most recent months.
    select
      case when p_from is not null and p_to is not null
           then date_trunc(p_granularity, p_from at time zone p_tz)
           else greatest(
                  date_trunc('month', coalesce((select min(f.lead_created_time) from filtered f), now()) at time zone p_tz),
                  date_trunc('month', now() at time zone p_tz) - interval '23 months')
      end as s_from,
      case when p_from is not null and p_to is not null
           then date_trunc(p_granularity, (p_to - interval '1 microsecond') at time zone p_tz)
           else date_trunc('month', now() at time zone p_tz)
      end as s_to
  ), group_rows as (
    -- One row per lead: which group (Page / campaign) it belongs to. Sources without groups produce no rows.
    select
      case p_lead_source
        when 'facebook' then case when f.lead_source = 'telecaller' then 'telecaller'
                                  else f.facebook_page_record_id::text end
        when 'google_ads' then coalesce(f.google_campaign_id, f.lead_ad_ref)
      end as group_id,
      case p_lead_source
        when 'facebook' then case when f.lead_source = 'telecaller' then 'Added by telecaller'
                                  else coalesce(fp.facebook_page_name, 'Unknown Page') end
        when 'google_ads' then case when coalesce(f.google_campaign_id, f.lead_ad_ref) is null then 'Unattributed'
                                    else coalesce(cn.name, f.came_from_ref_name,
                                                  'Campaign ' || coalesce(f.google_campaign_id, f.lead_ad_ref)) end
      end as group_name
    from filtered f
    left join public.facebook_pages fp
      on p_lead_source = 'facebook' and fp.id = f.facebook_page_record_id and fp.tenant_id = p_tenant_id
    left join public.google_ads_entity_names cn
      on p_lead_source = 'google_ads' and cn.tenant_id = p_tenant_id
     and cn.entity_type = 'campaign' and cn.entity_id = coalesce(f.google_campaign_id, f.lead_ad_ref)
    where p_lead_source in ('facebook', 'google_ads')
  ), item_rows as (
    -- One row per lead: which item (ad / ad group / asset group) it belongs to. A NULL item_id is "Unattributed".
    -- Asset group ids are prefixed so they can never collide with an ad group id.
    select
      case p_lead_source
        when 'facebook' then f.lead_ad_ref
        when 'google_ads' then coalesce(f.google_adgroup_id, 'asset_group:' || f.google_asset_group_id)
      end as item_id,
      case p_lead_source
        when 'facebook' then coalesce(f.ad_name, f.came_from_ref_name)
        when 'google_ads' then coalesce(gn.name,
          case when f.google_adgroup_id is not null then 'Ad group ' || f.google_adgroup_id
               when f.google_asset_group_id is not null then 'Asset group ' || f.google_asset_group_id end)
      end as item_name,
      f.lead_created_time
    from filtered f
    left join public.google_ads_entity_names gn
      on p_lead_source = 'google_ads' and gn.tenant_id = p_tenant_id
     and gn.entity_type = case when f.google_adgroup_id is not null then 'ad_group' else 'asset_group' end
     and gn.entity_id = coalesce(f.google_adgroup_id, f.google_asset_group_id)
    where p_lead_source in ('facebook', 'google_ads')
  ), per_item as (
    select i.item_id,
           (array_agg(i.item_name order by i.lead_created_time desc) filter (where i.item_name is not null))[1] as item_name,
           count(*) as cnt
    from item_rows i
    group by i.item_id
  ), ranked as (
    select p.item_id, p.item_name, p.cnt, row_number() over (order by p.cnt desc, p.item_id) as rn
    from per_item p where p.item_id is not null
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'monthToDate', (select count(*) from base b
                    where b.lead_created_time >= p_month_from and b.lead_created_time < p_month_to),
    'previousMonthSamePeriod', (select count(*) from base b
                    where b.lead_created_time >= p_prev_month_from and b.lead_created_time < p_prev_month_to),
    'byGroup', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.group_id, 'name', x.group_name, 'count', x.cnt)
                       order by x.cnt desc, x.group_name)
      from (
        select g.group_id, g.group_name, count(*) as cnt
        from group_rows g
        group by g.group_id, g.group_name
      ) x
    ), '[]'::jsonb),
    'byLabel', (
      select jsonb_agg(jsonb_build_object('label', l.label, 'count', l.cnt) order by l.ord)
      from (
        select v.label, v.ord, count(f.id) as cnt
        from (values ('Hot', 1), ('Warm', 2), ('Cold', 3), ('Not Interested', 4), ('Unlabelled', 5)) as v(label, ord)
        left join filtered f on f.label = v.label
        group by v.label, v.ord
      ) l
    ),
    'byStatus', (
      select jsonb_agg(jsonb_build_object('status', s.status, 'count', s.cnt) order by s.ord)
      from (
        select v.status, v.ord, count(f.id) as cnt
        from (values
          ('New Lead', 1), ('Not reachable', 2), ('Working', 3), ('Closed', 4), ('Archived', 5),
          ('Sale', 6), ('Site visit done', 7), ('Next project', 8), ('Site visit pending', 9),
          ('Final call', 10), ('Didn''t pick the call', 11), ('Details send via WhatsApp', 12),
          ('Disqualified', 13), ('Asking Time for Taking Decision', 14), ('WhatsApp Done', 15)
        ) as v(status, ord)
        left join filtered f on f.status = v.status or f.second_status = v.status
        group by v.status, v.ord
      ) s
    ),
    'topItems', coalesce((
      select jsonb_agg(u.item order by u.sort_key) from (
        select jsonb_build_object('id', r.item_id, 'name', r.item_name, 'count', r.cnt) as item, r.rn as sort_key
        from ranked r where r.rn <= 8
        union all
        select jsonb_build_object('id', 'other', 'name', 'Other', 'count', sum(r.cnt)), 9::bigint
        from ranked r where r.rn > 8 having count(*) > 0
        union all
        select jsonb_build_object('id', 'unattributed', 'name', 'Unattributed', 'count', p.cnt), 10::bigint
        from per_item p where p.item_id is null
      ) u
    ), '[]'::jsonb),
    'timeline', coalesce((
      select jsonb_agg(jsonb_build_object(
               'bucket', to_char(g.bucket, 'YYYY-MM-DD"T"HH24:MI:SS'), 'count', coalesce(c.cnt, 0))
             order by g.bucket)
      from bounds bd
      cross join lateral generate_series(bd.s_from, bd.s_to, ('1 ' || p_granularity)::interval) as g(bucket)
      left join (
        select date_trunc(p_granularity, f.lead_created_time at time zone p_tz) as bucket, count(*) as cnt
        from filtered f
        group by 1
      ) c on c.bucket = g.bucket
    ), '[]'::jsonb),
    'timelineTruncated', exists (
      select 1 from filtered f, bounds bd
      where date_trunc(p_granularity, f.lead_created_time at time zone p_tz) < bd.s_from
    ),
    'generatedAt', now()
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_dashboard_platform_stats_v2(uuid, text, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.get_dashboard_platform_stats_v2(uuid, text, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, uuid, text, text, text, text, text, text) to service_role;

notify pgrst, 'reload schema';

commit;
