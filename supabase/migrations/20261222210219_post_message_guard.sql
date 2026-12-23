-- Post message guard
--
-- comms.post_message runs with owner rights and only checked that the conversation exists, so any signed-in Geiger user
-- holding a conversation id could write into another organization's thread, as any author, and have it broadcast to the visitor.
-- * A signed-in caller now needs access to the conversation's project and comms.conversation.reply on it, may only post as
--   'agent', and is named by their own teammate row: p_author_id and p_author_name are ignored for them.
-- * The service role (widget API, executor) keeps the previous behaviour, author included. Any other caller is treated as signed-in.
-- * comms.messages becomes read-only for signed-in users. No screen writes it directly, and a direct insert would skip every
--   check above. merge_conversations is security definer for that reason (20261021103242_conversation_merge).
--
-- Becomes the owner of: comms.post_message(...) from 20261017181523_widget_security_lockdown (same signature);
--   the authenticated role's write grants on comms.messages.
-- Depends on: comms.can_access_project(), comms.rbac_allows() (20260821182908_adopt_rbac); comms.teammates (20260825120523_inbox_identity).
-- @down restores the previous body and grants and is guarded, because it reopens the hole.

-- @up

create extension if not exists pgcrypto;
create schema if not exists comms;

create or replace function comms.post_message(
  p_conversation uuid,
  p_body         text,
  p_author_role  text,                    -- customer | agent | ai_agent (signed-in callers: agent only)
  p_author_name  text,
  p_message_type text default 'comment',  -- comment | note
  p_author_id    uuid default null,
  p_attachments  jsonb default '[]'::jsonb,
  p_visitor_id   uuid default null,
  p_source       text default 'workspace',
  p_id           uuid default null        -- caller-supplied optimistic UUID
)
returns comms.messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message     comms.messages;
  v_project     uuid;
  v_author_id   uuid := p_author_id;
  v_author_name text := coalesce(p_author_name, '');
begin
  if p_conversation is null or p_body is null then
    raise exception 'conversation_and_body_required';
  end if;
  if p_author_role not in ('customer', 'agent', 'ai_agent') then
    raise exception 'invalid_author_role';
  end if;
  if p_message_type not in ('comment', 'note') then
    raise exception 'invalid_message_type';
  end if;

  select c.project_id into v_project
    from comms.conversations c
   where c.id = p_conversation and c.deleted_at is null;
  if not found then
    raise exception 'conversation_not_found';
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    -- Same error as a missing row, so an outsider can't tell which ids exist.
    if comms.can_access_project(v_project) is not true then
      raise exception 'conversation_not_found';
    end if;
    if comms.rbac_allows('comms.conversation.reply', v_project, 'conversation', p_conversation) is not true then
      raise exception 'not_allowed';
    end if;
    if p_author_role is distinct from 'agent' then
      raise exception 'invalid_author_role';
    end if;

    v_author_id := null;
    v_author_name := null;
    select t.id, nullif(btrim(t.name), '') into v_author_id, v_author_name
      from comms.teammates t
     where t.user_id = auth.uid() and t.project_id = v_project and t.deleted_at is null
     limit 1;
    if v_author_name is null then
      select coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(btrim(u.raw_user_meta_data ->> 'name'), ''))
        into v_author_name
        from auth.users u
       where u.id = auth.uid();
    end if;
    v_author_name := coalesce(v_author_name, 'Support');
  end if;

  insert into comms.messages
    (id, conversation_id, author_role, author_name, author_id, body, message_type, attachments)
  values (
    coalesce(p_id, gen_random_uuid()),
    p_conversation, p_author_role, v_author_name, v_author_id, p_body,
    p_message_type,
    case when jsonb_typeof(p_attachments) = 'array' then p_attachments else '[]'::jsonb end
  )
  returning * into v_message;

  -- Notes are internal: they touch neither the customer-facing conversation surface nor the visitor's topic.
  if p_message_type <> 'note' then
    update comms.conversations c
    set last_message_at = now(),
        preview = left(p_body, 140),
        waiting_on_us = (p_author_role = 'customer'),
        first_response_at = case
          when c.first_response_at is null and p_author_role in ('agent', 'ai_agent')
            then now() else c.first_response_at end
    where c.id = p_conversation;

    begin
      perform realtime.send(
        jsonb_build_object(
          'type', 'message.created',
          'conversationId', p_conversation::text,
          'messageId', v_message.id::text
        ),
        'message.created',
        'conversation:' || p_conversation::text,
        true
      );
    exception when others then
      -- Realtime is a best-effort notification; clients always re-fetch via the API.
      null;
    end;
  end if;

  return v_message;
end;
$$;

revoke execute on function comms.post_message(uuid, text, text, text, text, uuid, jsonb, uuid, text, uuid) from public, anon;
grant execute on function comms.post_message(uuid, text, text, text, text, uuid, jsonb, uuid, text, uuid) to authenticated, service_role;

-- Messages are written by functions only; reads stay with messages_project_scope.
revoke insert, update, delete, truncate on comms.messages from anon, authenticated;

-- @down

do $$
begin
  if coalesce(current_setting('comms.allow_destructive_down', true), '') <> 'on' then
    raise exception 'post_message_guard @down lets any signed-in user post into any conversation; set comms.allow_destructive_down=on on a disposable database';
  end if;
end;
$$;

grant insert, update, delete, truncate on comms.messages to authenticated;

-- The previous body, verbatim from 20261017181523_widget_security_lockdown.
create or replace function comms.post_message(
  p_conversation uuid,
  p_body         text,
  p_author_role  text,                    -- customer | agent | ai_agent
  p_author_name  text,
  p_message_type text default 'comment',  -- comment | note
  p_author_id    uuid default null,
  p_attachments  jsonb default '[]'::jsonb,
  p_visitor_id   uuid default null,
  p_source       text default 'workspace',
  p_id           uuid default null        -- caller-supplied optimistic UUID
)
returns comms.messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message comms.messages;
begin
  if p_conversation is null or p_body is null then
    raise exception 'conversation_and_body_required';
  end if;
  if p_author_role not in ('customer', 'agent', 'ai_agent') then
    raise exception 'invalid_author_role';
  end if;
  if p_message_type not in ('comment', 'note') then
    raise exception 'invalid_message_type';
  end if;

  if not exists (
    select 1 from comms.conversations c
    where c.id = p_conversation and c.deleted_at is null
  ) then
    raise exception 'conversation_not_found';
  end if;

  insert into comms.messages
    (id, conversation_id, author_role, author_name, author_id, body, message_type, attachments)
  values (
    coalesce(p_id, gen_random_uuid()),
    p_conversation, p_author_role, coalesce(p_author_name, ''), p_author_id, p_body,
    p_message_type,
    case when jsonb_typeof(p_attachments) = 'array' then p_attachments else '[]'::jsonb end
  )
  returning * into v_message;

  -- Notes are internal: they touch neither the customer-facing conversation surface nor the visitor's topic.
  if p_message_type <> 'note' then
    update comms.conversations c
    set last_message_at = now(),
        preview = left(p_body, 140),
        waiting_on_us = (p_author_role = 'customer'),
        first_response_at = case
          when c.first_response_at is null and p_author_role in ('agent', 'ai_agent')
            then now() else c.first_response_at end
    where c.id = p_conversation;

    begin
      perform realtime.send(
        jsonb_build_object(
          'type', 'message.created',
          'conversationId', p_conversation::text,
          'messageId', v_message.id::text
        ),
        'message.created',
        'conversation:' || p_conversation::text,
        true
      );
    exception when others then
      -- Realtime is a best-effort notification; clients always re-fetch via the API.
      null;
    end;
  end if;

  return v_message;
end;
$$;

revoke execute on function comms.post_message(uuid, text, text, text, text, uuid, jsonb, uuid, text, uuid) from public, anon;
grant execute on function comms.post_message(uuid, text, text, text, text, uuid, jsonb, uuid, text, uuid) to authenticated, service_role;
