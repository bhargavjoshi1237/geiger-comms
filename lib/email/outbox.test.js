import { after as afterAll, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import "../widget/testing/app_modules.js";
import { fakeSupabase } from "../widget/testing/fake_supabase.js";

const APP = "00000000-0000-4000-8000-000000000051";
const PROJECT = "00000000-0000-4000-8000-000000000011";
const CHANNEL = "00000000-0000-4000-8000-000000000021";
const CONVERSATION = "00000000-0000-4000-8000-000000000081";
const ORIGIN = "https://geiger.studio";

const row = (n, extra = {}) => ({
  id: `00000000-0000-4000-8000-0000000001${n}`, message_id: `00000000-0000-4000-8000-0000000002${n}`, conversation_id: CONVERSATION,
  channel_id: CHANNEL, project_id: PROJECT, to_address: "maya@x.io", created_at: `2026-12-23T10:0${n % 10}:00Z`, kind: "messenger", ...extra,
});
const MESSENGER = { id: APP, name: "Website", deleted_at: null, channel: { kind: "messenger", status: "connected", config: {}, deleted_at: null } };
const REPLIES = [
  { id: "a", body: "Your refund is on its way.", author_name: "Sam", attachments: [] },
  { id: "b", body: "It takes <3 days>.", author_name: "Sam", attachments: [{ url: "https://cdn.example.com/r.pdf", name: "Receipt.pdf" }] },
];

// Each claim answers once, then the queue is empty.
const once = (...batches) => () => batches.shift() ?? [];
const answers = (extra = {}) => ({
  "rpc/email_outbox_claim": [],
  "rpc/messenger_email_claim": once([row(11), row(12)]),
  "rpc/email_outbox_finish": true,
  messages: REPLIES,
  conversations: { id: CONVERSATION, subject: "Secret subject", deleted_at: null },
  widget_apps: MESSENGER,
  projects: { name: "Acme <Shop>" },
  ...extra,
});

let db;
let drainEmailOutbox;
let verifyThreadToken;
let sent = [];
let reply;
const realFetch = globalThis.fetch;

before(async () => {
  db = await fakeSupabase();
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-for-tests";
  process.env.WIDGET_SESSION_SECRET = "x".repeat(64);
  process.env.GEIGER_EMAIL_API_KEY = "email-key-for-tests";
  process.env.GEIGER_EMAIL_API_URL = "https://mail.test";
  process.env.NEXT_PUBLIC_BASE_PATH = "/comms";
  globalThis.fetch = (url, options) => {
    if (!String(url).startsWith("https://mail.test")) return realFetch(url, options);
    sent.push(JSON.parse(options.body));
    return Promise.resolve(Response.json(reply.body, { status: reply.status }));
  };
  ({ drainEmailOutbox } = await import("./outbox.js"));
  ({ verifyThreadToken } = await import("../widget/jwt.js"));
});
beforeEach(() => {
  db.reset(answers());
  sent = [];
  reply = { status: 200, body: { id: "00000000-0000-4000-8000-000000000999", providerId: "p1" } };
});
afterAll(() => {
  globalThis.fetch = realFetch;
  return db.close();
});
const finished = () => db.named("rpc/email_outbox_finish").map((c) => c.body);

test("a conversation's missed replies go out as one email with a link that opens it", async () => {
  assert.deepEqual(await drainEmailOutbox({ origin: ORIGIN }), { processed: 1, sent: 1, failed: 0, uncertain: 0 });
  assert.equal(sent.length, 1);
  const [mail] = sent;
  assert.equal(mail.to, "maya@x.io");
  assert.equal(mail.subject, "New replies from Acme <Shop>");
  assert.equal(mail.from, undefined);
  for (const text of ["Your refund is on its way.", "It takes &lt;3 days&gt;.", "Acme &lt;Shop&gt;", "https://cdn.example.com/r.pdf"]) assert.ok(mail.html.includes(text), text);
  assert.ok(!mail.html.includes("Secret subject"));
  const token = mail.html.match(/href="https:\/\/geiger\.studio\/comms\/widget\/conversation#([^"]+)"/)?.[1];
  const claims = await verifyThreadToken(token);
  assert.deepEqual([claims.cid, claims.aid], [CONVERSATION, APP]);
  assert.deepEqual(finished().map((f) => [f.p_id, f.p_status]), [[row(11).id, "sent"], [row(12).id, "sent"]]);
  assert.equal(new Set(finished().map((f) => f.p_lease)).size, 1);
});

test("a deleted reply is left out, and a batch with nothing left to say is not sent", async () => {
  db.reset(answers({ messages: [REPLIES[0]] }));
  await drainEmailOutbox({ origin: ORIGIN });
  assert.equal(sent[0].subject, "New reply from Acme <Shop>");
  assert.equal(db.named("messages")[0].query.deleted_at, "is.null");
  db.reset(answers({ messages: [] }));
  assert.equal((await drainEmailOutbox({ origin: ORIGIN })).failed, 1);
  assert.equal(sent.length, 1);
});

test("nothing is sent when the Messenger is gone, emails were turned off, or a link can't be made", async () => {
  const off = { ...MESSENGER, channel: { ...MESSENGER.channel, config: { emailReplies: false } } };
  for (const [extra, origin] of [[{ widget_apps: [] }, ORIGIN], [{ widget_apps: off }, ORIGIN], [{}, ""]]) {
    db.reset(answers(extra));
    assert.equal((await drainEmailOutbox({ origin })).failed, 1);
    assert.ok(finished().every((f) => f.p_status === "failed" && f.p_error));
  }
  assert.equal(sent.length, 0);
});

test("an unconfirmed send is recorded as such and not repeated", async () => {
  reply = { status: 504, body: {} };
  assert.equal((await drainEmailOutbox({ origin: ORIGIN })).uncertain, 1);
  assert.equal(sent.length, 1);
  assert.ok(finished().every((f) => f.p_status === "uncertain"));
});

test("email channel replies and Messenger batches take turns within the limit", async () => {
  const mail = (n) => [row(n, { kind: "channel", conversation_id: `00000000-0000-4000-8000-0000000003${n}` })];
  db.reset(answers({
    "rpc/email_outbox_claim": once(mail(21), mail(22), mail(23)),
    "rpc/messenger_email_claim": once([row(11)], [row(12)]),
    // The channel path reads one message; the batch path reads a list.
    messages: (call) => (call.query.id.startsWith("eq.") ? REPLIES[0] : REPLIES),
    channels: { id: CHANNEL, kind: "email", status: "connected", config: { sendReplies: true, address: "help@acme.com" }, deleted_at: null },
  }));
  assert.deepEqual(await drainEmailOutbox({ limit: 3, origin: ORIGIN }), { processed: 3, sent: 3, failed: 0, uncertain: 0 });
  assert.deepEqual(sent.map((m) => m.template), ["comms.conversation_reply", "comms.messenger_reply", "comms.conversation_reply"]);
});

test("a queue that can't be read doesn't stop the other one, and is reported when nothing went out", async () => {
  db.reset(answers({ "rpc/email_outbox_claim": { status: 500, body: { message: "down" } } }));
  assert.equal((await drainEmailOutbox({ origin: ORIGIN })).sent, 1);
  db.reset(answers({ "rpc/messenger_email_claim": { status: 404, body: { message: "missing" } } }));
  assert.deepEqual(await drainEmailOutbox({ origin: ORIGIN }), { error: "claim_failed" });
});
