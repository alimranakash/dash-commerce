"use client";

import { Sparkles, Undo2 } from "lucide-react";
import { useState } from "react";
import { useUpgradePrompt } from "../../billing/components/plan-upgrade-provider";
import { generateProductContentAction } from "../product-content.actions";
import {
  PRODUCT_CONTENT_FIELD_META,
  type ProductContentDraftContext,
  type ProductContentField,
  type ProductContentSource
} from "../product-content.schema";

const SOURCE_LABELS: Record<ProductContentSource, string> = {
  gemini: "Written by Gemini",
  openai: "Written by OpenAI",
  storeos: "Written by StoreIM AI",
  template: "Built from your product details, not written by AI"
};

/**
 * The little button that sits beside one field on the product form.
 *
 * It writes **into the field**, which is the whole difference between this and
 * the studio: there is no suggestion panel to accept, because the field is
 * right there and the seller can read or edit what appears in it. Undo puts back
 * what was there before, since a click is a cheap thing to lose an afternoon's
 * description to. The offline composer never replaces text at all: it only fills
 * a field that is empty.
 *
 * `getContext` is a callback rather than a prop because the form is being typed
 * into: the title, price, and category the AI should write from are whatever
 * they are *at the moment of the click*, not at the last render.
 *
 * Nothing is saved. The value lands in the form and is written by the form's
 * own submit, so a generated description the seller then abandons is abandoned.
 */
export function GenerateWithAiButton({
  currentValue,
  field,
  getContext,
  locked,
  onGenerated
}: {
  /** What the field holds now, so a draft can be undone. */
  currentValue: string;
  field: ProductContentField;
  getContext: () => ProductContentDraftContext | null;
  /** True when the plan does not include it: the button then offers the upgrade. */
  locked: boolean;
  onGenerated: (value: string) => void;
}) {
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ after: string; before: string } | null>(null);
  const { openUpgrade } = useUpgradePrompt();
  const label = PRODUCT_CONTENT_FIELD_META[field].label.toLowerCase();

  async function generate() {
    if (isPending) {
      return;
    }

    if (locked) {
      openUpgrade("ai_product_content");
      return;
    }

    const draft = getContext();

    if (!draft) {
      setError("Add a product title first — the AI writes from it.");
      return;
    }

    setError(null);
    setNote(null);
    setUndo(null);
    setIsPending(true);

    try {
      const result = await generateProductContentAction({ draft, fields: [field] });

      if (!result.ok) {
        if (result.locked) {
          openUpgrade("ai_product_content");
        } else {
          setError(result.error);
        }

        return;
      }

      const { composedFields, source, values, warnings } = result.draft;
      const writtenBy = composedFields.includes(field) ? "template" : source;
      const value = values[field];
      // The first warning is the reason the engine gave, when it gave one.
      const reason = warnings[0] ? ` ${warnings[0]}` : "";

      if (writtenBy === "template" && currentValue.trim()) {
        setError(`Your own text was kept.${reason}`);
        return;
      }

      if (!value) {
        setError(`Nothing came back for this field.${reason}`);
        return;
      }

      setNote(`${SOURCE_LABELS[writtenBy]}.${writtenBy === "template" ? reason : ""}`);
      setUndo({ after: value, before: currentValue });
      onGenerated(value);
    } catch {
      setError("The connection dropped before an answer came back. Try again.");
    } finally {
      setIsPending(false);
    }
  }

  return (
    <span className="generate-with-ai">
      <button
        aria-label={`Generate the ${label} with AI`}
        className="generate-with-ai-button"
        disabled={isPending}
        onClick={generate}
        type="button"
      >
        <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
        {isPending ? "Generating..." : "Generate with AI"}
      </button>
      {error ? (
        <span className="generate-with-ai-error" role="status">
          {error}
        </span>
      ) : note ? (
        <span className="generate-with-ai-source" role="status">
          {note}
        </span>
      ) : null}
      {/* Gone once the seller edits the draft, so it can never undo their typing. */}
      {undo?.before.trim() && undo.after === currentValue ? (
        <button
          aria-label={`Undo the generated ${label}`}
          className="generate-with-ai-button"
          onClick={() => {
            onGenerated(undo.before);
            setUndo(null);
            setNote(null);
          }}
          type="button"
        >
          <Undo2 aria-hidden="true" className="h-3.5 w-3.5" />
          Undo
        </button>
      ) : null}
    </span>
  );
}
