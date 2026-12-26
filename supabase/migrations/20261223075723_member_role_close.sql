-- Member role can close conversations
--
-- Member is the day-to-day agent role: it answers and assigns conversations, but could not close, snooze or reopen one, so
-- every new support agent needed an owner to change their role first. Member now holds comms.conversation.close by default.
-- * New projects, and roles that get their Comms defaults from now on, take it from comms.rbac_system_roles().
-- * An existing Member role gets it once if it can already answer conversations; metadata.comms_close_added records that, so
--   an admin who removes it later is not overruled. Members who can't answer, and custom roles, are left alone.
--
-- Becomes the owner of: comms.rbac_system_roles() (from 20261222210221_role_permission_seeding), still a mirror of
--   geiger-rbac.config.js that lib/rbac/system_roles.test.js checks.
-- Depends on: public.roles.

-- @up

create schema if not exists comms;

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
      'comms.knowledge_base.view', 'comms.conversation.reply', 'comms.conversation.assign',
      'comms.conversation.close'
    ]),
    ('viewer', 'Viewer', 'Read-only access to the overview and reports.', 'slate', 4, array[
      'comms.overview.view', 'comms.reports.view'
    ]);
$$;
revoke all on function comms.rbac_system_roles() from public, anon, authenticated;
grant execute on function comms.rbac_system_roles() to service_role;

update public.roles r
   set permissions = r.permissions || array['comms.conversation.close'],
       metadata = coalesce(r.metadata, '{}'::jsonb) || '{"comms_close_added": true}'::jsonb
 where r.key = 'member'
   and r.is_system
   and r.deleted_at is null
   and 'comms.conversation.reply' = any (r.permissions)
   and not ('comms.conversation.close' = any (r.permissions))
   and not (coalesce(r.metadata, '{}'::jsonb) ? 'comms_close_added');

-- @down

-- Takes back only what this file added.
update public.roles r
   set permissions = array_remove(r.permissions, 'comms.conversation.close'),
       metadata = r.metadata - 'comms_close_added'
 where r.metadata ? 'comms_close_added';

-- The previous body, verbatim from 20261222210221_role_permission_seeding.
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
