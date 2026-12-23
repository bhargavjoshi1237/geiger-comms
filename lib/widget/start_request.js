// The body of POST /api/widget/conversations, checked and shaped. Pure: { value } or { error }, never throws.
// Nothing here names an owner: who is asking comes from the session token alone.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ABOUT_KINDS = new Set(["order", "returns", "billing", "account", "other"]);

export const MAX_BODY = 5000;
const MAX_EMAIL = 254;

const text = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export function isEmail(value) {
  return typeof value === "string" && value.length <= MAX_EMAIL && EMAIL_RE.test(value);
}

export function parseStartRequest(body, { newId = () => crypto.randomUUID() } = {}) {
  const input = body && typeof body === "object" ? body : {};
  const message = typeof input.firstMessage === "string" ? input.firstMessage.trim() : "";
  if (message.length > MAX_BODY) return { error: "bad_request" };

  const attachments = input.attachments ?? [];
  if (!Array.isArray(attachments)) return { error: "bad_attachment" };
  if (!message && !attachments.length) return { error: "bad_request" };

  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (email && !isEmail(email)) return { error: "bad_email" };

  // The client's ids make a repeat of a call whose answer was lost return the same conversation; both or neither.
  const ownIds = UUID_RE.test(input.id ?? "") && UUID_RE.test(input.messageId ?? "");

  const about = {
    about_kind: ABOUT_KINDS.has(input.aboutKind) ? input.aboutKind : "",
    about_order_id: text(input.aboutOrderId, 80),
    about_label: text(input.aboutLabel, 200),
  };
  return {
    value: {
      id: ownIds ? input.id : newId(),
      messageId: ownIds ? input.messageId : newId(),
      subject: text(input.subject, 200) || message.slice(0, 80),
      message,
      attachments,
      email,
      metadata: Object.fromEntries(Object.entries(about).filter(([, value]) => value)),
    },
  };
}
