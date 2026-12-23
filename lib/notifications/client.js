"use client";

import { createNotifier } from "@geiger/notify";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/comms";
import { conversationKey } from "./types";

let notifier = null;

// Opening a conversation answers its alert, so the bell stops counting it. Best-effort: the notifier logs failures.
export async function clearConversationAlert(conversationId) {
  if (!conversationId || !isSupabaseConfigured()) return;
  if (!notifier) notifier = createNotifier(createClient(), { app: "comms" });
  const rows = await notifier.list({ app: "comms", groupKey: conversationKey(conversationId), view: "unread" });
  const ids = (rows ?? []).map((n) => n.id);
  if (ids.length) await notifier.markRead(ids);
}
