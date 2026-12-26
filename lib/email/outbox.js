import "server-only";
import { randomUUID } from "node:crypto";
import { adminClient } from "@/lib/server/admin";
import { isAppLive, isUuid } from "@/lib/widget/apps";
import { basePath, hasStrongSessionSecret } from "@/lib/widget/env";
import { signThreadToken } from "@/lib/widget/jwt";
import { isEmailConfigured, sendSuiteEmail } from "./client";
import { channelSender } from "./channel";
import { messengerReplyEmail, replyEmail, replySubject } from "./templates";

// Drains comms.email_outbox (rows the messages_email_outbox trigger queues for customer-facing replies) through the suite email API:
// an email channel's replies one by one, a Messenger conversation's missed replies as one email with a link back to it.
// Same contract as geiger-events' notice worker: claim right before sending, record the outcome, never resend an unknown one.

const SEND_TIMEOUT_MS = 15_000;
const failed = (error) => ({ status: "failed", error });

function must({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

function outcomeOf(response) {
  if (response?.ok) return { status: "sent", logId: response.id, providerId: response.providerId };
  if (response?.uncertain) {
    return { status: "uncertain", error: "The email service didn't confirm delivery, so it was not retried." };
  }
  return failed(String(response?.error ?? "The email service rejected the reply."));
}

async function loadReply(db, row) {
  const [message, conversation, channel] = await Promise.all([
    db.from("messages").select("id, body, attachments, deleted_at").eq("id", row.message_id).maybeSingle(),
    db.from("conversations").select("id, subject, deleted_at").eq("id", row.conversation_id).maybeSingle(),
    row.channel_id
      ? db.from("channels").select("id, kind, status, config, deleted_at").eq("id", row.channel_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  return { message: must(message), conversation: must(conversation), channel: must(channel) };
}

// Why a claimed reply can't go out any more, or null when it can.
function blocker({ message, conversation, channel }) {
  if (!message || message.deleted_at) return "The reply was deleted before it was sent.";
  if (!conversation || conversation.deleted_at) return "The conversation was deleted before the reply was sent.";
  if (!channel || channel.deleted_at || channel.kind !== "email") return "The conversation's email channel no longer exists.";
  if (channel.status !== "connected" || channel.config?.sendReplies !== true) {
    return "Email replies were turned off for this channel before it was sent.";
  }
  if (!channelSender(channel)) return "The email channel has no valid from address.";
  return null;
}

async function deliverReply(db, [row]) {
  let reply;
  try {
    reply = await loadReply(db, row);
  } catch (e) {
    console.error("[email.outbox.load]", e);
    return failed("The reply couldn't be read, so it was not sent.");
  }
  const reason = blocker(reply);
  if (reason) return failed(reason);

  const sender = channelSender(reply.channel);
  return outcomeOf(
    await sendSuiteEmail({
      to: row.to_address,
      from: sender.from,
      subject: replySubject(reply.conversation.subject),
      html: replyEmail({
        body: reply.message.body,
        signature: reply.channel.config?.signature,
        attachments: reply.message.attachments,
      }),
      template: "comms.conversation_reply",
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    }),
  );
}

async function loadBatch(db, rows) {
  const [{ conversation_id: conversationId, channel_id: channelId, project_id: projectId }] = rows;
  const [messages, conversation, apps, project] = await Promise.all([
    db
      .from("messages")
      .select("id, body, attachments, author_name")
      .in("id", rows.map((r) => r.message_id))
      .is("deleted_at", null)
      .order("created_at", { ascending: true }),
    db.from("conversations").select("id, deleted_at").eq("id", conversationId).maybeSingle(),
    db
      .from("widget_apps")
      .select("id, name, deleted_at, channel:channels(kind, status, config, deleted_at)")
      .eq("channel_id", channelId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(1),
    db.schema("public").from("projects").select("name").eq("id", projectId).maybeSingle(),
  ]);
  return { messages: must(messages) ?? [], conversation: must(conversation), app: must(apps)?.[0] ?? null, project: must(project) };
}

function batchBlocker({ messages, conversation, app }) {
  if (!messages.length) return "The reply was deleted before it was sent.";
  if (!conversation || conversation.deleted_at) return "The conversation was deleted before the reply was sent.";
  if (!isAppLive(app)) return "The Messenger was disconnected before this was sent, so a link back would not open.";
  if (app.channel.config?.emailReplies === false) return "Email replies were turned off for this Messenger before it was sent.";
  return null;
}

// The token rides in the fragment, which browsers never send to a server, so it stays out of access logs and referrers.
async function threadUrl(origin, { conversationId, appId, address }) {
  return `${origin}${basePath()}/widget/conversation#${await signThreadToken({ conversationId, appId, address })}`;
}

async function deliverBatch(db, rows, { origin }) {
  if (!origin || !hasStrongSessionSecret()) return failed("Links back to conversations aren't set up on this deployment, so it was not sent.");
  let batch;
  try {
    batch = await loadBatch(db, rows);
  } catch (e) {
    console.error("[email.outbox.batch]", e);
    return failed("The reply couldn't be read, so it was not sent.");
  }
  const reason = batchBlocker(batch);
  if (reason) return failed(reason);

  // The newest row's address, in case the visitor's contact changed between two replies of one batch.
  const [{ to_address: address, conversation_id: conversationId }] = [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const { subject, html } = messengerReplyEmail({
    teamName: batch.project?.name || batch.app.name,
    replies: batch.messages.map((m) => ({ authorName: m.author_name, body: m.body, attachments: m.attachments })),
    url: await threadUrl(origin, { conversationId, appId: batch.app.id, address }),
  });
  return outcomeOf(
    await sendSuiteEmail({ to: address, subject, html, template: "comms.messenger_reply", signal: AbortSignal.timeout(SEND_TIMEOUT_MS) }),
  );
}

// One lease covers one email, so a slow batch never outlives the five-minute lease of a later row.
const QUEUES = {
  channel: { claim: (db, lease) => db.rpc("email_outbox_claim", { p_limit: 1, p_lease: lease }), deliver: deliverReply },
  messenger: { claim: (db, lease) => db.rpc("messenger_email_claim", { p_lease: lease }), deliver: deliverBatch },
};

async function finish(db, rows, lease, outcome) {
  for (const row of rows) {
    // If recording fails the lease lapses, and the next claim parks the row as 'uncertain'; it is never resent here.
    const { error } = await db.rpc("email_outbox_finish", {
      p_id: row.id,
      p_lease: lease,
      p_status: outcome.status,
      p_log_id: isUuid(outcome.logId) ? outcome.logId : null,
      p_provider_id: outcome.providerId ?? null,
      p_error: outcome.error ?? null,
    });
    if (error) console.error("[email.outbox.finish]", error.message);
  }
}

// `limit` counts emails and `origin` is where links in them point -> { processed, sent, failed, uncertain }, or { error } when nothing can be read.
export async function drainEmailOutbox({ limit = 3, origin = "" } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new RangeError("limit must be 1-50");
  // Unconfigured email leaves rows queued, so they go out once the key is set rather than all failing now.
  if (!isEmailConfigured()) return { error: "email_not_configured" };
  const db = adminClient();
  if (!db) return { error: "not_configured" };

  const result = { processed: 0, sent: 0, failed: 0, uncertain: 0 };
  // The two kinds take turns, so a backlog of one never holds up the other; a kind leaves once it is empty or can't be read.
  const waiting = Object.keys(QUEUES);
  let claimErrors = 0;
  while (result.processed < limit && waiting.length) {
    const kind = waiting.shift();
    const lease = randomUUID();
    const { data, error } = await QUEUES[kind].claim(db, lease);
    if (error) {
      console.error(`[email.outbox.claim.${kind}]`, error.message);
      claimErrors += 1;
      continue;
    }
    const rows = Array.isArray(data) ? data : [];
    if (!rows.length) continue;

    const outcome = await QUEUES[kind].deliver(db, rows, { origin });
    await finish(db, rows, lease, outcome);
    result.processed += 1;
    result[outcome.status] += 1;
    waiting.push(kind);
  }
  return claimErrors && !result.processed ? { error: "claim_failed" } : result;
}
