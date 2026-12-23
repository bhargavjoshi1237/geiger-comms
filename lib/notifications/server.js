import "server-only";
import { createServerNotifier } from "@geiger/notify/server";
import { serviceClient } from "@/lib/widget/service";
import { alertRecipients, customerName, messageExcerpt } from "./message";
import { COMMS_NOTIFICATION_TYPES } from "./types";

// Tells the team a customer wrote, through the suite's notifications (the bell, live and with its chime in every Geiger app).
// Service role: a visitor has no workspace session. Runs after the response, logs its failures and never throws.
export async function notifyCustomerMessage(conversationId, message, { first = false } = {}) {
  try {
    const sb = serviceClient();
    const { data: conversation, error } = await sb
      .from("conversations")
      .select("id, project_id, assignee_id, contact_name, contact_email, contact:contacts(name, email)")
      .eq("id", conversationId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!conversation?.project_id) return null; // no project means no team to tell

    const { data: teammates, error: teamError } = await sb
      .from("teammates")
      .select("id, user_id")
      .eq("project_id", conversation.project_id)
      .not("user_id", "is", null)
      .is("deleted_at", null);
    if (teamError) throw new Error(teamError.message);
    const recipients = alertRecipients(conversation.assignee_id, teammates);
    if (!recipients.length) return null;

    const customer = customerName(conversation);
    const notifier = createServerNotifier({ supabase: sb, app: "comms", types: COMMS_NOTIFICATION_TYPES });
    return await notifier.notifyUsers(recipients, first ? "conversation.started" : "conversation.replied", {
      projectId: conversation.project_id,
      actor: { name: customer },
      data: { conversationId, projectId: conversation.project_id, customer, excerpt: messageExcerpt(message) },
    });
  } catch (e) {
    console.error("[notifications.customerMessage]", conversationId, e?.message ?? e);
    return null;
  }
}
