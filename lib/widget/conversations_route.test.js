import { after as afterAll, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { settle } from "./testing/app_modules.js";
import { fakeSupabase } from "./testing/fake_supabase.js";

const APP = "00000000-0000-4000-8000-000000000051";
const PROJECT = "00000000-0000-4000-8000-000000000011";
const VISITOR = "00000000-0000-4000-8000-000000000061";
const CONTACT = "00000000-0000-4000-8000-000000000071";
const CONVERSATION = "00000000-0000-4000-8000-000000000081";
const MESSAGE = "00000000-0000-4000-8000-000000000091";
const HOST = "https://shop.example";
const AS_VISITOR = { claims: { visitorId: VISITOR } };

const APP_ROW = {
  id: APP,
  public_id: "wg_test1234",
  project_id: PROJECT,
  allowed_origins: [HOST],
  metadata: {},
  channel: { id: "c1", kind: "messenger", status: "connected", config: {}, deleted_at: null },
};
const STARTED = {
  conversation: { id: CONVERSATION, subject: "Refund", status: "Open", preview: "Where is my refund?", created_at: "2026-12-23T10:00:00Z" },
  message: { id: MESSAGE, conversation_id: CONVERSATION, author_role: "customer", body: "Where is my refund?", attachments: [] },
};
const VISITOR_ROW = { id: VISITOR, contact_id: null, metadata: {} };
const CONVERSATION_ROW = { id: CONVERSATION, project_id: PROJECT, assignee_id: null, contact_name: "Unknown", contact_email: null, contact: { name: "Maya", email: "m@x.io" } };
const TEAM = [{ id: "t1", user_id: "u1" }, { id: "t2", user_id: "u2" }];

let db;
let routes;
let signSessionToken;
let sid = 0;

const answers = (extra = {}) => ({
  widget_apps: APP_ROW,
  visitors: VISITOR_ROW,
  contacts: { id: CONTACT },
  conversations: CONVERSATION_ROW,
  teammates: TEAM,
  "rpc/widget_start_conversation": STARTED,
  "rpc/widget_presence": { online: false, back_at: "2026-12-24T14:00:00Z" },
  "rpc/automation_claim_events": [],
  "rpc/send": { id: "n1", delivered: 2, recipients: 2 },
  ...extra,
});

before(async () => {
  db = await fakeSupabase();
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-for-tests";
  process.env.WIDGET_SESSION_SECRET = "x".repeat(64);
  delete process.env.SUPABASE_JWT_SECRET;
  ({ signSessionToken } = await import("@/lib/widget/jwt"));
  routes = {
    start: await import("@/app/api/widget/conversations/route"),
    session: await import("@/app/api/widget/session/route"),
    refresh: await import("@/app/api/widget/session/refresh/route"),
  };
});
beforeEach(() => db.reset(answers()));
afterAll(() => db.close());

// Each call is a different visitor and address unless it says otherwise, so the in-memory rate limits never couple two tests.
async function call(handler, path, body, { claims, token, origin = HOST } = {}) {
  sid += 1;
  const who = claims ?? { visitorId: `00000000-0000-4000-8000-1${String(sid).padStart(11, "0")}` };
  const bearer = token ?? (await signSessionToken({ sid: `s${sid}`, appId: APP, po: HOST, sat: Math.floor(Date.now() / 1000), scope: "widget", ...who }));
  const response = await handler(
    new Request(`https://geiger.studio/comms/api/widget${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}`, Origin: origin, "x-forwarded-for": `10.0.0.${sid}` },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, body: await response.json() };
}
const start = (body, options) => call(routes.start.POST, "/conversations", body, options);
const startCall = () => db.named("rpc/widget_start_conversation")[0]?.body;

test("starting a conversation is one write that carries the message, the ids and the email", async () => {
  const res = await start({ id: CONVERSATION, messageId: MESSAGE, subject: "Refund", firstMessage: " Where is my refund? ", email: " Maya@X.io ", aboutKind: "billing" }, AS_VISITOR);
  assert.equal(res.status, 201);
  assert.equal(res.body.conversation.id, CONVERSATION);
  assert.equal(res.body.message.body, "Where is my refund?");
  assert.equal(db.named("rpc/widget_start_conversation").length, 1);
  assert.equal(db.named("rpc/post_message").length, 0);
  assert.deepEqual(startCall(), {
    p_app: APP, p_visitor: VISITOR, p_contact: null, p_id: CONVERSATION, p_message_id: MESSAGE, p_subject: "Refund",
    p_body: "Where is my refund?", p_attachments: [], p_metadata: { about_kind: "billing" }, p_email: "maya@x.io",
  });
});

test("the owner comes from the session, never from the request", async () => {
  await start({ firstMessage: "hi", visitorId: "someone-else", contactId: CONTACT, p_contact: CONTACT }, AS_VISITOR);
  assert.equal(startCall().p_visitor, VISITOR);
  assert.equal(startCall().p_contact, null);
  db.reset(answers());
  await start({ firstMessage: "hi" }, { claims: { contactId: CONTACT, visitorId: VISITOR } });
  assert.equal(startCall().p_contact, CONTACT);
});

test("bad input is refused before anything is written", async () => {
  for (const [body, error] of [
    [{}, "bad_request"],
    [{ subject: "no message" }, "bad_request"],
    [{ firstMessage: "x".repeat(5001) }, "bad_request"],
    [{ firstMessage: "hi", email: "nope" }, "bad_email"],
    [{ firstMessage: "hi", attachments: "file" }, "bad_attachment"],
    [{ firstMessage: "hi", attachments: [{ url: "https://evil.example/a.png" }] }, "bad_attachment"],
  ]) {
    const res = await start(body);
    assert.deepEqual([res.status, res.body.error], [400, error], JSON.stringify(body).slice(0, 80));
  }
  assert.equal(startCall(), undefined);
});

test("a forged token, a foreign page and a visitor who has since signed in are all turned away", async () => {
  assert.equal((await start({ firstMessage: "hi" }, { token: "a.b.c" })).status, 401);
  assert.equal((await start({ firstMessage: "hi" }, { origin: "https://evil.example" })).status, 401);
  db.reset(answers({ visitors: { ...VISITOR_ROW, contact_id: CONTACT } }));
  assert.equal((await start({ firstMessage: "hi" })).status, 401);
  assert.equal(startCall(), undefined);
});

test("one visitor can start ten conversations a minute, not more", async () => {
  const claims = { visitorId: "00000000-0000-4000-8000-000000000062" };
  const statuses = [];
  for (let i = 0; i < 11; i += 1) statuses.push((await start({ firstMessage: "hi" }, { claims })).status);
  assert.deepEqual(statuses, [...Array(10).fill(201), 429]);
  await settle();
});

test("a failed write reports failure and alerts nobody", async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    db.reset(answers({ "rpc/widget_start_conversation": { status: 400, body: { message: "write failed" } } }));
    assert.equal((await start({ firstMessage: "hi" })).status, 500);
    db.reset(answers({ "rpc/widget_start_conversation": { status: 400, body: { message: "conversation_conflict" } } }));
    assert.equal((await start({ firstMessage: "hi" })).status, 409);
    await settle();
    assert.equal(db.named("rpc/send").length, 0);
  } finally {
    console.error = quiet;
  }
});

test("a new conversation alerts the whole team once automations have run", async () => {
  await start({ firstMessage: "Where is my refund?" });
  assert.equal(db.named("rpc/send").length, 0, "nothing is sent before the response");
  await settle();
  const names = db.calls.map((c) => c.name);
  assert.ok(names.indexOf("rpc/automation_claim_events") < names.indexOf("rpc/send"), "routing runs first");
  const [send] = db.named("rpc/send");
  assert.equal(send.schema, "notify");
  const p = send.body.p;
  assert.deepEqual(p.to.users, ["u1", "u2"]);
  assert.equal(p.title, "New conversation from Maya");
  assert.equal(p.body, "Where is my refund?");
  assert.equal(p.url, `/comms/project/${PROJECT}/allconversations?conversation=${CONVERSATION}`);
  assert.equal(p.dedupe_key, `conversation:${CONVERSATION}`);
  assert.equal(p.on_conflict, "replace");
});

test("an assigned conversation alerts only its owner", async () => {
  db.reset(answers({ conversations: { ...CONVERSATION_ROW, assignee_id: "t2" } }));
  await start({ firstMessage: "hi" });
  await settle();
  assert.deepEqual(db.named("rpc/send")[0].body.p.to.users, ["u2"]);
});

test("boot says whether the team is away and hands back the address this browser typed", async () => {
  db.reset(answers({ visitors: { ...VISITOR_ROW, metadata: { email: "maya@x.io" } } }));
  const res = await call(routes.session.POST, "/session", { appId: "wg_test1234", anonymousId: "anon-aaaa-1", parentOrigin: HOST });
  assert.equal(res.status, 200);
  assert.equal(res.body.contact, null, "a typed address is never an identity");
  assert.equal(res.body.visitorEmail, "maya@x.io");
  assert.equal(res.body.config.teamOnline, false);
  assert.equal(res.body.config.backAt, "2026-12-24T14:00:00Z");
});

test("refresh carries presence, and a presence failure never blocks it", async () => {
  assert.deepEqual((await call(routes.refresh.POST, "/session/refresh", {})).body.presence, { teamOnline: false, backAt: "2026-12-24T14:00:00Z" });
  const quiet = console.error;
  console.error = () => {};
  try {
    db.reset(answers({ "rpc/widget_presence": { status: 500, body: { message: "down" } } }));
    const res = await call(routes.refresh.POST, "/session/refresh", {});
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.presence, { teamOnline: null, backAt: null });
  } finally {
    console.error = quiet;
  }
});
