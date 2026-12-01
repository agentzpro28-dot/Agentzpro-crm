-- ROLLBACK for supabase/migrations/20261201120000_call_in_came_from_all_platforms.sql. Never applied automatically:
-- this folder is not supabase/migrations. Run by hand, only on the owner's explicit OK.
--
-- Order: revert the app FIRST, then run this. The previous app accepts only Facebook / Google Ads for "Came from".
--
-- Restores the Facebook / Google Ads versions of call_in_platforms() and call_in_platform_connected() (bodies from
-- 20261030120000_call_in_lead_came_from.sql, unchanged), so the "+" form offers only those two again.
--
-- lead_data_came_from_check is deliberately LEFT as the migration made it (all 10 platforms). A narrowed check would be
-- enforced on every later UPDATE of a call-in lead already credited to another platform (status, label, assignee),
-- and those updates would fail. Once these functions are reverted nothing can write a new platform value anyway.
-- Data: no row is inserted, updated or deleted. Call-in leads saved with another platform keep it.

begin;
set local lock_timeout = '5s';

create or replace function public.call_in_platforms()
returns text[] language sql immutable set search_path = '' as $$
  select array['facebook', 'google_ads']::text[]
$$;

create or replace function public.call_in_platform_connected(p_tenant_id uuid, p_platform text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case p_platform
    when 'facebook' then exists (
      select 1 from public.facebook_pages as fp
      where fp.tenant_id = p_tenant_id and fp.connection_status <> 'disconnected')
    when 'google_ads' then exists (
      select 1 from public.google_lead_webhooks as w
      where w.tenant_id = p_tenant_id and w.is_active)
    else false
  end
$$;

revoke all on function public.call_in_platforms() from public, anon, authenticated;
revoke all on function public.call_in_platform_connected(uuid, text) from public, anon, authenticated;
grant execute on function public.call_in_platforms() to service_role;
grant execute on function public.call_in_platform_connected(uuid, text) to service_role;

commit;
