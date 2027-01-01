-- Undo of supabase/migrations/20270101120000_projects_and_units.sql.
-- Run only after the code that uses it (/projects, /api/projects and /api/units) is reverted.
-- Refuses while any project exists: undoing would delete the companies' projects, units and price history.
begin;
set local lock_timeout = '5s';
lock table public.projects in access exclusive mode;
do $$ begin
  if exists (select 1 from public.projects) then raise exception 'Projects exist. Nothing was undone.'; end if;
end $$;
drop function if exists public.undo_unit_import(uuid, uuid, uuid, uuid);
drop function if exists public.import_units(uuid, uuid, uuid, uuid, text, jsonb, boolean);
drop function if exists public.delete_unit(uuid, uuid, uuid);
drop function if exists public.set_unit_status(uuid, uuid, uuid, text, text);
drop function if exists public.save_unit(uuid, uuid, uuid, uuid, timestamptz, uuid, integer, text, text, text, numeric, text, bigint);
drop function if exists public.delete_project(uuid, uuid, uuid);
drop function if exists public.set_project_active(uuid, uuid, uuid, boolean);
drop function if exists public.save_project(uuid, uuid, uuid, timestamptz, text, text, text, text, jsonb);
drop function if exists public.get_project_units(uuid, uuid, uuid, uuid);
drop function if exists public.get_projects(uuid, uuid);
drop function if exists public.project_unit_json(public.project_units);
drop function if exists public.lock_project(uuid, uuid, uuid);
drop function if exists public.assert_company_owner(uuid, uuid);
drop function if exists public.is_company_owner(uuid, uuid);
drop table if exists public.unit_changes, public.project_units, public.unit_imports, public.project_towers;
alter table public.projects no force row level security;
alter table public.projects
  drop constraint projects_tenant_name_key, drop constraint projects_name_length_check,
  drop column name_key, drop column rera_number, drop column location, drop column project_type;
notify pgrst, 'reload schema';
commit;
