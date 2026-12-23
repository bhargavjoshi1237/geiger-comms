import { test } from "node:test";
import assert from "node:assert/strict";
import { alertRecipients, customerName, messageExcerpt } from "./message.js";

test("the alert names the customer as the inbox does", () => {
  assert.equal(customerName({ contact: { name: "Maya" }, contact_name: "Old" }), "Maya");
  assert.equal(customerName({ contact: { name: "Unknown", email: "m@x.io" }, contact_name: "Unknown" }), "m@x.io");
  assert.equal(customerName({ contact: null, contact_name: "Unknown", contact_email: null }), "a visitor");
});

test("the excerpt is one short line, or says what was attached", () => {
  assert.equal(messageExcerpt({ body: " Hi\n\nthere " }), "Hi there");
  assert.equal(messageExcerpt({ body: "x".repeat(500) }).length, 140);
  assert.equal(messageExcerpt({ body: "", attachments: [{}] }), "Sent a file");
  assert.equal(messageExcerpt({ body: "", attachments: [{}, {}] }), "Sent 2 files");
});

test("the owner is alerted alone; everyone is while nobody can answer for it", () => {
  const team = [{ id: "a", user_id: "ua" }, { id: "b", user_id: "ub" }, { id: "c", user_id: null }, { id: "d", user_id: "ua" }];
  assert.deepEqual(alertRecipients("b", team), ["ub"]);
  assert.deepEqual(alertRecipients(null, team), ["ua", "ub"]);
  assert.deepEqual(alertRecipients("c", team), ["ua", "ub"], "an owner without a login can't be alerted");
  assert.deepEqual(alertRecipients(null, null), []);
});
