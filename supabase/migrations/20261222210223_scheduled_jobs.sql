-- Scheduled jobs
--
-- Nothing called /api/automation/tick or /api/email/outbox/drain, so snoozes never woke, workflow waits and SLA checks never
-- ran and queued email replies never left. pg_cron now calls both every minute through pg_net.
-- * The address and the secret are read from Supabase Vault at call time, so neither is in the repo. Until both exist every
--   run is a no-op. One-time setup, with the same value as CRON_SECRET in the app's environment:
--     select vault.create_secret('<CRON_SECRET>', 'comms_cron_secret');
--     select vault.create_secret('https://<app host>/comms', 'comms_app_url');
-- * Use the app's own host, not geiger.studio: geiger-dash's login gate would redirect the call.
--
-- Owns (new): comms.call_scheduled_route(text); cron jobs comms-automation-tick, comms-email-drain, comms-cron-log-trim.
-- Depends on: pg_cron, pg_net and supabase_vault (all installed live); comms.email_outbox (20261021103418_email_outbox).
-- On a database without pg_cron the jobs are skipped with a notice.

-- @up

create schema if not exists comms;

-- POSTs one app route with the scheduler's bearer secret; null when the vault entries aren't set yet.
create or replace function comms.call_scheduled_route(p_path text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  select max(s.decrypted_secret) filter (where s.name = 'comms_app_url'),
         max(s.decrypted_secret) filter (where s.name = 'comms_cron_secret')
    into v_url, v_secret
    from vault.decrypted_secrets s
   where s.name in ('comms_app_url', 'comms_cron_secret');

  if coalesce(btrim(v_url), '') = '' or coalesce(btrim(v_secret), '') = '' then
    return null;
  end if;

  return net.http_post(
    url := rtrim(btrim(v_url), '/') || p_path,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || btrim(v_secret)),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
end;
$$;
revoke all on function comms.call_scheduled_route(text) from public, anon, authenticated, service_role;

do $$
begin
  if to_regprocedure('cron.schedule(text, text, text)') is null then
    raise notice 'pg_cron is not installed: comms scheduled jobs were not created';
    return;
  end if;

  perform cron.schedule('comms-automation-tick', '* * * * *',
    $job$select comms.call_scheduled_route('/api/automation/tick')$job$);
  -- Only calls the app when something is waiting, or when an interrupted send has to be marked.
  perform cron.schedule('comms-email-drain', '* * * * *',
    $job$select comms.call_scheduled_route('/api/email/outbox/drain') where exists (select 1 from comms.email_outbox where status in ('queued', 'sending') and deleted_at is null)$job$);
  perform cron.schedule('comms-cron-log-trim', '17 3 * * *',
    $job$delete from cron.job_run_details d using cron.job j where j.jobid = d.jobid and j.jobname like 'comms-%' and d.end_time < now() - interval '3 days'$job$);
end;
$$;

-- @down

do $$
declare
  v_job text;
begin
  if to_regclass('cron.job') is null then
    return;
  end if;
  for v_job in select jobname from cron.job where jobname in ('comms-automation-tick', 'comms-email-drain', 'comms-cron-log-trim') loop
    perform cron.unschedule(v_job);
  end loop;
end;
$$;

drop function if exists comms.call_scheduled_route(text);
