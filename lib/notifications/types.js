import { defineNotificationTypes } from "@geiger/notify";

// Where this app is mounted on the shared geiger.studio origin. Always present, even from local dev: every environment writes to one database.
export const APP_MOUNT = "/comms";

const conversationUrl = (d) => `${APP_MOUNT}/project/${d.projectId}/allconversations?conversation=${d.conversationId}`;

// One live notification per conversation: another message from the customer brings the same row back unread instead of stacking up.
export const conversationKey = (conversationId) => `conversation:${conversationId}`;

const perConversation = {
  category: "comment",
  icon: "MessageSquare",
  tone: "info",
  url: conversationUrl,
  groupKey: (d) => conversationKey(d.conversationId),
  dedupeKey: (d) => conversationKey(d.conversationId),
  onConflict: "replace",
};

// Every notification Comms sends, declared once; ./server.js sends them.
export const COMMS_NOTIFICATION_TYPES = defineNotificationTypes({
  "conversation.started": { ...perConversation, title: (d) => `New conversation from ${d.customer}`, body: (d) => d.excerpt },
  "conversation.replied": { ...perConversation, title: (d) => `${d.customer} replied`, body: (d) => d.excerpt },
});
