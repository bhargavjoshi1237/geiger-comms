"use client";

// The page a reply email links to: one conversation, opened by the token in the URL fragment, with no account and no other history.
// It trades the token for a 15-minute session and does so again when that runs out; there is no realtime here, so it re-reads on a timer.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LogoLoading } from "@geiger/ui/logo-loading";
import { formatBackAt, normalizePresence } from "@/lib/widget/presence";
import { createWidgetApi, openThreadLink } from "./api_client";
import { ThreadScreen } from "./messages_space";
import { normalizeConfig, Shell, useDocumentTheme, useTabVisible } from "./widget_app";
import { BrandMark } from "./widget_primitives";

const POLL_MS = 20_000;
const RETRY_MS = 15_000;

function subscribeHash(onChange) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function LinkedConversation() {
  const token = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => null);
  if (token === null) return <Opening />;
  // A second link opened in the same tab only changes the fragment, so it gets a fresh screen.
  return <Conversation key={token} token={token} />;
}

function Opening() {
  const theme = useDocumentTheme();
  return (
    <Shell theme={theme} page>
      <div className="gc-boot">
        <LogoLoading size={64} aria-label="Opening your conversation" />
        <p className="gc-boot__label">Opening your conversation</p>
      </div>
    </Shell>
  );
}

function Conversation({ token }) {
  const theme = useDocumentTheme();
  const tabOnScreen = useTabVisible();
  const [phase, setPhase] = useState(token ? "opening" : "expired"); // opening | ready | failed | expired
  const [conversation, setConversation] = useState(null);
  const [config, setConfig] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [epoch, setEpoch] = useState(0);
  const [syncTick, setSyncTick] = useState(0);
  const apiRef = useRef(null);
  const tokensRef = useRef(null);
  const getApi = useCallback(() => apiRef.current, []);

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    let retry = null;
    openThreadLink(token)
      .then((opened) => {
        if (!active) return;
        apiRef.current?.dispose();
        tokensRef.current = { sessionToken: opened.sessionToken, expiresIn: opened.expiresIn };
        apiRef.current = createWidgetApi({
          getTokens: () => tokensRef.current ?? {},
          onRequestReboot: () => setAttempt((n) => n + 1),
        });
        const presence = normalizePresence(opened.config);
        setConfig({ ...normalizeConfig(opened.config), teamOnline: presence.teamOnline, backAt: formatBackAt(presence.backAt) });
        setConversation(opened.conversation);
        setEpoch((n) => n + 1);
        setPhase("ready");
      })
      .catch((e) => {
        if (!active) return;
        if (e?.status === 401 || e?.status === 404) {
          setPhase("expired");
          return;
        }
        setPhase((current) => (current === "ready" ? current : "failed"));
        retry = setTimeout(() => setAttempt((n) => n + 1), RETRY_MS);
      });
    return () => {
      active = false;
      clearTimeout(retry);
    };
  }, [token, attempt]);

  useEffect(
    () => () => {
      apiRef.current?.dispose();
      apiRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (phase !== "ready" || !tabOnScreen) return undefined;
    const timer = setInterval(() => setSyncTick((n) => n + 1), POLL_MS);
    return () => clearInterval(timer);
  }, [phase, tabOnScreen]);

  const markSeen = useCallback((id) => {
    apiRef.current?.markRead(id).catch(() => {});
  }, []);

  if (phase === "opening") return <Opening />;

  if (phase === "failed" || phase === "expired") {
    const expired = phase === "expired";
    return (
      <Shell theme={theme} page>
        <div className="gc-boot" role="alert">
          <span className="gc-boot__mark" aria-hidden="true">
            <BrandMark size={24} />
          </span>
          <p>
            {expired
              ? "This link no longer works. Use the link in the newest email, or start a new chat on the website you wrote to."
              : "We couldn't open your conversation. Check your connection and try again."}
          </p>
          {expired ? null : (
            <button
              type="button"
              className="gc-btn gc-btn--outline gc-btn--sm"
              onClick={() => {
                setPhase("opening");
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </button>
          )}
        </div>
      </Shell>
    );
  }

  return (
    <Shell theme={theme} accent={config.accent} page>
      <main className="gc-panel" aria-label="Your conversation">
        <ThreadScreen
          conversationId={conversation.id}
          conversation={conversation}
          initialBody=""
          getApi={getApi}
          config={config}
          syncTick={syncTick}
          sessionKey={epoch}
          visible={tabOnScreen}
          canAttach={false}
          onSeen={markSeen}
          // An answer reopens a closed conversation, so it stops reading as closed.
          onReplied={() => setConversation((c) => ({ ...c, state: "open" }))}
        />
      </main>
    </Shell>
  );
}
