-- Widget start conversation
--
-- The Messenger created a conversation and then sent its first message in a second call, so a failure in between left an
-- empty thread in the inbox and a retry made a duplicate. And nobody ever asked an anonymous visitor for an email, so the
-- team could not reach them once they left the site.
-- * comms.widget_start_conversation() writes the conversation and its first message in one transaction. The Messenger
--   supplies both ids, so repeating a call whose answer was lost returns the same conversation instead of a second one.
-- * An email an anonymous visitor (or the host page) gives is unverified. It never becomes the session's identity: the visitor
--   row stays unclaimed, so history is still reachable only through that browser. It links the conversation to a contact the
--   team can write to, and never to a contact with an external_id, because a signed-in customer reads every conversation
--   linked to theirs. conversations.metadata.unverified_email marks it for the inbox, until a signed-in customer owns it.
-- * comms.widget_presence() tells the Messenger whether the team is inside its Business Hours and when it is back, so the
--   "we're away" screen can appear. A project with no hours of its own has no known presence, and nothing changes there.
--
-- Owns (new): comms.widget_lead_contact(uuid, text), comms.widget_start_conversation(...), comms.widget_presence(uuid, timestamptz),
--   comms.conversations_verified_contact() + its trigger, contacts_project_email_idx.
-- Depends on: comms.post_message() (20261222210219_post_message_guard), comms.hours_open() (20261021105041_automation_engine);
--   comms.widget_apps, visitors, contacts, conversations, business_hours.

-- @up

create schema if not exists comms;

create index if not exists contacts_project_email_idx
  on comms.contacts (project_id, lower(email)) where deleted_at is null and email is not null;

-- The project's contact for an unverified email, created when missing; null without a project or a usable address.
create or replace function comms.widget_lead_contact(p_project uuid, p_email text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_email   text := lower(btrim(coalesce(p_email, '')));
  v_contact uuid;
begin
  if p_project is null or length(v_email) > 254 or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    return null;
  end if;

  -- Two conversations started at once with one address must not create two contacts.
  perform pg_advisory_xact_lock(hashtextextended('comms.widget_lead:' || p_project::text || ':' || v_email, 0));

  select c.id into v_contact
    from comms.contacts c
   where c.project_id = p_project
     and lower(c.email) = v_email
     and c.external_id is null
     and c.deleted_at is null
   order by c.created_at
   limit 1;

  if v_contact is null then
    insert into comms.contacts (project_id, name, email, metadata)
    values (p_project, v_email, v_email, jsonb_build_object('source', 'messenger'))
    returning id into v_contact;
  end if;
  return v_contact;
end;
$$;

create or replace function comms.widget_start_conversation(
  p_app         uuid,
  p_visitor     uuid,
  p_contact     uuid,
  p_id          uuid,
  p_message_id  uuid,
  p_subject     text,
  p_body        text,
  p_attachments jsonb default '[]'::jsonb,
  p_metadata    jsonb default '{}'::jsonb,
  p_email       text default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_app          comms.widget_apps;
  v_conversation comms.conversations;
  v_message      comms.messages;
  v_email        text;
  v_contact      uuid := p_contact;
  v_metadata     jsonb := coalesce(p_metadata, '{}'::jsonb);
begin
  if p_id is null or p_message_id is null or (p_visitor is null and p_contact is null) then
    raise exception 'ids_and_owner_required';
  end if;
  if btrim(coalesce(p_body, '')) = '' and coalesce(jsonb_array_length(p_attachments), 0) = 0 then
    raise exception 'message_required';
  end if;

  select * into v_app from comms.widget_apps a where a.id = p_app and a.deleted_at is null;
  if not found then
    raise exception 'app_not_found';
  end if;

  if p_contact is null then
    v_email := lower(btrim(coalesce(p_email, '')));
    v_contact := comms.widget_lead_contact(v_app.project_id, v_email);
    if v_contact is not null then
      v_metadata := v_metadata || jsonb_build_object('unverified_email', v_email);
    end if;
    -- Remembered to prefill this browser's next form; an email the visitor cleared is forgotten.
    update comms.visitors v
       set metadata = case when v_contact is null then v.metadata - 'email'
                           else v.metadata || jsonb_build_object('email', v_email) end
     where v.id = p_visitor
       and v.app_id = p_app
       and v.metadata ->> 'email' is distinct from case when v_contact is not null then v_email end;
  end if;

  insert into comms.conversations (id, subject, source, project_id, channel_id, visitor_id, contact_id, contact_email, metadata)
  values (p_id, left(coalesce(p_subject, ''), 200), 'widget', v_app.project_id, v_app.channel_id, p_visitor, v_contact,
          case when p_contact is null and v_contact is not null then v_email end, v_metadata)
  on conflict (id) do nothing
  returning * into v_conversation;

  if v_conversation.id is null then
    -- A repeat of a call that already committed: only its own caller may have it back.
    select c.* into v_conversation
      from comms.conversations c
      join comms.messages m on m.id = p_message_id and m.conversation_id = c.id
     where c.id = p_id
       and c.deleted_at is null
       and case when p_contact is not null then c.contact_id = p_contact else c.visitor_id = p_visitor end;
    if v_conversation.id is null then
      raise exception 'conversation_conflict';
    end if;
    select m.* into v_message from comms.messages m where m.id = p_message_id;
  else
    v_message := comms.post_message(
      p_conversation => p_id,
      p_body         => coalesce(p_body, ''),
      p_author_role  => 'customer',
      p_author_name  => '',
      p_attachments  => coalesce(p_attachments, '[]'::jsonb),
      p_source       => 'widget',
      p_id           => p_message_id
    );
    select c.* into v_conversation from comms.conversations c where c.id = p_id;
  end if;

  return jsonb_build_object(
    'conversation', jsonb_build_object(
      'id', v_conversation.id,
      'subject', v_conversation.subject,
      'status', v_conversation.status,
      'preview', v_conversation.preview,
      'last_author_role', 'customer',
      'created_at', v_conversation.created_at,
      'last_message_at', v_conversation.last_message_at
    ),
    'message', to_jsonb(v_message)
  );
end;
$$;

-- Signing in moves the browser's threads to the real customer (comms.merge_visitor): the typed email no longer describes them.
create or replace function comms.conversations_verified_contact()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from comms.contacts c where c.id = new.contact_id and c.external_id is not null) then
    new.metadata := new.metadata - 'unverified_email';
    new.contact_email := null;
  end if;
  return new;
end;
$$;

drop trigger if exists conversations_verified_contact on comms.conversations;
create trigger conversations_verified_contact
before update of contact_id on comms.conversations
for each row
when (new.contact_id is distinct from old.contact_id and old.metadata ? 'unverified_email')
execute function comms.conversations_verified_contact();

-- { online, back_at }: online is null when the project has no default Business Hours, back_at is the next opening within two weeks.
create or replace function comms.widget_presence(p_project uuid, p_at timestamptz default now())
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_at timestamptz;
begin
  if p_project is null or not exists (
    select 1 from comms.business_hours b
     where b.project_id = p_project and b.team_id is null and b.enabled and b.deleted_at is null
  ) then
    return jsonb_build_object('online', null, 'back_at', null);
  end if;
  if comms.hours_open(p_project, null, p_at) then
    return jsonb_build_object('online', true, 'back_at', null);
  end if;

  -- Every opening time in order; hours_open() stays the one judge of closed days and holidays.
  for v_at in
    select o.at
      from comms.business_hours b
      cross join lateral (
        select coalesce((select n.name from pg_catalog.pg_timezone_names n where n.name = btrim(b.timezone)), 'UTC') as tz
      ) z
      cross join generate_series(0, 14) as n(days)
      cross join lateral (select (pg_catalog.timezone(z.tz, p_at))::date + n.days as day) d
      cross join lateral (
        select case when jsonb_typeof(b.schedule) = 'object' then b.schedule -> lower(to_char(d.day, 'dy')) ->> 'open' end as open_at
      ) e
      cross join lateral (
        select case when btrim(e.open_at) ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$'
                    then pg_catalog.timezone(z.tz, d.day + btrim(e.open_at)::time) end as at
      ) o
     where b.project_id = p_project and b.team_id is null and b.enabled and b.deleted_at is null
       and o.at > p_at
     order by o.at
  loop
    if comms.hours_open(p_project, null, v_at) then
      return jsonb_build_object('online', false, 'back_at', v_at);
    end if;
  end loop;
  return jsonb_build_object('online', false, 'back_at', null);
end;
$$;

-- The widget API (service role) is the only caller; it derives the owner from the session, never from the request.
revoke all on function comms.widget_lead_contact(uuid, text) from public, anon, authenticated;
revoke all on function comms.widget_start_conversation(uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function comms.widget_presence(uuid, timestamptz) from public, anon, authenticated;
revoke all on function comms.conversations_verified_contact() from public, anon, authenticated;
grant execute on function comms.widget_presence(uuid, timestamptz) to service_role;
grant execute on function comms.widget_lead_contact(uuid, text) to service_role;
grant execute on function comms.widget_start_conversation(uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, text) to service_role;

-- @down

drop trigger if exists conversations_verified_contact on comms.conversations;
drop function if exists comms.conversations_verified_contact();
drop function if exists comms.widget_presence(uuid, timestamptz);
drop function if exists comms.widget_start_conversation(uuid, uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, text);
drop function if exists comms.widget_lead_contact(uuid, text);
drop index if exists comms.contacts_project_email_idx;
