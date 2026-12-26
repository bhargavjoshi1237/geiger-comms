// POST /api/widget/session/thread — the link in a reply email, { token } → { sessionToken, expiresIn, conversation, config }.
// The session reads, answers and rates that one conversation. An expired, altered or no longer valid link answers 401/404 link_expired.

import { errorResponse, jsonResponse, readJsonBody } from "@/lib/widget/respond";
import { openThreadSession } from "@/lib/widget/session";
import { isWidgetApiConfigured } from "@/lib/widget/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request) {
  if (!isWidgetApiConfigured()) return errorResponse(503, "not_configured");
  const body = await readJsonBody(request);
  if (typeof body?.token !== "string" || !body.token) return errorResponse(400, "bad_request");
  const result = await openThreadSession(body.token, request);
  if (!result.ok) return errorResponse(result.status, result.code);
  return jsonResponse(result.body);
}
