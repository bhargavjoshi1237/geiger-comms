"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { NotificationBell, defaultNavigate } from "@geiger/notify/react";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/comms";
import { clearConversationAlert } from "@/lib/notifications/client";
import { APP_MOUNT, conversationKey } from "@/lib/notifications/types";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { openPath } from "@/lib/workspace/navigate";

function reportError(error, scope) {
  if (scope !== "realtime") toast.error(error.message);
}

// The suite notification bell (all Geiger apps) on this app's session client; customer messages arrive here live, with a chime.
export function NotificationsBell() {
  const router = useRouter();
  const { conversationId } = useWorkspaceUrl();
  const [supabase] = useState(() => (isSupabaseConfigured() ? createClient() : null));
  const openIdRef = useRef(conversationId);

  useEffect(() => {
    openIdRef.current = conversationId;
  }, [conversationId]);

  if (!supabase) return null;

  // Links inside Comms stay client-side; other suite apps load through the shared origin.
  const navigate = (url) => {
    if (url === APP_MOUNT || url.startsWith(`${APP_MOUNT}/`)) openPath(router, url.slice(APP_MOUNT.length) || "/");
    else defaultNavigate(url);
  };

  const announce = (n) => {
    // The thread is already on screen, so its alert needs no toast and shouldn't stay unread.
    const openId = openIdRef.current;
    if (openId && n.groupKey === conversationKey(openId) && document.visibilityState === "visible") {
      void clearConversationAlert(openId);
      return;
    }
    toast(n.title, {
      description: n.body || undefined,
      action: n.url ? { label: "Open", onClick: () => navigate(n.url) } : undefined,
    });
  };

  return (
    <NotificationBell
      supabase={supabase}
      app="comms"
      className="hidden sm:inline-flex"
      onReceive={announce}
      onError={reportError}
      onNavigate={navigate}
    />
  );
}
