-- The Projects page (/projects), part 1: projects, towers, units, their price and status, and the Excel import.
--
-- public.projects exists since 20260902120000 and has never held a row. It is extended here, not replaced.
--   project_towers   the towers of a flat project. A project may have none.
--   project_units    one flat or plot. Status is set by hand until Bookings is built.
--   unit_imports     one row per Excel import, so that it can be undone.
--   unit_changes     who changed a unit's price or status, from what to what. Never edited; it goes only with its unit.
--
-- Who may do what is decided HERE from the actor's own membership: every active member reads the visible projects; only
-- the company owner changes anything or sees hidden projects. A project of another company looks like one that does not
-- exist (PJ404). The four new tables are read and written ONLY by the functions below; service_role included.
--
-- Two people at once: a status change is refused unless the unit still has the status the person saw, an edit unless
-- nobody saved the unit or project since (PJ001). Adding units, importing and editing a project lock the project first.
--
-- Error codes the server turns into messages:
--   PJ404 not found   PJ001 changed by someone else   PJ003 type is fixed once there are units   PJ004 tower has units
--   PJ005 project has units or leads   PJ006 only an available unit can be deleted   PJ007 imported units were changed
--   (the detail names them)   PJ008 import already undone   23505 name or number already used   22023 bad input
--
-- No existing row, function or trigger changes; leads are not touched.
-- ORDER: apply this first, then deploy the code that uses it.
-- Undo: supabase/rollbacks/20270101120000_projects_and_units.rollback.sql (refuses while any project exists).

begin;
set local lock_timeout = '5s';

alter table public.projects
  add column project_type text not null check (project_type in ('flat', 'plot')),
  add column location text check (length(location) between 1 and 200),
  add column rera_number text check (length(rera_number) between 1 and 100),
  add column name_key text generated always as (pg_catalog.lower(pg_catalog.regexp_replace(project_name, '\s', '', 'g'))) stored,
  add constraint projects_name_length_check check (length(project_name) <= 100),
  add constraint projects_tenant_name_key unique (tenant_id, name_key);
alter table public.projects force row level security;

create table public.project_towers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  project_id uuid not null,
  tower_name text not null check (tower_name = btrim(tower_name) and length(tower_name) between 1 and 40),
  name_key text generated always as (pg_catalog.lower(pg_catalog.regexp_replace(tower_name, '\s', '', 'g'))) stored,
  import_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint project_towers_project_fk foreign key (tenant_id, project_id) references public.projects(tenant_id, id) on delete cascade,
  constraint project_towers_scope_key unique (tenant_id, project_id, id),
  -- Checked at the end of each statement, so two towers can swap names in one save.
  constraint project_towers_name_key unique (project_id, name_key) deferrable initially immediate
);

create table public.unit_imports (
  -- Made by the browser when the file is chosen: sending the same import twice adds its units once.
  id uuid primary key,
  tenant_id uuid not null,
  project_id uuid not null,
  file_name text not null check (length(file_name) between 1 and 200),
  unit_count integer not null check (unit_count > 0),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid,
  constraint unit_imports_project_fk foreign key (tenant_id, project_id) references public.projects(tenant_id, id) on delete cascade,
  constraint unit_imports_undone_check check ((undone_at is null) = (undone_by is null))
);
create index unit_imports_project_idx on public.unit_imports (tenant_id, project_id, created_at desc);

create table public.project_units (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  project_id uuid not null,
  tower_id uuid,
  -- A flat has a floor (0 is the ground floor), a plot has a row.
  floor smallint check (floor between -5 and 200),
  row_label text check (row_label = btrim(row_label) and length(row_label) between 1 and 10),
  unit_number text not null check (unit_number = btrim(unit_number) and length(unit_number) between 1 and 20),
  number_key text generated always as (pg_catalog.lower(pg_catalog.regexp_replace(unit_number, '\s', '', 'g'))) stored,
  unit_type text not null check (unit_type = btrim(unit_type) and length(unit_type) between 1 and 40),
  size_sqft numeric(9, 2) check (size_sqft > 0),
  facing text check (length(facing) between 1 and 30),
  -- Whole rupees. At least 1 lakh: 75 typed for 75 lakhs must never be saved as 75 rupees.
  price bigint not null check (price between 100000 and 100000000000),
  status text not null default 'available' check (status in ('available', 'booked', 'sold')),
  import_id uuid references public.unit_imports(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint project_units_project_fk foreign key (tenant_id, project_id) references public.projects(tenant_id, id) on delete cascade,
  constraint project_units_tower_fk foreign key (tenant_id, project_id, tower_id) references public.project_towers(tenant_id, project_id, id),
  constraint project_units_place_check check ((floor is null) <> (row_label is null)),
  constraint project_units_scope_key unique (tenant_id, id),
  -- "Not distinct": units without a tower may not share a number either.
  constraint project_units_number_key unique nulls not distinct (project_id, tower_id, number_key)
);
create index project_units_import_idx on public.project_units (import_id) where import_id is not null;
create index project_units_tenant_project_idx on public.project_units (tenant_id, project_id, tower_id);

create table public.unit_changes (
  id bigint generated always as identity primary key,
  tenant_id uuid not null,
  unit_id uuid not null,
  old_price bigint not null, new_price bigint not null,
  old_status text not null, new_status text not null,
  changed_by uuid not null,
  changed_at timestamptz not null default now(),
  constraint unit_changes_unit_fk foreign key (tenant_id, unit_id) references public.project_units(tenant_id, id) on delete cascade
);
create index unit_changes_unit_idx on public.unit_changes (tenant_id, unit_id, changed_at desc);

create trigger project_towers_set_updated_at before update on public.project_towers for each row execute function public.set_updated_at();
create trigger project_units_set_updated_at before update on public.project_units for each row execute function public.set_updated_at();

do $$
declare t text;
begin
  foreach t in array array['project_towers', 'unit_imports', 'project_units', 'unit_changes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Shared
-- ---------------------------------------------------------------------------
create or replace function public.is_company_owner(p_tenant_id uuid, p_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tenant_memberships as m
    where m.tenant_id = p_tenant_id and m.user_id = p_user_id and m.membership_status = 'active' and m.membership_role = 'owner'
  );
$$;

create or replace function public.assert_company_owner(p_tenant_id uuid, p_user_id uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_active_tenant_member(p_tenant_id, p_user_id);
  if not public.is_company_owner(p_tenant_id, p_user_id) then
    raise exception 'Only the company owner can change projects' using errcode = '42501';
  end if;
end;
$$;

-- Proves the actor may change this project, locks it and returns it.
create or replace function public.lock_project(p_tenant_id uuid, p_project_id uuid, p_actor_user_id uuid)
returns public.projects language plpgsql security definer set search_path = '' as $$
declare v_project public.projects;
begin
  perform public.assert_company_owner(p_tenant_id, p_actor_user_id);
  select * into v_project from public.projects as p where p.tenant_id = p_tenant_id and p.id = p_project_id for no key update;
  if not found then raise exception 'Project not found' using errcode = 'PJ404'; end if;
  return v_project;
end;
$$;

create or replace function public.project_unit_json(p_unit public.project_units)
returns jsonb language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('id', p_unit.id, 'projectId', p_unit.project_id, 'towerId', p_unit.tower_id, 'floor', p_unit.floor,
    'rowLabel', p_unit.row_label, 'number', p_unit.unit_number, 'type', p_unit.unit_type, 'sizeSqft', p_unit.size_sqft,
    'facing', p_unit.facing, 'price', p_unit.price, 'status', p_unit.status, 'updatedAt', p_unit.updated_at);
$$;

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------
-- Every project with its towers and counts. "towers" ends with an entry without id when some units have no tower.
create or replace function public.get_projects(p_tenant_id uuid, p_actor_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_owner boolean;
  v_result jsonb;
begin
  perform public.assert_active_tenant_member(p_tenant_id, p_actor_user_id);
  v_owner := public.is_company_owner(p_tenant_id, p_actor_user_id);
  with shown as (
    select * from public.projects as p where p.tenant_id = p_tenant_id and (p.is_active or v_owner)
  ),
  counted as (
    select u.project_id, u.tower_id, count(*) filter (where u.status = 'available') as available,
      count(*) filter (where u.status = 'booked') as booked, count(*) filter (where u.status = 'sold') as sold
    from public.project_units as u where u.tenant_id = p_tenant_id group by u.project_id, u.tower_id
  ),
  tower_rows as (
    select t.project_id, t.id, t.tower_name, t.name_key, coalesce(c.available, 0) as available, coalesce(c.booked, 0) as booked, coalesce(c.sold, 0) as sold
    from public.project_towers as t left join counted as c on c.tower_id = t.id where t.tenant_id = p_tenant_id
    union all
    select c.project_id, null, null, null, c.available, c.booked, c.sold from counted as c where c.tower_id is null
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'name', p.project_name, 'type', p.project_type, 'location', p.location, 'reraNumber', p.rera_number,
    'isActive', p.is_active, 'updatedAt', p.updated_at,
    'towers', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.tower_name, 'available', t.available,
        'booked', t.booked, 'sold', t.sold) order by t.id is null, length(t.name_key), t.name_key) from tower_rows as t where t.project_id = p.id), '[]'::jsonb),
    'lastImport', case when v_owner then (select jsonb_build_object('id', i.id, 'fileName', i.file_name, 'unitCount', i.unit_count, 'createdAt', i.created_at)
        from public.unit_imports as i where i.tenant_id = p_tenant_id and i.project_id = p.id and i.undone_at is null order by i.created_at desc limit 1) end
  ) order by p.created_at, p.id), '[]'::jsonb) into v_result
  from shown as p;
  return v_result;
end;
$$;

-- The units of one tower, or those without a tower when p_tower_id is null.
create or replace function public.get_project_units(p_tenant_id uuid, p_actor_user_id uuid, p_project_id uuid, p_tower_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_active_tenant_member(p_tenant_id, p_actor_user_id);
  if not exists (select 1 from public.projects as p where p.tenant_id = p_tenant_id and p.id = p_project_id
      and (p.is_active or public.is_company_owner(p_tenant_id, p_actor_user_id))) then
    raise exception 'Project not found' using errcode = 'PJ404';
  end if;
  return (select coalesce(jsonb_agg(public.project_unit_json(u)), '[]'::jsonb) from public.project_units as u
    where u.tenant_id = p_tenant_id and u.project_id = p_project_id and u.tower_id is not distinct from p_tower_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Projects
-- ---------------------------------------------------------------------------
-- p_project_id null = a new project. p_towers = every tower the project should have: [{"id": uuid or null, "name": text}].
create or replace function public.save_project(
  p_tenant_id uuid, p_actor_user_id uuid, p_project_id uuid, p_seen_updated_at timestamptz,
  p_name text, p_type text, p_location text, p_rera_number text, p_towers jsonb
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_project public.projects;
  v_id uuid := p_project_id;
begin
  if p_type = 'plot' and jsonb_array_length(p_towers) > 0 then
    raise exception 'A plot project has no towers' using errcode = '22023';
  end if;
  if v_id is null then
    perform public.assert_company_owner(p_tenant_id, p_actor_user_id);
    insert into public.projects (tenant_id, project_name, project_type, location, rera_number)
    values (p_tenant_id, p_name, p_type, p_location, p_rera_number) returning id into v_id;
  else
    v_project := public.lock_project(p_tenant_id, v_id, p_actor_user_id);
    if v_project.updated_at is distinct from p_seen_updated_at then
      raise exception 'Project changed' using errcode = 'PJ001';
    end if;
    if v_project.project_type <> p_type and exists (select 1 from public.project_units as u where u.tenant_id = p_tenant_id and u.project_id = v_id) then
      raise exception 'Project type is fixed' using errcode = 'PJ003';
    end if;
    update public.projects set project_name = p_name, project_type = p_type, location = p_location, rera_number = p_rera_number
    where tenant_id = p_tenant_id and id = v_id;
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_towers) as given(id uuid, name text) where given.id is not null
      and not exists (select 1 from public.project_towers as t where t.tenant_id = p_tenant_id and t.project_id = v_id and t.id = given.id)
  ) then
    raise exception 'Tower not found' using errcode = 'PJ001';
  end if;
  if exists (
    select 1 from public.project_towers as t join public.project_units as u on u.tenant_id = t.tenant_id and u.project_id = t.project_id and u.tower_id = t.id
    where t.tenant_id = p_tenant_id and t.project_id = v_id
      and not exists (select 1 from jsonb_to_recordset(p_towers) as given(id uuid, name text) where given.id = t.id)
  ) then
    raise exception 'Tower has units' using errcode = 'PJ004';
  end if;
  delete from public.project_towers as t where t.tenant_id = p_tenant_id and t.project_id = v_id
    and not exists (select 1 from jsonb_to_recordset(p_towers) as given(id uuid, name text) where given.id = t.id);
  update public.project_towers as t set tower_name = given.name from jsonb_to_recordset(p_towers) as given(id uuid, name text)
    where t.tenant_id = p_tenant_id and t.project_id = v_id and t.id = given.id and t.tower_name <> given.name;
  insert into public.project_towers (tenant_id, project_id, tower_name)
    select p_tenant_id, v_id, given.name from jsonb_to_recordset(p_towers) as given(id uuid, name text) where given.id is null;
  return v_id;
end;
$$;

create or replace function public.set_project_active(p_tenant_id uuid, p_actor_user_id uuid, p_project_id uuid, p_is_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_project(p_tenant_id, p_project_id, p_actor_user_id);
  update public.projects set is_active = p_is_active where tenant_id = p_tenant_id and id = p_project_id;
end;
$$;

create or replace function public.delete_project(p_tenant_id uuid, p_actor_user_id uuid, p_project_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_project(p_tenant_id, p_project_id, p_actor_user_id);
  if exists (select 1 from public.project_units as u where u.tenant_id = p_tenant_id and u.project_id = p_project_id) then
    raise exception 'Project has units' using errcode = 'PJ005';
  end if;
  begin
    delete from public.projects where tenant_id = p_tenant_id and id = p_project_id;
  exception when foreign_key_violation then
    raise exception 'Project is used by leads' using errcode = 'PJ005';
  end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Units
-- ---------------------------------------------------------------------------
-- p_unit_id null = a new, available unit. The project of an existing unit never changes.
create or replace function public.save_unit(
  p_tenant_id uuid, p_actor_user_id uuid, p_project_id uuid, p_unit_id uuid, p_seen_updated_at timestamptz,
  p_tower_id uuid, p_floor integer, p_row_label text, p_number text, p_type text, p_size_sqft numeric, p_facing text, p_price bigint
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_project public.projects := public.lock_project(p_tenant_id, p_project_id, p_actor_user_id);
  v_old public.project_units;
  v_unit public.project_units;
begin
  if (v_project.project_type = 'flat') <> (p_floor is not null) or (p_tower_id is not null and v_project.project_type = 'plot') then
    raise exception 'A flat needs a floor, a plot needs a row' using errcode = '22023';
  end if;
  if p_tower_id is not null and not exists (
    select 1 from public.project_towers as t where t.tenant_id = p_tenant_id and t.project_id = p_project_id and t.id = p_tower_id
  ) then
    raise exception 'Tower not found' using errcode = 'PJ001';
  end if;
  if p_unit_id is null then
    insert into public.project_units (tenant_id, project_id, tower_id, floor, row_label, unit_number, unit_type, size_sqft, facing, price)
    values (p_tenant_id, p_project_id, p_tower_id, p_floor, p_row_label, p_number, p_type, p_size_sqft, p_facing, p_price)
    returning * into v_unit;
    return public.project_unit_json(v_unit);
  end if;
  select * into v_old from public.project_units as u where u.tenant_id = p_tenant_id and u.project_id = p_project_id and u.id = p_unit_id for update;
  if not found then raise exception 'Unit not found' using errcode = 'PJ404'; end if;
  if v_old.updated_at is distinct from p_seen_updated_at then raise exception 'Unit changed' using errcode = 'PJ001'; end if;
  update public.project_units set tower_id = p_tower_id, floor = p_floor, row_label = p_row_label, unit_number = p_number,
    unit_type = p_type, size_sqft = p_size_sqft, facing = p_facing, price = p_price
  where tenant_id = p_tenant_id and id = p_unit_id returning * into v_unit;
  if v_old.price <> v_unit.price then
    insert into public.unit_changes (tenant_id, unit_id, old_price, new_price, old_status, new_status, changed_by)
    values (p_tenant_id, p_unit_id, v_old.price, v_unit.price, v_old.status, v_unit.status, p_actor_user_id);
  end if;
  return public.project_unit_json(v_unit);
end;
$$;

create or replace function public.set_unit_status(p_tenant_id uuid, p_actor_user_id uuid, p_unit_id uuid, p_seen_status text, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_old public.project_units;
  v_unit public.project_units;
begin
  perform public.assert_company_owner(p_tenant_id, p_actor_user_id);
  select * into v_old from public.project_units as u where u.tenant_id = p_tenant_id and u.id = p_unit_id for update;
  if not found then raise exception 'Unit not found' using errcode = 'PJ404'; end if;
  if v_old.status is distinct from p_seen_status then raise exception 'Unit changed' using errcode = 'PJ001'; end if;
  if v_old.status = p_status then return public.project_unit_json(v_old); end if;
  update public.project_units set status = p_status where tenant_id = p_tenant_id and id = p_unit_id returning * into v_unit;
  insert into public.unit_changes (tenant_id, unit_id, old_price, new_price, old_status, new_status, changed_by)
  values (p_tenant_id, p_unit_id, v_old.price, v_unit.price, v_old.status, v_unit.status, p_actor_user_id);
  return public.project_unit_json(v_unit);
end;
$$;

create or replace function public.delete_unit(p_tenant_id uuid, p_actor_user_id uuid, p_unit_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  perform public.assert_company_owner(p_tenant_id, p_actor_user_id);
  select u.status into v_status from public.project_units as u where u.tenant_id = p_tenant_id and u.id = p_unit_id for update;
  if not found then raise exception 'Unit not found' using errcode = 'PJ404'; end if;
  if v_status <> 'available' then raise exception 'Unit is not available' using errcode = 'PJ006'; end if;
  delete from public.project_units where tenant_id = p_tenant_id and id = p_unit_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Excel import
-- ---------------------------------------------------------------------------
-- p_rows: [{"row", "tower", "floor", "rowLabel", "number", "type", "sizeSqft", "facing", "price", "status"}], already
-- checked by the server. Returns {"existing": [row numbers whose unit is already saved], "newTowers": [names], "added": n}.
-- Nothing is saved when p_check_only, or when any unit already exists. Otherwise all rows are saved, or none.
create or replace function public.import_units(
  p_tenant_id uuid, p_actor_user_id uuid, p_project_id uuid, p_import_id uuid, p_file_name text, p_rows jsonb, p_check_only boolean
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_project public.projects := public.lock_project(p_tenant_id, p_project_id, p_actor_user_id);
  v_done public.unit_imports;
  v_existing jsonb;
  v_new_towers jsonb;
  v_added integer;
begin
  -- Before anything else: a second click finds its own units saved, which is not an error.
  select * into v_done from public.unit_imports as i where i.id = p_import_id;
  if found then
    if v_done.tenant_id <> p_tenant_id or v_done.project_id <> p_project_id or v_done.undone_at is not null then
      raise exception 'Import was already undone' using errcode = 'PJ008';
    end if;
    return jsonb_build_object('existing', '[]'::jsonb, 'newTowers', '[]'::jsonb, 'added', v_done.unit_count);
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_rows) as r(tower text, floor integer)
    where (v_project.project_type = 'flat') <> (r.floor is not null) or (v_project.project_type = 'plot' and r.tower is not null)
  ) then
    raise exception 'A flat needs a floor, a plot needs a row' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(r."row" order by r."row"), '[]'::jsonb) into v_existing
  from jsonb_to_recordset(p_rows) as r("row" integer, tower text, number text)
  left join public.project_towers as t on t.tenant_id = p_tenant_id and t.project_id = p_project_id
    and t.name_key = lower(regexp_replace(r.tower, '\s', '', 'g'))
  join public.project_units as u on u.tenant_id = p_tenant_id and u.project_id = p_project_id
    and u.number_key = lower(regexp_replace(r.number, '\s', '', 'g'))
    and ((r.tower is null and u.tower_id is null) or u.tower_id = t.id);
  select coalesce(jsonb_agg(n.name order by n.name), '[]'::jsonb) into v_new_towers from (
    select min(r.tower) as name from jsonb_to_recordset(p_rows) as r(tower text)
    where r.tower is not null and not exists (
      select 1 from public.project_towers as t where t.tenant_id = p_tenant_id and t.project_id = p_project_id
        and t.name_key = lower(regexp_replace(r.tower, '\s', '', 'g')))
    group by lower(regexp_replace(r.tower, '\s', '', 'g'))
  ) as n;
  if p_check_only or v_existing <> '[]'::jsonb then
    return jsonb_build_object('existing', v_existing, 'newTowers', v_new_towers, 'added', 0);
  end if;

  insert into public.unit_imports (id, tenant_id, project_id, file_name, unit_count, created_by)
  values (p_import_id, p_tenant_id, p_project_id, p_file_name, jsonb_array_length(p_rows), p_actor_user_id);
  if v_new_towers <> '[]'::jsonb then
    insert into public.project_towers (tenant_id, project_id, tower_name, import_id)
    select p_tenant_id, p_project_id, name, p_import_id from jsonb_array_elements_text(v_new_towers) as name;
    -- Someone editing the project now would not see these towers: their save must be refused.
    update public.projects set updated_at = now() where tenant_id = p_tenant_id and id = p_project_id;
  end if;
  insert into public.project_units (tenant_id, project_id, tower_id, floor, row_label, unit_number, unit_type, size_sqft, facing, price, status, import_id)
  select p_tenant_id, p_project_id, t.id, r.floor, r."rowLabel", r.number, r.type, r."sizeSqft", r.facing, r.price, r.status, p_import_id
  from jsonb_to_recordset(p_rows) as r(tower text, floor integer, "rowLabel" text, number text, type text, "sizeSqft" numeric, facing text, price bigint, status text)
  left join public.project_towers as t on t.tenant_id = p_tenant_id and t.project_id = p_project_id
    and t.name_key = lower(regexp_replace(r.tower, '\s', '', 'g'));
  get diagnostics v_added = row_count;
  return jsonb_build_object('existing', '[]'::jsonb, 'newTowers', v_new_towers, 'added', v_added);
end;
$$;

-- Removes the units an import added, and the towers it added that are empty again. Refused when one was changed since.
create or replace function public.undo_unit_import(p_tenant_id uuid, p_actor_user_id uuid, p_project_id uuid, p_import_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_import public.unit_imports;
  v_changed text;
  v_removed integer;
begin
  perform public.lock_project(p_tenant_id, p_project_id, p_actor_user_id);
  select * into v_import from public.unit_imports as i where i.tenant_id = p_tenant_id and i.project_id = p_project_id and i.id = p_import_id for update;
  if not found then raise exception 'Import not found' using errcode = 'PJ404'; end if;
  if v_import.undone_at is not null then raise exception 'Import was already undone' using errcode = 'PJ008'; end if;
  -- Locked first and read again after, so a change that is just being saved is seen.
  perform 1 from public.project_units as u where u.tenant_id = p_tenant_id and u.import_id = p_import_id order by u.id for update;
  select string_agg(c.unit_number, ', ') into v_changed from (
    select u.unit_number from public.project_units as u where u.tenant_id = p_tenant_id and u.import_id = p_import_id and u.updated_at <> u.created_at
    order by u.unit_number limit 5
  ) as c;
  if v_changed is not null then raise exception 'Imported units were changed' using errcode = 'PJ007', detail = v_changed; end if;
  delete from public.project_units where tenant_id = p_tenant_id and import_id = p_import_id;
  get diagnostics v_removed = row_count;
  delete from public.project_towers as t where t.tenant_id = p_tenant_id and t.project_id = p_project_id and t.import_id = p_import_id
    and not exists (select 1 from public.project_units as u where u.tenant_id = p_tenant_id and u.project_id = p_project_id and u.tower_id = t.id);
  if found then update public.projects set updated_at = now() where tenant_id = p_tenant_id and id = p_project_id; end if;
  update public.unit_imports set undone_at = now(), undone_by = p_actor_user_id where id = p_import_id;
  return v_removed;
end;
$$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as signature, p.proname from pg_catalog.pg_proc as p
    where p.pronamespace = 'public'::regnamespace and p.proname in ('is_company_owner', 'assert_company_owner', 'lock_project',
      'project_unit_json', 'get_projects', 'get_project_units', 'save_project', 'set_project_active', 'delete_project', 'save_unit',
      'set_unit_status', 'delete_unit', 'import_units', 'undo_unit_import') loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.signature);
    if f.proname not in ('is_company_owner', 'assert_company_owner', 'lock_project', 'project_unit_json') then
      execute format('grant execute on function %s to service_role', f.signature);
    end if;
  end loop;
end;
$$;

notify pgrst, 'reload schema';
commit;
