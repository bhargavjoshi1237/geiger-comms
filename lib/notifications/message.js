// What a customer-message alert says and who gets it. Pure, so the rules are tested without a database.

const EXCERPT = 140;

// The name the inbox shows for this customer; the joined contact wins over the conversation's own text columns.
export function customerName(conversation) {
  const names = [conversation?.contact?.name, conversation?.contact_name].filter((n) => n && n !== "Unknown");
  return names[0] || conversation?.contact?.email || conversation?.contact_email || "a visitor";
}

export function messageExcerpt(message) {
  const body = String(message?.body ?? "").replace(/\s+/g, " ").trim();
  if (body) return body.length > EXCERPT ? `${body.slice(0, EXCERPT - 1).trimEnd()}…` : body;
  const files = Array.isArray(message?.attachments) ? message.attachments.length : 0;
  return files ? `Sent ${files === 1 ? "a file" : `${files} files`}` : "";
}

// The assignee alone once somebody owns the conversation; the whole project team while nobody does, or when the owner has no login.
export function alertRecipients(assigneeId, teammates) {
  const linked = (teammates ?? []).filter((t) => t?.user_id);
  const owner = assigneeId ? linked.find((t) => t.id === assigneeId) : null;
  return [...new Set((owner ? [owner] : linked).map((t) => t.user_id))];
}
