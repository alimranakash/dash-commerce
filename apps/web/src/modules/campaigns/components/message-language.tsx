"use client";

import { useRef, useState } from "react";
import { messageLanguage, type MessageLanguage } from "../campaign-language";
import { isOwnMessage, messageInLanguage } from "../campaign-ready-messages";

const LANGUAGES: Array<{ label: string; value: MessageLanguage }> = [
  { label: "বাংলা", value: "bn" },
  { label: "English", value: "en" }
];

/**
 * The message's language, for a form that owns the message box.
 *
 * What is typed decides it; the seller's pick only counts while the box has no
 * words yet. Switching keeps what was written in the other language, so going
 * back and forth never loses a message.
 */
export function useMessageLanguage(body: string, setBody: (body: string) => void) {
  const [picked, setPicked] = useState<MessageLanguage>("en");
  const drafts = useRef<Partial<Record<MessageLanguage, string>>>({});
  const current = messageLanguage(body) ?? picked;

  function select(target: MessageLanguage) {
    if (target === current) {
      return;
    }

    drafts.current[current] = body;
    setPicked(target);
    setBody(drafts.current[target] || messageInLanguage(body, target));
  }

  /**
   * Starts over from a chosen message. What was kept in the other language
   * belonged to the message before it, so it goes too: switching from here must
   * show this message's translation, not the last one's.
   */
  function startFrom(text: string) {
    drafts.current = {};
    setPicked(current);
    setBody(text);
  }

  /** Whether the language not on screen holds words the seller wrote. */
  function hasHiddenOwnMessage() {
    return isOwnMessage(drafts.current[current === "bn" ? "en" : "bn"] ?? "");
  }

  return { current, hasHiddenOwnMessage, select, startFrom };
}

export function MessageLanguagePicker({
  language
}: {
  language: ReturnType<typeof useMessageLanguage>;
}) {
  return (
    <div className="grid gap-2">
      <span className="text-sm font-medium text-[#292a34]" id="message-language-label">
        Message language
      </span>
      <div aria-labelledby="message-language-label" className="flex flex-wrap gap-2" role="group">
        {LANGUAGES.map((option) => {
          const active = language.current === option.value;

          return (
            <button
              aria-pressed={active}
              className={`h-10 min-w-24 rounded-lg border px-4 text-sm font-medium transition ${active ? "border-[#7c3aed] bg-[#f7f3ff] text-[#5b31db]" : "border-[#e5e3f1] bg-white text-[#30313d] hover:bg-[#fafaff]"}`}
              key={option.value}
              onClick={() => language.select(option.value)}
              type="button"
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <span className="text-xs text-[#85869a]">
        {language.current === "bn"
          ? "Amounts are written as ১,২৫০ টাকা. One SMS holds 70 Bangla characters, so it can cost more than English."
          : "Amounts are written as BDT 1,250. One SMS holds 160 English characters."}
      </span>
    </div>
  );
}
