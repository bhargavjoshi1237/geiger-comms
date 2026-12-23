// GET  /api/widget/conversations — this caller's conversations only (preview/unread from visible messages; notes never count).
// POST /api/widget/conversations — start one with its first message, both or neither ({ id?, messageId?, subject?, firstMessage, attachments?, email?, about…? }).

import { after } from "next/server";
import { errorResponse, jsonResponse, readJsonBody } from "@/lib/widget/respond";
import { runConversationAutomation } from "@/lib/automation/events";
import { requirePrincipal } from "@/lib/widget/auth";
import { isWidgetApiConfigured } from "@/lib/widget/service";
import { getAppById } from "@/lib/widget/apps";
import { clientIp, ownerKey, rateLimitAll } from "@/lib/widget/ratelimit";
import { validateAttachments } from "@/lib/widget/attachments";
import { listOwnedConversations, principalActive, startWidgetConversation } from "@/lib/widget/data";
import { parseStartRequest } from "@/lib/widget/start_request";
import { conversationVm, messageVm } from "@/lib/widget/viewmodels";
import { notifyCustomerMessage } from "@/lib/notifications/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  if (!isWidgetApiConfigured()) return errorResponse(503, "not_configured");
  const principal = await requirePrincipal(request);
  if (!principal) return errorResponse(401, "invalid_token");

  const rows = await listOwnedConversations(principal);
  if (!rows) return errorResponse(500, "read_failed");
  return jsonResponse({ conversations: rows.map(conversationVm) });
}

export async function POST(request) {
  if (!isWidgetApiConfigured()) return errorResponse(503, "not_configured");
  const principal = await requirePrincipal(request);
  if (!principal) return errorResponse(401, "invalid_token");

  const allowed = rateLimitAll([
    [`send:sid:${principal.sid}`, 30, 60_000],
    [`send:owner:${ownerKey(principal)}`, 30, 60_000],
    [`send:ip:${clientIp(request)}`, 120, 60_000],
    [`start:owner:${ownerKey(principal)}`, 10, 60_000],
  ]);
  if (!allowed) return errorResponse(429, "rate_limited");

  const { value: start, error } = parseStartRequest(await readJsonBody(request));
  if (error) return errorResponse(400, error);

  const app = await getAppById(principal.appId);
  if (!app) return errorResponse(404, "app_not_found");
  // A session whose visitor was since claimed by a contact must re-boot before it can write.
  if (!(await principalActive(principal))) return errorResponse(401, "invalid_token");

  const attachments = await validateAttachments(principal, start.attachments);
  if (!attachments) return errorResponse(400, "bad_attachment");

  const started = await startWidgetConversation({ ...start, app, principal, attachments });
  if (started.code === "conflict") return errorResponse(409, "conflict");
  if (!started.conversation) return errorResponse(500, "write_failed");

  // Workflows and routing run once the response is out; the alert goes last, so it reaches whoever they assigned.
  after(async () => {
    await runConversationAutomation(started.conversation.id);
    await notifyCustomerMessage(started.conversation.id, started.message, { first: true });
  });
  return jsonResponse({ conversation: conversationVm(started.conversation), message: messageVm(started.message) }, 201);
}
