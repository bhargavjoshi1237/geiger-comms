"use client";

// Away — the notice, the AI offered as the immediate path when one is configured, and an email-and-message form.
// Sending starts a normal conversation, so it lands in the team's inbox and the reply shows up here (spec §8 userEmailSupplied fires too).

import { useState } from "react";
import { isEmail } from "@/lib/widget/start_request";
import { useAttemptIds } from "./new_conversation";
import {
  AiBadge,
  BookOpen,
  BrandLogo,
  ChevronRight,
  CloseButton,
  Mail,
  Moon,
  Sparkles,
} from "./widget_primitives";

export function OfflineMessageView({
  getApi,
  config,
  contact,
  knownEmail,
  onAsk,
  onHelp,
  onClose,
  onSent,
  onEmailSupplied,
}) {
  const brand = config?.name || "Support";
  const assistant = config?.assistantName || "";
  const backAt = config?.backAt || "";
  const [email, setEmail] = useState(knownEmail || "");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const attemptIds = useAttemptIds();
  const canSend = Boolean(body.trim()) && (Boolean(contact) || Boolean(email.trim()));

  async function submit() {
    const api = getApi?.();
    if (!canSend || sending || !api) return;
    // A signed-in customer is already known, so only an anonymous visitor gives an address.
    const address = contact ? "" : email.trim();
    if (address && !isEmail(address)) {
      setError("That email address doesn't look right.");
      return;
    }
    setSending(true);
    setError("");
    try {
      const message = body.trim();
      const start = { subject: message.slice(0, 80), message, email: address };
      const conversation = await api.startConversation({ ...start, ...attemptIds(start) });
      if (!conversation?.id) throw new Error("create_failed");
      if (address) onEmailSupplied?.(address);
      onSent(conversation);
    } catch {
      setError("Couldn't send right now. Try again in a moment.");
      setSending(false);
    }
  }

  return (
    <>
      <header className="gc-hero gc-hero--away">
        <div className="gc-hero__bar">
          <BrandLogo name={brand} logoUrl={config?.logoUrl} />
          <span className="gc-hero__brand">{brand}</span>
          <CloseButton onClose={onClose} />
        </div>
        <div className="gc-hero__lede">
          <h1>We&rsquo;re away right now.</h1>
          <p>
            Leave a message and we&rsquo;ll reply here when we&rsquo;re back.
            {config?.officeHoursNote ? ` ${config.officeHoursNote}` : ""}
          </p>
        </div>
        <div className="gc-awaybar">
          <Moon />
          <span className="gc-awaybar__text">The team is away</span>
          {backAt ? <span className="gc-awaybar__when">Back {backAt}</span> : null}
        </div>
      </header>

      <div className="gc-away">
        {assistant && onAsk ? (
          <button type="button" className="gc-linkcard" onClick={onAsk}>
            <span className="gc-linkcard__tile" aria-hidden="true">
              <Sparkles size={16} />
            </span>
            <span className="gc-linkcard__text">
              <span className="gc-linkcard__title">
                {assistant} can help now
                <AiBadge />
              </span>
              <span className="gc-linkcard__sub">Our AI assistant answers most questions and passes the rest on.</span>
            </span>
            <ChevronRight className="gc-linkcard__chev" />
          </button>
        ) : null}

        <form
          className="gc-away__form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {contact ? null : (
            <div className="gc-field">
              <label className="gc-label" htmlFor="gc-offline-email">
                Email
              </label>
              <input
                id="gc-offline-email"
                type="email"
                autoComplete="email"
                className="gc-input"
                value={email}
                maxLength={254}
                placeholder="you@company.com"
                onChange={(e) => setEmail(e.target.value)}
              />
              <span className="gc-fieldhint">So we can still reach you if you leave this page.</span>
            </div>
          )}
          <div className="gc-field">
            <label className="gc-label" htmlFor="gc-offline-body">
              Message
            </label>
            <textarea
              id="gc-offline-body"
              className="gc-textarea gc-textarea--short"
              value={body}
              maxLength={5000}
              placeholder="What can we help with?"
              onChange={(e) => setBody(e.target.value)}
            />
          </div>
          {error ? (
            <p className="gc-formerror" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" className="gc-btn gc-btn--accent gc-btn--block" disabled={!canSend || sending}>
            <Mail />
            {sending ? "Sending…" : "Send message"}
          </button>
        </form>

        {onHelp ? (
          <button type="button" className="gc-linkcard gc-linkcard--end" onClick={onHelp}>
            <span className="gc-linkcard__tile" aria-hidden="true">
              <BookOpen />
            </span>
            <span className="gc-linkcard__text">
              <span className="gc-linkcard__title">Browse the help centre</span>
              <span className="gc-linkcard__sub">Answers are available any time.</span>
            </span>
            <ChevronRight className="gc-linkcard__chev" />
          </button>
        ) : null}
      </div>
    </>
  );
}
