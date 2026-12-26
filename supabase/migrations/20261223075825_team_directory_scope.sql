-- Team directory scope
--
-- A project's roster shows names and emails only for people in the project's organization. comms.sync_project_team() copies
-- them from auth.users for the organization's members, and also did so for whoever projects.created_by names. In an
-- organization's project that person now has to be the organization's owner (members are listed already); a project with
-- no organization still lists its creator. Rows already on a roster are untouched.
--
-- Becomes the owner of: comms.sync_project_team(uuid, uuid) (from 20261024205921_rbac_created_by_hardening, same signature).
-- Depends on: public.organizations, projects, organization_users (geiger-dash); comms.project_members, comms.role_grants.

-- @up

create schema if not exists comms;

create or replace function comms.sync_project_team(
  p_project_id uuid,
  p_default_role uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public, comms, auth
as $$
declare
  v_org uuid;
  v_creator uuid;
  v_count integer := 0;
  v_inserted integer := 0;
  v_member_role uuid;
  v_default uuid;
  v_role uuid;
  v_invite record;
begin
  if p_project_id is null then
    return 0;
  end if;

  -- The same check every project-scoped table's RLS makes: nobody syncs a project they cannot reach.
  if not comms.can_access_project(p_project_id) then
    return 0;
  end if;

  select organization_id, created_by
    into v_org, v_creator
    from public.projects
   where id = p_project_id;

  select r.id into v_member_role
    from public.roles r
   where r.project_id = p_project_id and r.key = 'member' and r.deleted_at is null
   limit 1;

  -- The caller's fallback fills only the roster's display role, and only as a live, non-owner-grade role of this project.
  select r.id into v_default
    from public.roles r
   where r.id = p_default_role
     and r.project_id = p_project_id
     and r.deleted_at is null
     and r.key is distinct from 'owner'
     and not ('*' = any (r.permissions));
  v_default := coalesce(v_default, v_member_role);

  if v_org is not null then
    for v_invite in
      -- organization_users has no unique (organization, "user"), so one invitation can join twice.
      select distinct on (m.id)
        m.id as member_id,
        u.id as user_id,
        u.raw_user_meta_data as meta,
        r.id as invite_role
      from comms.project_members m
      join auth.users u on lower(u.email) = lower(m.email)
      join public.organization_users ou on ou."user" = u.id and ou."organization" = v_org
      left join public.roles r
        on r.id = m.role_id
       and r.project_id = p_project_id
       and r.deleted_at is null
       and r.key is distinct from 'owner'
       and not ('*' = any (r.permissions))
      where m.project_id = p_project_id
        and m.user_id is null
        and m.status = 'invited'
        and m.email <> ''
        and m.deleted_at is null
        and not exists (
          select 1 from comms.project_members x
          where x.project_id = p_project_id
            and x.user_id = u.id
            and x.deleted_at is null
        )
        and not exists (
          select 1 from comms.role_grants g
          where g.project_id = p_project_id
            and g.user_id = u.id
        )
      order by m.id
    loop
      -- The grant is the suite-role map's alone; the invitation's role and the fallback only label the roster row.
      v_role := comms.rbac_role_for_member(p_project_id, v_invite.user_id);

      update comms.project_members
         set user_id = v_invite.user_id,
             role_id = coalesce(v_role, v_invite.invite_role, v_default),
             status = 'active',
             name = case
               when name = '' then coalesce(
                 nullif(v_invite.meta ->> 'full_name', ''),
                 nullif(v_invite.meta ->> 'name', ''),
                 split_part(email, '@', 1)
               )
               else name
             end,
             avatar_url = coalesce(avatar_url, nullif(v_invite.meta ->> 'avatar_url', '')),
             joined_at = coalesce(joined_at, now())
       where id = v_invite.member_id;

      if v_role is not null then
        insert into comms.role_grants (project_id, user_id, role_id, status)
        values (p_project_id, v_invite.user_id, v_role, 'active')
        on conflict do nothing;
      end if;

      v_count := v_count + 1;
    end loop;

    -- Same duplicate org rows: without distinct, the second copy hits comms_project_members_user_uniq.
    insert into comms.project_members (
      project_id, user_id, role_id, status, email, name, avatar_url, joined_at
    )
    select distinct on (u.id)
      p_project_id,
      u.id,
      coalesce(comms.rbac_role_for_member(p_project_id, u.id), v_default),
      'active',
      coalesce(u.email, ''),
      coalesce(
        nullif(u.raw_user_meta_data ->> 'full_name', ''),
        nullif(u.raw_user_meta_data ->> 'name', ''),
        split_part(coalesce(u.email, ''), '@', 1)
      ),
      nullif(u.raw_user_meta_data ->> 'avatar_url', ''),
      now()
    from public.organization_users ou
    join auth.users u on u.id = ou."user"
    where ou."organization" = v_org
      and not exists (
        select 1 from comms.project_members m
        where m.project_id = p_project_id
          and m.user_id = u.id
          and m.deleted_at is null
      )
      and not exists (
        select 1 from comms.project_members m
        where m.project_id = p_project_id
          and m.email <> ''
          and lower(m.email) = lower(coalesce(u.email, ''))
          and m.deleted_at is null
      );

    get diagnostics v_inserted = row_count;
    v_count := v_count + v_inserted;
  end if;

  if v_creator is not null then
    insert into comms.project_members (
      project_id, user_id, role_id, status, email, name, avatar_url, joined_at
    )
    select
      p_project_id, u.id,
      coalesce(comms.rbac_role_for_member(p_project_id, u.id), v_default),
      'active',
      coalesce(u.email, ''),
      coalesce(
        nullif(u.raw_user_meta_data ->> 'full_name', ''),
        nullif(u.raw_user_meta_data ->> 'name', ''),
        split_part(coalesce(u.email, ''), '@', 1)
      ),
      nullif(u.raw_user_meta_data ->> 'avatar_url', ''),
      now()
    from auth.users u
    where u.id = v_creator
      -- created_by alone says nothing about membership, so inside an organization it counts only for that organization's owner.
      and (v_org is null or exists (select 1 from public.organizations o where o.id = v_org and o.owner = u.id))
      and not exists (
        select 1 from comms.project_members m
        where m.project_id = p_project_id
          and m.user_id = v_creator
          and m.deleted_at is null
      )
      and not exists (
        select 1 from comms.project_members m
        where m.project_id = p_project_id
          and m.email <> ''
          and lower(m.email) = lower(coalesce(u.email, ''))
          and m.deleted_at is null
      );
  end if;

  -- Any project member can write a roster row's user_id, so a user the suite-role map does not resolve gets no grant.
  insert into comms.role_grants (project_id, user_id, role_id, status)
  select
    p_project_id,
    m.user_id,
    comms.rbac_role_for_member(p_project_id, m.user_id),
    'active'
  from comms.project_members m
  where m.project_id = p_project_id
    and m.user_id is not null
    and m.deleted_at is null
    and not exists (
      select 1 from comms.role_grants g
      where g.project_id = p_project_id
        and g.user_id = m.user_id
    )
    and comms.rbac_role_for_member(p_project_id, m.user_id) is not null;

  return v_count;
exception
  when others then
    -- A shared-schema shape change must not take the screen down with it.
    return 0;
end;
$$;

revoke execute on function comms.sync_project_team(uuid, uuid) from public, anon;
grant execute on function comms.sync_project_team(uuid, uuid) to authenticated, service_role;

-- @down

-- The previous body, verbatim from 20261024205921_rbac_created_by_hardening.
create or replace function comms.sync_project_team(
  p_project_id uuid,
  p_default_role uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public, comms, auth
as $$
declare
  v_org uuid;
  v_creator uuid;
  v_count integer := 0;
  v_inserted integer := 0;
  v_member_role uuid;
  v_default uuid;
  v_role uuid;
  v_invite record;
begin
  if p_project_id is null then
    return 0;
  end if;

  -- The same check every project-scoped table's RLS makes: nobody syncs a project they cannot reach.
  if not comms.can_access_project(p_project_id) then
    return 0;
  end if;

  select organization_id, created_by
    into v_org, v_creator
    from public.projects
   where id = p_project_id;

  select r.id into v_member_role
    from public.roles r
   where r.project_id = p_project_id and r.key = 'member' and r.deleted_at is null
   limit 1;

  -- The caller's fallback fills only the roster's display role, and only as a live, non-owner-grade role of this project.
  select r.id into v_default
    from public.roles r
   where r.id = p_default_role
     and r.project_id = p_project_id
     and r.deleted_at is null
     and r.key is distinct from 'owner'
     and not ('*' = any (r.permissions));
  v_default := coalesce(v_default, v_member_role);

  if v_org is not null then
    for v_invite in
      -- organization_users has no unique (organization, "user"), so one invitation can join twice.
      select distinct on (m.id)
        m.id as member_id,
        u.id as user_id,
        u.raw_user_meta_data as meta,
        r.id as invite_role
      from comms.project_members m
      join auth.users u on lower(u.email) = lower(m.email)
      join public.organization_users ou on ou."user" = u.id and ou."organization" = v_org
      left join public.roles r
        on r.id = m.role_id
       and r.project_id = p_project_id
       and r.deleted_at is null
       and r.key is distinct from 'owner'
       and not ('*' = any (r.permissions))
      where m.project_id = p_project_id
        and m.user_id is null
        and m.status = 'invited'
        and m.email <> ''
        and m.deleted_at is null
        and not exists (
          select 1 from comms.project_members x
          where x.project_id = p_project_id
            and x.user_id = u.id
            and x.deleted_at is null
        )
        and not exists (
          select 1 from comms.role_grants g
          where g.project_id = p_project_id
            and g.user_id = u.id
        )
      order by m.id
    loop
      -- The grant is the suite-role map's alone; the invitation's role and the fallback only label the roster row.
      v_role := comms.rbac_role_for_member(p_project_id, v_invite.user_id);

      update comms.project_members
         set user_id = v_invite.user_id,
             role_id = coalesce(v_role, v_invite.invite_role, v_default),
             status = 'active',
             name = case
               when name = '' then coalesce(
                 nullif(v_invite.meta ->> 'full_name', ''),
                 nullif(v_invite.meta ->> 'name', ''),
                 split_part(email, '@', 1)
               )
               else name
             end,
             avatar_url = coalesce(avatar_url, nullif(v_invite.meta ->> 'avatar_url', '')),
             joined_at = coalesce(joined_at, now())
       where id = v_invite.member_id;

      if v_role is not null then
        insert into comms.role_grants (project_id, user_id, role_id, status)
        values (p_project_id, v_invite.user_id, v_role, 'active')
        on conflict do nothing;
      end if;

      v_count := v_count + 1;
    end loop;

    -- Same duplicate org rows: without distinct, the second copy hits comms_project_members_user_uniq.
    insert into comms.project_members (
      project_id, user_id, role_id, status, email, name, avatar_url, joined_at
    )
    select distinct on (u.id)
      p_project_id,
      u.id,
      coalesce(comms.rbac_role_for_member(p_project_id, u.id), v_default),
      'active',
      coalesce(u.email, ''),
      coalesce(
        nullif(u.raw_user_meta_data ->> 'full_name', ''),
        nullif(u.raw_user_meta_data ->> 'name', ''),
        split_part(coalesce(u.email, ''), '@', 1)
      ),
      nullif(u.raw_user_meta_data ->> 'avatar_url', ''),
      now()
    from public.organization_users ou
    join auth.users u on u.id = ou."user"
    where ou."organization" = v_org
      and not exists (
        select 1 from comms.project_members m
        where m.project_id = p_project_id
          and m.user_id = u.id
          and m.deleted_at is null
      )
      and not exists (
        select 1 from comms.project_members m
        where m.project_id = p_project_id
          and m.email <> ''
          and lower(m.email) = lower(coalesce(u.email, ''))
          and m.deleted_at is null
      );

    get diagnostics v_inserted = row_count;
    v_count := v_count + v_inserted;
  end if;

  if v_creator is not null then
    insert into comms.project_members (
      project_id, user_id, role_id, status, email, name, avatar_url, joined_at
    )
    select
      p_project_id, u.id,
      coalesce(comms.rbac_role_for_member(p_project_id, u.id), v_default),
      'active',
      coalesce(u.email, ''),
      coalesce(
        nullif(u.raw_user_meta_data ->> 'full_name', ''),
        nullif(u.raw_user_meta_data ->> 'name', ''),
        split_part(coalesce(u.email, ''), '@', 1)
      ),
      nullif(u.raw_user_meta_data ->> 'avatar_url', ''),
      now()
    from auth.users u
    where u.id = v_creator
      and not exists (
        select 1 from comms.project_members m
        where m.project_id = p_project_id
          and m.user_id = v_creator
          and m.deleted_at is null
      )
      and not exists (
        select 1 from comms.project_members m
        where m.project_id = p_project_id
          and m.email <> ''
          and lower(m.email) = lower(coalesce(u.email, ''))
          and m.deleted_at is null
      );
  end if;

  -- Any project member can write a roster row's user_id, so a user the suite-role map does not resolve gets no grant.
  insert into comms.role_grants (project_id, user_id, role_id, status)
  select
    p_project_id,
    m.user_id,
    comms.rbac_role_for_member(p_project_id, m.user_id),
    'active'
  from comms.project_members m
  where m.project_id = p_project_id
    and m.user_id is not null
    and m.deleted_at is null
    and not exists (
      select 1 from comms.role_grants g
      where g.project_id = p_project_id
        and g.user_id = m.user_id
    )
    and comms.rbac_role_for_member(p_project_id, m.user_id) is not null;

  return v_count;
exception
  when others then
    -- A shared-schema shape change must not take the screen down with it.
    return 0;
end;
$$;

revoke execute on function comms.sync_project_team(uuid, uuid) from public, anon;
grant execute on function comms.sync_project_team(uuid, uuid) to authenticated, service_role;
