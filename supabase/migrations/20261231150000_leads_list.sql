-- The Leads page: strongest leads first, a "Duplicate" tag and the row colours.
--
-- 1. lead_data.sort_strength   worked out by the database from the main status and the label, never written by anyone:
--    1 Hot, 2 Warm, 3 Cold, 4 Not Interested, 5 won or lost. Keep the final statuses in step with FINAL_LEAD_STATUSES
--    in src/features/leads/lead-options.ts (a unit test compares them).
-- 2. Two indexes: the new order, and finding the same phone number inside one company.
-- 3. get_lead_list_flags()     read-only: for the rows on screen, how many leads of the company share the phone number,
--    and whether the lead needs attention (its next step is late, or nothing happened for more than 4 days).
--
-- Adding the column rewrites lead_data once (a short lock; no value people typed changes and no trigger runs).
-- ORDER: apply this first, then deploy the code that uses it. The live app ignores all of it.
-- Undo: supabase/rollbacks/20261231150000_leads_list.rollback.sql (only after the calling code is reverted).

begin;
-- Fail cleanly instead of holding up incoming leads.
set local lock_timeout = '5s';

alter table public.lead_data add column sort_strength smallint generated always as (
  case
    when status in ('Sale', 'Closed', 'Disqualified', 'Archived') then 5
    when label = 'Hot' then 1
    when label = 'Warm' then 2
    when label = 'Cold' then 3
    else 4
  end
) stored;

create index lead_data_tenant_strength_idx on public.lead_data (tenant_id, sort_strength, lead_created_time desc, id desc);
-- Ten digits or more: a blank or cut-off number is never a duplicate.
create index lead_data_tenant_phone_idx on public.lead_data (tenant_id, lead_phone_normalized)
  where length(lead_phone_normalized) >= 10;

create or replace function public.get_lead_list_flags(p_tenant_id uuid, p_lead_ids uuid[])
returns table (lead_id uuid, same_phone integer, needs_attention boolean)
language sql stable security definer set search_path = '' as $$
  select l.id,
    -- Counts the lead itself, so 2 or more is a duplicate.
    case when length(l.lead_phone_normalized) >= 10 then (
      select count(*)::integer from public.lead_data as d
      where d.tenant_id = p_tenant_id and length(d.lead_phone_normalized) >= 10 and d.lead_phone_normalized = l.lead_phone_normalized
    ) else 0 end,
    l.status not in ('Sale', 'Closed', 'Disqualified', 'Archived') and (
      exists (
        select 1 from public.lead_tasks as t
        where t.tenant_id = p_tenant_id and t.lead_id = l.id and t.status = 'open' and t.due_at < now()
      )
      -- The rule of "Going cold" on Today: arriving and being handed to someone is not contact.
      or coalesce((
        select a.created_at from public.lead_activities as a
        where a.tenant_id = p_tenant_id and a.lead_id = l.id and a.type not in ('lead_created', 'lead_assigned')
        order by a.created_at desc limit 1
      ), l.lead_created_time) < now() - interval '4 days'
    )
  from public.lead_data as l
  where l.tenant_id = p_tenant_id and l.id = any (p_lead_ids);
$$;

revoke all on function public.get_lead_list_flags(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.get_lead_list_flags(uuid, uuid[]) to service_role;

notify pgrst, 'reload schema';

commit;
