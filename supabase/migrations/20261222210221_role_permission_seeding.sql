-- Role permission seeding
--
-- public.roles is shared by every Geiger app and each app only seeds the roles whose keys are missing, so whichever app
-- opens a project first decides what Admin, Manager, Member and Viewer may do. Opened by another app first, a project's
-- roles hold no comms.* key, and every teammate who isn't the owner sees an empty app and can't reply, assign or close.
-- * comms.rbac_seed_roles(project) creates the missing system roles and adds the Comms defaults to the ones that hold no
--   Comms permission. The app calls it before a role is first needed. A plain member may trigger it, because browser
--   code can't write public.roles for them and the contents are fixed here, not supplied by the caller.
-- * A role gets the defaults once: metadata.comms_seeded records it ('added', or 'kept' for a role that already had
--   Comms permissions), so Comms permissions an admin removes later stay removed.
-- * The last statement does the same for every existing project. Other products' permissions are never changed.
--
-- Owns (new): comms.rbac_system_roles(), comms.rbac_add_role_permissions(uuid), comms.rbac_seed_roles(uuid).
-- comms.rbac_system_roles() mirrors systemRoles in geiger-rbac.config.js; lib/rbac/system_roles.test.js fails when they differ.
-- Depends on: public.roles, comms.can_access_project() (20260821182908_adopt_rbac).

-- @up

create schema if not exists comms;

-- The Comms role catalog, generated from geiger-rbac.config.js.
create or replace function comms.rbac_system_roles()
returns table (key text, name text, description text, color text, sort integer, permissions text[])
language sql
immutable
set search_path = ''
as $$
  values
    ('owner', 'Owner', 'Full access to everything, including billing.', 'violet', 0, array[
      '*'
    ]),
    ('admin', 'Admin', 'Manage the workspace, team and roles — no billing control.', 'blue', 1, array[
      'comms.overview.view', 'comms.inbox.view', 'comms.channels.view', 'comms.phone.view',
      'comms.customers.view', 'comms.automation.view', 'comms.ai_agent.view', 'comms.ai_performance.view',
      'comms.knowledge_base.view', 'comms.proactive.view', 'comms.reports.view', 'comms.integrations.view',
      'comms.settings.view', 'comms.conversation.reply', 'comms.conversation.assign',
      'comms.conversation.close', 'comms.contact.edit', 'comms.article.publish', 'comms.team.invite',
      'comms.team.assign', 'comms.role.manage', 'comms.settings.manage'
    ]),
    ('manager', 'Manager', 'Work the inbox and invite teammates; can''t edit roles or billing.', 'emerald', 2, array[
      'comms.overview.view', 'comms.inbox.view', 'comms.channels.view', 'comms.phone.view',
      'comms.customers.view', 'comms.automation.view', 'comms.ai_agent.view', 'comms.ai_performance.view',
      'comms.knowledge_base.view', 'comms.proactive.view', 'comms.reports.view', 'comms.integrations.view',
      'comms.settings.view', 'comms.conversation.reply', 'comms.conversation.assign',
      'comms.conversation.close', 'comms.contact.edit', 'comms.article.publish', 'comms.team.invite',
      'comms.team.assign'
    ]),
    ('member', 'Member', 'Day-to-day agent access to conversations and contacts.', 'amber', 3, array[
      'comms.overview.view', 'comms.inbox.view', 'comms.channels.view', 'comms.customers.view',
      'comms.knowledge_base.view', 'comms.conversation.reply', 'comms.conversation.assign'
    ]),
    ('viewer', 'Viewer', 'Read-only access to the overview and reports.', 'slate', 4, array[
      'comms.overview.view', 'comms.reports.view'
    ]);
$$;
revoke all on function comms.rbac_system_roles() from public, anon, authenticated;
grant execute on function comms.rbac_system_roles() to service_role;

-- Adds the Comms defaults to a project's system roles that never had them; returns how many roles it marked.
create or replace function comms.rbac_add_role_permissions(p_project_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.roles r
     set permissions = case when x.has_comms then r.permissions else r.permissions || d.permissions end,
         metadata = coalesce(r.metadata, '{}'::jsonb)
           || jsonb_build_object('comms_seeded', case when x.has_comms then 'kept' else 'added' end)
    from comms.rbac_system_roles() d,
         lateral (
           select exists (
             select 1 from public.roles o, unnest(o.permissions) p
              where o.project_id = p_project_id and o.key = d.key and o.deleted_at is null
                and (p = '*' or p like 'comms.%')
           ) as has_comms
         ) x
   where r.project_id = p_project_id
     and r.key = d.key
     and r.key <> 'owner'
     and r.is_system
     and r.deleted_at is null
     and not (coalesce(r.metadata, '{}'::jsonb) ? 'comms_seeded');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function comms.rbac_add_role_permissions(uuid) from public, anon, authenticated;
grant execute on function comms.rbac_add_role_permissions(uuid) to service_role;

-- Safe for any project member to call: nothing about the result is caller-controlled.
create or replace function comms.rbac_seed_roles(p_project_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_project_id is null or auth.uid() is null or comms.can_access_project(p_project_id) is not true then
    return false;
  end if;

  insert into public.roles (project_id, key, name, description, color, permissions, is_system, sort, created_by, metadata)
  select p_project_id, d.key, d.name, d.description, d.color, d.permissions, true, d.sort, auth.uid(),
         jsonb_build_object('key', d.key)
           || case when d.key = 'owner' then '{}'::jsonb else jsonb_build_object('comms_seeded', 'added') end
    from comms.rbac_system_roles() d
  on conflict (project_id, key) where key is not null and deleted_at is null do nothing;

  perform comms.rbac_add_role_permissions(p_project_id);
  return true;
end;
$$;
revoke all on function comms.rbac_seed_roles(uuid) from public, anon;
grant execute on function comms.rbac_seed_roles(uuid) to authenticated, service_role;

-- Existing projects.
select comms.rbac_add_role_permissions(p.project_id)
  from (select distinct r.project_id from public.roles r where r.project_id is not null and r.deleted_at is null) p;

-- @down

drop function if exists comms.rbac_seed_roles(uuid);
drop function if exists comms.rbac_add_role_permissions(uuid);
drop function if exists comms.rbac_system_roles();

-- Takes back only what this file added; every other product's keys stay.
update public.roles r
   set permissions = case when r.metadata ->> 'comms_seeded' = 'added'
         then array(select p from unnest(r.permissions) with ordinality u(p, n) where p not like 'comms.%' order by n)
         else r.permissions end,
       metadata = r.metadata - 'comms_seeded'
 where r.metadata ? 'comms_seeded';
