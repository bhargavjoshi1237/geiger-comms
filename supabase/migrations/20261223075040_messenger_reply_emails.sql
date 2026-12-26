-- Messenger reply emails
--
-- A visitor who leaves the site gets the team's replies at the email address on their conversation, one email per batch.
-- * A teammate's reply in a Messenger conversation that has an address is queued next to the email channel's replies, with
--   kind = 'messenger'. Notes, workflow messages and AI answers are not queued. The channel's config.emailReplies = false
--   turns it off; missing means on.
-- * comms.messenger_email_claim() hands out one conversation's queued replies at a time, once three minutes have passed
--   since the last one (ten since the first), so several replies in a row become one email.
-- * Replies the visitor has read in the Messenger, or has answered, are marked 'skipped' and no email is sent for them.
-- * comms.email_outbox_claim() now hands out only the email channel's rows, one message per email as before. Any reply that has
--   waited more than three days is marked failed instead of being sent late.
--
-- Becomes the owner of: comms.email_outbox_enqueue(), comms.email_outbox_claim(integer, uuid), email_outbox_status_check
--   (from 20261021103418_email_outbox). Owns (new): comms.email_outbox.kind, email_outbox_messenger_idx,
--   comms.messenger_email_claim(uuid).
-- Depends on: comms.email_outbox, comms.email_delivery_note() (20261021103418_email_outbox);
--   conversations.visitor_last_read_at (20261017181523_widget_security_lockdown).
-- Deploy: apply before the app version that sends these emails; until then the rows simply wait.

-- @up

create schema if not exists comms;

alter table comms.email_outbox add column if not exists kind text not null default 'channel';

alter table comms.email_outbox drop constraint if exists email_outbox_kind_check;
alter table comms.email_outbox add constraint email_outbox_kind_check check (kind in ('channel', 'messenger'));

alter table comms.email_outbox drop constraint if exists email_outbox_status_check;
alter table comms.email_outbox add constraint email_outbox_status_check
  check (status in ('queued', 'sending', 'sent', 'failed', 'uncertain', 'skipped'));

create index if not exists email_outbox_messenger_idx
  on comms.email_outbox (conversation_id, created_at) where kind = 'messenger' and status = 'queued' and deleted_at is null;

create or replace function comms.email_outbox_enqueue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conversation comms.conversations;
  v_kind text;
  v_to   text;
begin
  if new.author_role <> 'agent' or new.message_type <> 'comment' or new.deleted_at is not null then
    return new;
  end if;

  select c.* into v_conversation
    from comms.conversations c
   where c.id = new.conversation_id and c.deleted_at is null;
  if not found then
    return new;
  end if;

  select case
           when ch.kind = 'email' and ch.status = 'connected' and ch.config ->> 'sendReplies' = 'true' then 'channel'
           when ch.kind = 'messenger' and ch.status <> 'disconnected'
             and ch.config ->> 'emailReplies' is distinct from 'false'
             and not (coalesce(new.metadata, '{}'::jsonb) ? 'automation') then 'messenger'
         end
    into v_kind
    from comms.channels ch
   where ch.id = v_conversation.channel_id and ch.deleted_at is null;
  if v_kind is null then
    return new;
  end if;

  -- The linked contact's address wins over the denormalised conversation column.
  select nullif(btrim(ct.email), '') into v_to
    from comms.contacts ct
   where ct.id = v_conversation.contact_id and ct.deleted_at is null;
  v_to := lower(coalesce(v_to, nullif(btrim(v_conversation.contact_email), '')));
  if v_to is null or position('@' in v_to) = 0 then
    return new;
  end if;

  insert into comms.email_outbox (project_id, channel_id, conversation_id, message_id, to_address, kind)
  values (v_conversation.project_id, v_conversation.channel_id, new.conversation_id, new.id, v_to, v_kind)
  on conflict (message_id) do nothing;

  if found then
    -- 'waiting' tells the inbox this one is only emailed if the visitor doesn't read it first.
    perform comms.email_delivery_note(new.id, case v_kind when 'messenger' then 'waiting' else 'queued' end, null);
  end if;
  return new;
end;
$$;

create or replace function comms.email_outbox_claim(p_limit integer, p_lease uuid)
returns setof comms.email_outbox
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expired record;
begin
  if p_lease is null then
    raise exception 'lease_required';
  end if;

  for v_expired in
    update comms.email_outbox o
       set status = 'uncertain',
           error = 'The send was interrupted, so delivery is unconfirmed. It was not retried.',
           lease_id = null,
           leased_until = null
     where o.status = 'sending' and o.leased_until < now()
    returning o.message_id, o.error
  loop
    perform comms.email_delivery_note(v_expired.message_id, 'uncertain', v_expired.error);
  end loop;

  -- A reply held up for days (email not set up, no scheduler) is no longer worth a surprise email.
  for v_expired in
    update comms.email_outbox o
       set status = 'failed',
           error = 'This reply waited more than three days, so it was not emailed.'
     where o.status = 'queued' and o.deleted_at is null and o.created_at < now() - interval '3 days'
    returning o.message_id, o.error
  loop
    perform comms.email_delivery_note(v_expired.message_id, 'failed', v_expired.error);
  end loop;

  return query
  update comms.email_outbox o
     set status = 'sending',
         lease_id = p_lease,
         leased_until = now() + interval '5 minutes',
         attempts = o.attempts + 1
   where o.id in (
     select q.id
       from comms.email_outbox q
      where q.status = 'queued' and q.kind = 'channel' and q.deleted_at is null
      order by q.created_at
      limit greatest(1, least(coalesce(p_limit, 1), 50))
      for update skip locked
   )
  returning o.*;
end;
$$;

-- Every queued reply of the one conversation that has waited longest, or nothing while the team is still typing.
create or replace function comms.messenger_email_claim(p_lease uuid)
returns setof comms.email_outbox
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conversation uuid;
begin
  if p_lease is null then
    raise exception 'lease_required';
  end if;
  -- One claim at a time, so a batch is never split between two workers.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('comms.messenger_email_claim'));

  with seen as (
    update comms.email_outbox o
       set status = 'skipped'
      from comms.conversations c
     where c.id = o.conversation_id
       and o.kind = 'messenger' and o.status = 'queued' and o.deleted_at is null
       and (
         c.visitor_last_read_at >= o.created_at
         or exists (
           select 1 from comms.messages m
            where m.conversation_id = o.conversation_id
              and m.author_role = 'customer' and m.message_type = 'comment' and m.deleted_at is null
              and m.created_at > o.created_at
         )
       )
    returning o.message_id
  )
  update comms.messages m
     set metadata = m.metadata - 'delivery'
    from seen
   where m.id = seen.message_id;

  select q.conversation_id into v_conversation
    from comms.email_outbox q
   where q.kind = 'messenger' and q.status = 'queued' and q.deleted_at is null
   group by q.conversation_id
  having max(q.created_at) <= now() - interval '3 minutes'
      or min(q.created_at) <= now() - interval '10 minutes'
   order by min(q.created_at)
   limit 1;
  if v_conversation is null then
    return;
  end if;

  return query
  update comms.email_outbox o
     set status = 'sending',
         lease_id = p_lease,
         leased_until = now() + interval '5 minutes',
         attempts = o.attempts + 1
   where o.conversation_id = v_conversation
     and o.kind = 'messenger' and o.status = 'queued' and o.deleted_at is null
  returning o.*;
end;
$$;

revoke all on function comms.email_outbox_enqueue() from public, anon, authenticated;
revoke all on function comms.email_outbox_claim(integer, uuid) from public, anon, authenticated;
revoke all on function comms.messenger_email_claim(uuid) from public, anon, authenticated;
grant execute on function comms.email_outbox_claim(integer, uuid) to service_role;
grant execute on function comms.messenger_email_claim(uuid) to service_role;

-- @down

drop function if exists comms.messenger_email_claim(uuid);

-- The app version this returns to would treat waiting Messenger rows as email-channel replies. Each message keeps its outcome.
update comms.messages m
   set metadata = m.metadata - 'delivery'
  from comms.email_outbox o
 where o.message_id = m.id and o.kind = 'messenger' and o.status in ('queued', 'sending');
delete from comms.email_outbox where kind = 'messenger';

drop index if exists comms.email_outbox_messenger_idx;
alter table comms.email_outbox drop constraint if exists email_outbox_kind_check;
alter table comms.email_outbox drop constraint if exists email_outbox_status_check;
alter table comms.email_outbox add constraint email_outbox_status_check
  check (status in ('queued', 'sending', 'sent', 'failed', 'uncertain'));

-- The previous bodies, verbatim from 20261021103418_email_outbox.
create or replace function comms.email_outbox_enqueue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conversation comms.conversations;
  v_to text;
begin
  if new.author_role <> 'agent' or new.message_type <> 'comment' or new.deleted_at is not null then
    return new;
  end if;

  select c.* into v_conversation
    from comms.conversations c
    join comms.channels ch on ch.id = c.channel_id
   where c.id = new.conversation_id
     and c.deleted_at is null
     and ch.kind = 'email'
     and ch.deleted_at is null
     and ch.status = 'connected'
     and ch.config ->> 'sendReplies' = 'true';
  if not found then
    return new;
  end if;

  -- The linked contact's address wins over the denormalised conversation column.
  select nullif(btrim(ct.email), '') into v_to
    from comms.contacts ct
   where ct.id = v_conversation.contact_id and ct.deleted_at is null;
  v_to := lower(coalesce(v_to, nullif(btrim(v_conversation.contact_email), '')));
  if v_to is null or position('@' in v_to) = 0 then
    return new;
  end if;

  insert into comms.email_outbox (project_id, channel_id, conversation_id, message_id, to_address)
  values (v_conversation.project_id, v_conversation.channel_id, new.conversation_id, new.id, v_to)
  on conflict (message_id) do nothing;

  if found then
    perform comms.email_delivery_note(new.id, 'queued', null);
  end if;
  return new;
end;
$$;

create or replace function comms.email_outbox_claim(p_limit integer, p_lease uuid)
returns setof comms.email_outbox
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expired record;
begin
  if p_lease is null then
    raise exception 'lease_required';
  end if;

  for v_expired in
    update comms.email_outbox o
       set status = 'uncertain',
           error = 'The send was interrupted, so delivery is unconfirmed. It was not retried.',
           lease_id = null,
           leased_until = null
     where o.status = 'sending' and o.leased_until < now()
    returning o.message_id, o.error
  loop
    perform comms.email_delivery_note(v_expired.message_id, 'uncertain', v_expired.error);
  end loop;

  return query
  update comms.email_outbox o
     set status = 'sending',
         lease_id = p_lease,
         leased_until = now() + interval '5 minutes',
         attempts = o.attempts + 1
   where o.id in (
     select q.id
       from comms.email_outbox q
      where q.status = 'queued' and q.deleted_at is null
      order by q.created_at
      limit greatest(1, least(coalesce(p_limit, 1), 50))
      for update skip locked
   )
  returning o.*;
end;
$$;

alter table comms.email_outbox drop column if exists kind;
