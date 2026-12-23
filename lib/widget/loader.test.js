import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { buildLoaderScript } from "./loader.js";

const ORIGIN = "https://geiger.studio";
const PAGE = "https://shop.example";

// Just enough of a host page to run the served script: elements, storage, timers fired by hand, and the iframe's inbox.
function hostPage(stored = {}) {
  const timers = [];
  const posted = [];
  const listeners = {};
  const store = new Map(Object.entries(stored));
  const element = (tag) => {
    const el = { tag, style: {}, attrs: {}, children: [] };
    if (tag === "iframe") el.contentWindow = { postMessage: (data, origin) => posted.push({ type: data.type, payload: data.payload, origin }) };
    return Object.assign(el, {
      setAttribute: (k, v) => (el.attrs[k] = v),
      removeAttribute: (k) => delete el.attrs[k],
      addEventListener: (type, fn) => (el[`on${type}`] = fn),
      appendChild: (child) => (el.children.push(child), (child.parentNode = el), child),
      removeChild: (child) => (el.children = el.children.filter((c) => c !== child)),
    });
  };
  const window = {
    location: { origin: PAGE, pathname: "/" },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    crypto: { randomUUID: () => "11111111-1111-4111-8111-111111111111" },
    getComputedStyle: () => ({ backgroundColor: "rgb(255,255,255)" }),
    addEventListener: (type, fn) => (listeners[type] = fn),
    innerHeight: 900,
  };
  const created = [];
  const document = { body: element("body"), documentElement: element("html"), createElement: (tag) => (created.push(element(tag)), created.at(-1)) };
  const script = buildLoaderScript(ORIGIN, "/comms");
  new Function("window", "document", "fetch", "setTimeout", script)(window, document, () => new Promise(() => {}), (fn) => timers.push(fn));
  const frame = () => created.findLast((el) => el.tag === "iframe");
  return {
    api: window.GeigerComms,
    store,
    posted,
    frame,
    button: () => created.findLast((el) => el.tag === "button"),
    runTimers: () => timers.splice(0).forEach((fn) => fn()),
    fromWidget: (type, payload, origin = ORIGIN) =>
      listeners.message({ origin, source: frame().contentWindow, data: { source: "geiger-comms", v: 1, type, payload } }),
  };
}

test("the served script stays inside its 5 KB budget", () => {
  const bytes = gzipSync(buildLoaderScript(ORIGIN, "/comms"), { level: 9 }).length;
  assert.ok(bytes <= 5120, `${bytes} bytes gzipped`);
});

test("a first-time visitor loads nothing until the launcher is clicked", () => {
  const page = hostPage();
  page.api.boot({ appId: "wg_test" });
  page.runTimers();
  assert.equal(page.frame().src, undefined);
  page.button().onclick();
  assert.match(page.frame().src, /^https:\/\/geiger\.studio\/comms\/widget\?appId=wg_test/);
});

test("once this browser has a conversation, later pages show an unread reply without a click", () => {
  const first = hostPage();
  first.api.boot({ appId: "wg_test" });
  first.button().onclick();
  first.fromWidget("visitor", { visitorId: "v1" });
  assert.equal(first.store.has("geiger_comms_returning"), false, "booting alone is not enough");
  first.fromWidget("visitor", { visitorId: "v1", returning: true });
  assert.equal(first.store.get("geiger_comms_returning"), "1");

  const later = hostPage(Object.fromEntries(first.store));
  let unread = null;
  later.api.boot({ appId: "wg_test" });
  later.api.onUnreadCountChange((n) => (unread = n));
  assert.equal(later.frame().src, undefined, "the host page finishes loading first");
  later.runTimers();
  assert.match(later.frame().src, /\/comms\/widget\?/);
  later.fromWidget("ready");
  assert.deepEqual(later.posted.map((m) => m.type), ["boot", "hide"], "it starts closed, so nothing is marked as read");
  later.fromWidget("unreadCount", { count: 2 });
  assert.equal(unread, 2);
  assert.equal(later.button().children.at(-1).textContent, "2");
});

test("opening before the background start still opens normally", () => {
  const page = hostPage({ geiger_comms_returning: "1" });
  page.api.boot({ appId: "wg_test" });
  page.button().onclick();
  page.runTimers();
  page.fromWidget("ready");
  assert.deepEqual(page.posted.map((m) => m.type), ["boot", "show"]);
});

test("shutdown forgets the browser, and other origins are ignored", () => {
  const page = hostPage();
  page.api.boot({ appId: "wg_test" });
  page.button().onclick();
  page.fromWidget("visitor", { visitorId: "v1", returning: true }, "https://evil.example");
  assert.equal(page.store.has("geiger_comms_returning"), false);
  page.fromWidget("visitor", { visitorId: "v1", returning: true });
  page.api.shutdown();
  assert.equal(page.store.size, 0);
});
