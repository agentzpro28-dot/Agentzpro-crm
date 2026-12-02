-- Rollback of 20261202120000_drop_old_dashboard_stats_functions.sql: restores both functions exactly as they were
-- live before the drop (body, settings and grants). Each body below was checked against prod on 2026-12-02:
-- md5(prosrc) get_dashboard_platform_stats = 149bda317b4033cb44be226ffcb1b36f,
-- md5(prosrc) get_dashboard_stats          = c3dc3724322f73e59eeb4994e81e2bc6.
--
-- RUN THIS FIRST before either of these, because both need the old functions:
--   * a Vercel Instant Rollback (or redeploy) to an app version older than main 934f59d (2026-11-04), which still
--     calls get_dashboard_platform_stats or get_dashboard_stats;
--   * the older rollback scripts 20261029120000_dashboard_platform_stats.rollback.sql or
--     20261103120000_google_campaign_filter.rollback.sql.

-- get_dashboard_platform_stats: the body from 20261030120000_call_in_lead_came_from.sql, unchanged.
create or replace function public.get_dashboard_platform_stats(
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
  p_granularity text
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
           ld.lead_source, ld.lead_ad_ref, ld.came_from_ref_name
    from public.lead_data as ld
    where ld.tenant_id = p_tenant_id
      and (case when p_lead_source = 'telecaller' then ld.lead_source = 'telecaller'
                else ld.lead_platform = p_lead_source end)
      and (p_page_record_id is null or ld.facebook_page_record_id = p_page_record_id)
      and (p_ad_id is null
           or (p_ad_id = 'unattributed' and ld.lead_ad_ref is null and ld.lead_platform = 'facebook')
           or (p_ad_id <> 'unattributed' and ld.lead_ad_ref = p_ad_id and ld.lead_platform = 'facebook'))
      and (p_status is null or ld.status = p_status)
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
        from (values ('Hot', 1), ('Warm', 2), ('Cold', 3), ('Not Interested', 4)) as v(label, ord)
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
          ('Disqualified', 13), ('Asking Time for Taking Decision', 14)
        ) as v(status, ord)
        left join filtered f on f.status = v.status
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

revoke all on function public.get_dashboard_platform_stats(uuid, text, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.get_dashboard_platform_stats(uuid, text, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, uuid, text, text, text, text, text) to service_role;

-- get_dashboard_stats: the body from 20261028120000_google_ads_leads.sql, unchanged.
create or replace function public.get_dashboard_stats(
  p_tenant_id uuid,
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
  p_search text,
  p_search_digits text,
  p_tz text,
  p_granularity text
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_pattern text;
  v_result jsonb;
begin
  if p_tenant_id is null then
    raise exception 'tenant is required';
  end if;
  if p_granularity not in ('hour', 'day', 'month') then
    raise exception 'invalid granularity';
  end if;

  -- queryLeads matches ilike '%<raw>%' through PostgREST, which turns '*' into '%'.
  v_pattern := case when p_search is null or p_search = '' then null
                    else '%' || replace(p_search, '*', '%') || '%' end;

  with base as (
    select ld.id, ld.ad_id, ld.ad_name, ld.facebook_page_record_id, ld.lead_created_time, ld.status, ld.label, ld.lead_source
    from public.lead_data as ld
    where ld.tenant_id = p_tenant_id
      and (p_page_record_id is null or ld.facebook_page_record_id = p_page_record_id)
      and (p_ad_id is null
           or (p_ad_id = 'unattributed' and ld.ad_id is null and ld.lead_source = 'facebook')
           or (p_ad_id <> 'unattributed' and ld.ad_id = p_ad_id))
      and (p_status is null or ld.status = p_status)
      and (p_label is null or ld.label = p_label)
      and (v_pattern is null
           or ld.lead_name ilike v_pattern
           or ld.lead_email ilike v_pattern
           or ld.lead_phone ilike v_pattern
           or (p_search_digits is not null and ld.lead_phone_normalized = p_search_digits))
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
  ), per_ad as (
    select f.ad_id,
           (array_agg(f.ad_name order by f.lead_created_time desc) filter (where f.ad_name is not null))[1] as ad_name,
           count(*) as cnt
    from filtered f
    where f.lead_source = 'facebook'
    group by f.ad_id
  ), ranked as (
    select p.ad_id, p.ad_name, p.cnt, row_number() over (order by p.cnt desc, p.ad_id) as rn
    from per_ad p where p.ad_id is not null
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'monthToDate', (select count(*) from base b
                    where b.lead_created_time >= p_month_from and b.lead_created_time < p_month_to),
    'previousMonthSamePeriod', (select count(*) from base b
                    where b.lead_created_time >= p_prev_month_from and b.lead_created_time < p_prev_month_to),
    'byPage', coalesce((
      select jsonb_agg(jsonb_build_object('pageRecordId', x.page_id, 'pageName', x.page_name, 'count', x.cnt)
                       order by x.cnt desc, x.page_name)
      from (
        select f.facebook_page_record_id as page_id,
               case when f.lead_source = 'telecaller' then 'Telecaller'
                    when f.lead_source = 'google_ads' then 'Google Ads'
                    else coalesce(fp.facebook_page_name, 'Unknown Page') end as page_name,
               count(*) as cnt
        from filtered f
        left join public.facebook_pages fp
          on fp.id = f.facebook_page_record_id and fp.tenant_id = p_tenant_id
        group by f.lead_source, f.facebook_page_record_id, fp.facebook_page_name
      ) x
    ), '[]'::jsonb),
    'byLabel', (
      select jsonb_agg(jsonb_build_object('label', l.label, 'count', l.cnt) order by l.ord)
      from (
        select v.label, v.ord, count(f.id) as cnt
        from (values ('Hot', 1), ('Warm', 2), ('Cold', 3), ('Not Interested', 4)) as v(label, ord)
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
          ('Disqualified', 13), ('Asking Time for Taking Decision', 14)
        ) as v(status, ord)
        left join filtered f on f.status = v.status
        group by v.status, v.ord
      ) s
    ),
    'topAds', coalesce((
      select jsonb_agg(u.item order by u.sort_key) from (
        select jsonb_build_object('adId', r.ad_id, 'name', r.ad_name, 'count', r.cnt) as item, r.rn as sort_key
        from ranked r where r.rn <= 8
        union all
        select jsonb_build_object('adId', 'other', 'name', 'Other', 'count', sum(r.cnt)), 9::bigint
        from ranked r where r.rn > 8 having count(*) > 0
        union all
        select jsonb_build_object('adId', 'unattributed', 'name', 'Unattributed', 'count', p.cnt), 10::bigint
        from per_ad p where p.ad_id is null
        union all
        select jsonb_build_object('adId', 'telecaller', 'name', 'Telecaller', 'count', count(*)), 11::bigint
        from filtered f where f.lead_source = 'telecaller' having count(*) > 0
        union all
        select jsonb_build_object('adId', 'google_ads', 'name', 'Google Ads', 'count', count(*)), 12::bigint
        from filtered f where f.lead_source = 'google_ads' having count(*) > 0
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

revoke all on function public.get_dashboard_stats(uuid, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, uuid, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.get_dashboard_stats(uuid, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, uuid, text, text, text, text, text, text, text) to service_role;
