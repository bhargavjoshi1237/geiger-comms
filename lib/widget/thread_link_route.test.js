import { after as afterAll, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { SignJWT } from "jose";
import { settle } from "./testing/app_modules.js";
import { fakeSupabase } from "./testing/fake_supabase.js";

const APP = "00000000-0000-4000-8000-000000000051";
const PROJECT = "00000000-0000-4000-8000-000000000011";
const CHANNEL = "00000000-0000-4000-8000-000000000021";
const CONVERSATION = "00000000-0000-4000-8000-000000000081";
const OTHER = "00000000-0000-4000-8000-000000000082";
const SECRET = "x".repeat(64);
const PAGE = "https://geiger.studio";

const CONVERSATION_ROW = {
  id: CONVERSATION, subject: "Refund", status: "Open", created_at: "2026-12-23T10:00:00Z", project_id: PROJECT,
  contact_email: null, contact: { name: "Maya", email: "Maya@x.io", deleted_at: null }, metadata: {},
};
const answers = (extra = {}) => ({
  widget_apps: { id: APP, public_id: "wg_test1234", project_id: PROJECT, allowed_origins: [], channel: { id: CHANNEL, kind: "messenger", status: "connected", config: {}, deleted_at: null } },
  conversations: CONVERSATION_ROW,
  messages: [{ id: "m1", conversation_id: CONVERSATION, author_role: "agent", author_name: "Sam", body: "Refunded", attachments: [], created_at: "2026-12-23T10:05:00Z" }],
  teammates: [],
  "rpc/widget_presence": { online: null, back_at: null },
  "rpc/post_message": { id: "m2", conversation_id: CONVERSATION, author_role: "customer", body: "Thanks", attachments: [] },
  "rpc/automation_claim_events": [],
  "rpc/send": { id: "n1" },
  ...extra,
});

let db;
let jwt;
let routes;
let n = 0;

before(async () => {
  db = await fakeSupabase();
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-for-tests";
  process.env.WIDGET_SESSION_SECRET = SECRET;
  delete process.env.SUPABASE_JWT_SECRET;
  jwt = await import("@/lib/widget/jwt");
  routes = {
    thread: await import("@/app/api/widget/session/thread/route"),
    refresh: await import("@/app/api/widget/session/refresh/route"),
    list: await import("@/app/api/widget/conversations/route"),
    upload: await import("@/app/api/widget/upload/route"),
    tickets: await import("@/app/api/widget/tickets/route"),
    messages: await import("@/app/api/widget/conversations/[id]/messages/route"),
    read: await import("@/app/api/widget/conversations/[id]/read/route"),
    rating: await import("@/app/api/widget/conversations/[id]/rating/route"),
  };
});
beforeEach(() => db.reset(answers()));
afterAll(() => db.close());

async function call(handler, { method = "POST", body, bearer, id, origin = PAGE } = {}) {
  n += 1;
  const headers = { "Content-Type": "application/json", Origin: origin, "x-forwarded-for": `10.1.0.${n}` };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  const request = new Request(`${PAGE}/comms/api/widget/x`, { method, headers, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
  const response = await handler(request, { params: Promise.resolve({ id }) });
  return { status: response.status, body: await response.json() };
}
const link = (claims = {}) => jwt.signThreadToken({ conversationId: CONVERSATION, appId: APP, address: "maya@x.io", ...claims });
const open = async (token) => call(routes.thread.POST, { body: { token: token ?? (await link()) } });

test("the link opens its own conversation and says nothing about who the visitor is", async () => {
  const token = await link();
  const res = await open(token);
  assert.equal(res.status, 200);
  assert.equal(res.body.conversation.id, CONVERSATION);
  assert.equal(res.body.realtimeToken, null);
  assert.ok(!JSON.stringify(res.body).includes("x.io"));
  assert.ok(!Buffer.from(token.split(".")[1], "base64url").toString().includes("x.io"));
  // The lookup itself is held to the Messenger the link was made for.
  assert.equal(db.named("conversations")[0].query.channel_id, `eq.${CHANNEL}`);
});

test("reading, answering and rating work for that conversation, and only that one", async () => {
  const bearer = (await open()).body.sessionToken;
  const thread = await call(routes.messages.GET, { method: "GET", bearer, id: CONVERSATION });
  assert.deepEqual([thread.status, thread.body.messages[0].body], [200, "Refunded"]);
  const sent = await call(routes.messages.POST, { bearer, id: CONVERSATION, body: { body: "Thanks", authorRole: "agent" } });
  assert.equal(sent.status, 201);
  assert.equal(db.named("rpc/post_message")[0].body.p_author_role, "customer");
  await settle();
  assert.equal((await call(routes.read.POST, { bearer, id: CONVERSATION })).status, 200);
  assert.equal((await call(routes.rating.POST, { bearer, id: CONVERSATION, body: { score: 5 } })).status, 200);

  db.reset(answers());
  assert.equal((await call(routes.messages.GET, { method: "GET", bearer, id: OTHER })).status, 404);
  assert.equal((await call(routes.messages.POST, { bearer, id: OTHER, body: { body: "hi" } })).status, 404);
  assert.equal((await call(routes.read.POST, { bearer, id: OTHER })).status, 404);
  assert.equal((await call(routes.rating.POST, { bearer, id: OTHER, body: { score: 1 } })).status, 404);
  assert.equal(db.calls.length, 0);
});

test("no other part of the Messenger accepts a linked session", async () => {
  const bearer = (await open()).body.sessionToken;
  db.reset(answers());
  for (const [handler, options] of [
    [routes.list.GET, { method: "GET" }],
    [routes.list.POST, { body: { firstMessage: "hi" } }],
    [routes.upload.POST, {}],
    [routes.tickets.GET, { method: "GET" }],
    [routes.refresh.POST, {}],
  ]) {
    assert.equal((await call(handler, { ...options, bearer })).status, 401);
  }
  assert.equal(db.calls.length, 0);
  assert.equal((await call(routes.messages.GET, { method: "GET", bearer, id: CONVERSATION, origin: "https://shop.example" })).status, 401);
});

test("an old, altered or borrowed token opens nothing", async () => {
  const expired = await new SignJWT({ cid: CONVERSATION, aid: APP, adr: jwt.addressMark("maya@x.io"), scope: "thread" })
    .setProtectedHeader({ alg: "HS256" }).setIssuedAt(0).setExpirationTime(1000).sign(new TextEncoder().encode(SECRET));
  const session = await jwt.signSessionToken({ sid: "s", appId: APP, visitorId: OTHER, scope: "widget" });
  const good = await link();
  for (const token of [expired, session, `${good.slice(0, -4)}AAAA`, "a.b.c"]) {
    assert.deepEqual([(await open(token)).status, (await open(token)).body.error], [401, "link_expired"]);
  }
  // And a link is not a session.
  assert.equal((await call(routes.messages.GET, { method: "GET", bearer: good, id: CONVERSATION })).status, 401);
  assert.equal(db.calls.length, 0);
});

test("the link stops working once the address, the conversation or the Messenger behind it changes", async () => {
  db.reset(answers({ conversations: { ...CONVERSATION_ROW, contact: { email: "other@x.io", deleted_at: null } } }));
  assert.equal((await open()).status, 404);
  db.reset(answers({ conversations: { ...CONVERSATION_ROW, contact: null, contact_email: "maya@x.io" } }));
  assert.equal((await open()).status, 200);
  db.reset(answers({ conversations: [] }));
  assert.equal((await open()).status, 404);
  db.reset(answers({ widget_apps: { ...answers().widget_apps, channel: { ...answers().widget_apps.channel, status: "disconnected" } } }));
  assert.equal((await open()).status, 404);
});
