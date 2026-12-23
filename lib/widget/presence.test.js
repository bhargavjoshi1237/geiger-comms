import { test } from "node:test";
import assert from "node:assert/strict";
import { formatBackAt, normalizePresence } from "./presence.js";

const now = new Date("2026-12-23T15:00:00Z"); // Wednesday, 10:00 in New York
const back = (iso, timeZone = "America/New_York") => formatBackAt(iso, { now, locale: "en-GB", timeZone });

test("backAt reads as the visitor would say it", () => {
  assert.equal(back("2026-12-23T19:00:00Z"), "at 14:00");
  // Whether nine o'clock carries a leading zero depends on the runtime's locale data.
  assert.match(back("2026-12-24T14:00:00Z"), /^tomorrow at 0?9:00$/);
  assert.match(back("2026-12-28T14:00:00Z"), /^Monday at 0?9:00$/);
  assert.match(back("2027-01-04T14:00:00Z"), /^4 January at 0?9:00$/);
});

test("the day is the visitor's, not the team's", () => {
  assert.equal(back("2026-12-24T14:00:00Z", "Asia/Tokyo"), "at 23:00");
});

test("nothing is shown for a missing, broken or past time", () => {
  for (const iso of [null, undefined, "", "soon", "2026-12-23T14:00:00Z"]) assert.equal(back(iso), "");
});

test("presence is unknown unless the server says so, and only an away team has a return time", () => {
  assert.deepEqual(normalizePresence(null), { teamOnline: null, backAt: null });
  assert.deepEqual(normalizePresence({ teamOnline: "yes" }), { teamOnline: null, backAt: null });
  assert.deepEqual(normalizePresence({ teamOnline: true, backAt: "2026-12-24T14:00:00Z" }), { teamOnline: true, backAt: null });
  assert.deepEqual(normalizePresence({ teamOnline: false, backAt: "2026-12-24T14:00:00Z" }), { teamOnline: false, backAt: "2026-12-24T14:00:00.000Z" });
});
