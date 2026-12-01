-- Call-in leads: "Came from" offers every lead platform the company has connected right now, not only Facebook and
-- Google Ads.
--
-- 20261030120000_call_in_lead_came_from.sql listed only 'facebook' and 'google_ads'. The platforms added later
-- (Webhook and the seven portals) never appeared in the "+" form. Now every lead source except Telecaller is a
-- "Came from" platform, in LEAD_SOURCES order (src/features/leads/lead-options.ts, which takes CALL_IN_PLATFORMS from
-- LEAD_SOURCES). src/features/leads/call-in-platforms.test.ts fails if a lead source is missing here.
--
-- A platform is offered while the company has it connected right now:
--   Facebook       a Page that is not disconnected (unchanged)
--   Google Ads     the active lead webhook (unchanged)
--   Webhook        the active custom webhook (custom_lead_webhooks.is_active)
--   99acres        the active 99acres URL (portal_integrations, portal_name = '99acres', is_active)
--   MagicBricks, Housing.com, Sulekha, NoBroker, OLX Home, RoofandFloor
--                  the active URL in that platform's own <platform>_integrations table (is_active)
-- Disconnect sets is_active = false, so the platform leaves the form; generating the URL again brings it back.
-- A pause (paused_at) does not count: a paused platform is still connected and stays in the form (user, 2026-12-01).
--
-- Only call-in code changes. Every check READS a platform's own table; no lead pipeline (webhook routes, ingest_* /
-- find_* functions, cleanup jobs), no other check and no lead row is changed. Unchanged and still correct:
--   list_call_in_origins   offers refs only for Facebook (ads) and Google Ads (campaigns); '[]' for every other
--                          platform, so the form shows just its name.
--   create_call_in_lead    reads call_in_platforms() / call_in_platform_connected(), so it accepts the new platforms.
--   call_in_platform_ref_name  has no branch for the new platforms, so an ad / campaign sent for them is refused.
--
-- Data: no row is inserted, updated or deleted. lead_data_came_from_check only accepts MORE values than before, so
-- every existing row still passes (VALIDATE proves it). Locks: dropping and re-adding the check takes ACCESS
-- EXCLUSIVE on lead_data for milliseconds; lock_timeout makes the migration fail and roll back cleanly instead of
-- queueing lead reads and writes behind a long query.
-- Undo: supabase/rollbacks/20261201120000_call_in_came_from_all_platforms.rollback.sql.

begin;
set local lock_timeout = '5s';

alter table public.lead_data drop constraint lead_data_came_from_check;
alter table public.lead_data add constraint lead_data_came_from_check check (
  (came_from_platform is null and came_from_ref_id is null and came_from_ref_name is null)
  or
  (lead_source = 'telecaller'
    and came_from_platform in ('facebook', 'google_ads', 'custom_webhook', '99acres', 'magicbricks', 'housing',
                               'sulekha', 'nobroker', 'olx_home', 'roofandfloor')
    and (came_from_ref_id is null) = (came_from_ref_name is null))
) not valid;
alter table public.lead_data validate constraint lead_data_came_from_check;

-- In LEAD_SOURCES order, Telecaller left out: it is how a call-in lead entered, never where the person came from.
create or replace function public.call_in_platforms()
returns text[] language sql immutable set search_path = '' as $$
  select array['facebook', 'google_ads', 'custom_webhook', '99acres', 'magicbricks', 'housing', 'sulekha', 'nobroker',
               'olx_home', 'roofandfloor']::text[]
$$;

-- Connected right now. Facebook = a Page that is not disconnected (a Page waiting for re-authorisation is still
-- connected); Google Ads = the active lead webhook, the only way Google leads arrive; every other platform = its
-- active URL (Disconnect sets is_active = false). paused_at is not checked: a paused platform stays offered.
create or replace function public.call_in_platform_connected(p_tenant_id uuid, p_platform text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case p_platform
    when 'facebook' then exists (
      select 1 from public.facebook_pages as fp
      where fp.tenant_id = p_tenant_id and fp.connection_status <> 'disconnected')
    when 'google_ads' then exists (
      select 1 from public.google_lead_webhooks as w
      where w.tenant_id = p_tenant_id and w.is_active)
    when 'custom_webhook' then exists (
      select 1 from public.custom_lead_webhooks as cw
      where cw.tenant_id = p_tenant_id and cw.is_active)
    when '99acres' then exists (
      select 1 from public.portal_integrations as pi
      where pi.tenant_id = p_tenant_id and pi.portal_name = '99acres' and pi.is_active)
    when 'magicbricks' then exists (
      select 1 from public.magicbricks_integrations as mi
      where mi.tenant_id = p_tenant_id and mi.is_active)
    when 'housing' then exists (
      select 1 from public.housing_integrations as hi
      where hi.tenant_id = p_tenant_id and hi.is_active)
    when 'sulekha' then exists (
      select 1 from public.sulekha_integrations as si
      where si.tenant_id = p_tenant_id and si.is_active)
    when 'nobroker' then exists (
      select 1 from public.nobroker_integrations as ni
      where ni.tenant_id = p_tenant_id and ni.is_active)
    when 'olx_home' then exists (
      select 1 from public.olx_home_integrations as oi
      where oi.tenant_id = p_tenant_id and oi.is_active)
    when 'roofandfloor' then exists (
      select 1 from public.roofandfloor_integrations as ri
      where ri.tenant_id = p_tenant_id and ri.is_active)
    else false
  end
$$;

-- create or replace keeps the grants from 20261030120000; restated so this file is complete on its own.
revoke all on function public.call_in_platforms() from public, anon, authenticated;
revoke all on function public.call_in_platform_connected(uuid, text) from public, anon, authenticated;
grant execute on function public.call_in_platforms() to service_role;
grant execute on function public.call_in_platform_connected(uuid, text) to service_role;

commit;
