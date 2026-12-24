"use client";

import { THEME_INIT_SCRIPT } from "../theme-mode";

/**
 * Applies the stored theme before the browser paints.
 *
 * Rendered as the first thing inside <body> so it runs while the document is
 * still being parsed: `document.documentElement` already exists, and nothing has
 * been painted yet, so a reader who chose dark never sees the white page flash
 * that would otherwise show on every full document load until React hydrates.
 *
 * Not a `next/script` - that defers, which is the one thing this must not do.
 *
 * Only the server's copy ever runs. A script element React creates in the browser
 * is never executed, and React 19 reports each one it creates as a console error
 * in development - which it does whenever it renders <body> afresh on the client
 * instead of hydrating it (a hydration error further down the page, or a browser
 * extension that edited the document). So in the browser the element is rendered
 * as a data block, `type="text/plain"`, which React creates without complaint.
 * Hydration keeps the server's element exactly as it is, already run, and
 * `suppressHydrationWarning` covers the one attribute the two passes disagree on.
 */
export function ThemeModeScript() {
  return (
    <script
      dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
      suppressHydrationWarning
      type={typeof window === "undefined" ? undefined : "text/plain"}
    />
  );
}
