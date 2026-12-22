"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import type { CompositionEvent, FormEvent, FormHTMLAttributes, ReactNode, RefObject } from "react";

/** How long typing must pause before a live form asks the server again. */
export const LIVE_QUERY_DELAY_MS = 250;

type DashboardQueryFormProps = Omit<
  FormHTMLAttributes<HTMLFormElement>,
  "action" | "method" | "onSubmit"
> & {
  actionPath: string;
  children: ReactNode;
  /**
   * Filter as the seller types instead of on submit. Typed fields wait for a
   * pause, a select applies at once, and the address is replaced rather than
   * pushed, so Back leaves the list instead of stepping through every letter.
   * The filtering itself stays on the server, over every row.
   */
  live?: boolean | undefined;
};

export function DashboardQueryForm({
  actionPath,
  children,
  live = false,
  ...props
}: DashboardQueryFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The query this form last asked for and has not yet seen land.
  const awaitedQuery = useRef<string | null>(null);

  useEffect(() => () => cancelPending(timer), []);

  // Every navigation this form started has landed or been given up.
  useEffect(() => {
    if (!isPending) {
      awaitedQuery.current = null;
    }
  }, [isPending]);

  function navigate(form: HTMLFormElement, mode: "push" | "replace") {
    cancelPending(timer);

    const query = formQuery(form);
    const href = query ? `${actionPath}?${query}` : actionPath;
    // Measured against the search still on its way, if there is one: typing a
    // letter and deleting it must cancel that search, not be skipped as "no change".
    const shown =
      awaitedQuery.current ??
      (window.location.pathname === actionPath ? window.location.search.replace(/^\?/, "") : null);

    // A trailing space or a re-picked option changes nothing the server reads.
    if (mode === "replace" && query === shown) {
      return;
    }

    awaitedQuery.current = query;
    startTransition(() => {
      if (mode === "replace") {
        router.replace(href, { scroll: false });
      } else {
        router.push(href);
      }
    });
  }

  function schedule(form: HTMLFormElement, immediate: boolean) {
    cancelPending(timer);

    if (immediate) {
      navigate(form, "replace");
    } else {
      timer.current = setTimeout(() => navigate(form, "replace"), LIVE_QUERY_DELAY_MS);
    }
  }

  return (
    <form
      {...props}
      {...(live
        ? {
            "aria-busy": isPending,
            "data-pending": isPending ? "" : undefined,
            onChange: (event: FormEvent<HTMLFormElement>) => {
              // Half-composed text is not yet what the seller means to look for.
              if ((event.nativeEvent as InputEvent).isComposing) {
                return;
              }

              schedule(event.currentTarget, appliesAtOnce(event.target));
            },
            onCompositionEnd: (event: CompositionEvent<HTMLFormElement>) =>
              schedule(event.currentTarget, false)
          }
        : {})}
      onSubmit={(event) => {
        event.preventDefault();
        navigate(event.currentTarget, live ? "replace" : "push");
      }}
      ref={formRef}
    >
      {live ? <LiveQuerySync awaitedQuery={awaitedQuery} formRef={formRef} timer={timer} /> : null}
      {children}
    </form>
  );
}

/**
 * Keeps a live form's fields saying what the list is filtered by.
 *
 * Its fields are uncontrolled, and a page re-rendered with new search params
 * keeps what was typed — which is what lets typing carry on while a search is
 * in flight. But the address can also change from outside the form: the
 * sidebar's Sales link, a "Clear filters" link, Back. Then the list is no
 * longer filtered by the box, so the box is rewritten from the address. A
 * query this form asked for itself is never written back, and neither is one
 * that lands while a later one is still on its way, so nothing the seller has
 * typed since is undone.
 */
function LiveQuerySync({
  awaitedQuery,
  formRef,
  timer
}: {
  awaitedQuery: RefObject<string | null>;
  formRef: RefObject<HTMLFormElement | null>;
  timer: RefObject<ReturnType<typeof setTimeout> | null>;
}) {
  const searchParams = useSearchParams();
  const query = searchParams.toString();

  useEffect(() => {
    const form = formRef.current;

    // Ours, or an earlier search of ours landing while a later one is on its way.
    if (awaitedQuery.current !== null) {
      if (awaitedQuery.current === query) {
        awaitedQuery.current = null;
      }

      return;
    }

    if (!form || formQuery(form) === query) {
      return;
    }

    cancelPending(timer);

    const params = new URLSearchParams(query);

    for (const element of Array.from(form.elements)) {
      if (element instanceof HTMLSelectElement && element.name) {
        element.value = params.get(element.name) ?? "";

        if (element.selectedIndex < 0) {
          element.value = "";
        }
      } else if (
        (element instanceof HTMLInputElement &&
          element.name &&
          !["button", "checkbox", "hidden", "radio", "reset", "submit"].includes(element.type)) ||
        (element instanceof HTMLTextAreaElement && element.name)
      ) {
        element.value = params.get(element.name) ?? "";
      }
    }
  }, [awaitedQuery, formRef, query, timer]);

  return null;
}

/** The query a form's fields describe, with every empty field left out. */
function formQuery(form: HTMLFormElement) {
  const params = new URLSearchParams();

  for (const [key, value] of new FormData(form).entries()) {
    const stringValue = String(value).trim();

    if (stringValue) {
      params.set(key, stringValue);
    }
  }

  return params.toString();
}

/**
 * A pick is final the moment it is made; typing, and a date being keyed in one
 * part at a time, are not.
 */
function appliesAtOnce(target: EventTarget) {
  if (target instanceof HTMLSelectElement) {
    return true;
  }

  return (
    target instanceof HTMLInputElement && (target.type === "checkbox" || target.type === "radio")
  );
}

function cancelPending(timer: { current: ReturnType<typeof setTimeout> | null }) {
  if (timer.current) {
    clearTimeout(timer.current);
    timer.current = null;
  }
}
