/**
 * Storefront routing check.
 *
 * There is no test runner in this repo, so this is the executable check for the
 * loop that took every storefront down on 2026-12-22. It needs no database.
 *
 * `proxy.ts` rewrites `<slug>.storeim.com/…` and verified custom domains to
 * `http://localhost:3000/s/<slug>/…`. Behind Caddy, Next serves that rewrite with
 * a second request back into the same server. That request carries
 * `Host: localhost:3000` and an `x-forwarded-host` naming the shopper's store.
 * Once the proxy read hosts from `x-forwarded-host` first, the second pass took
 * the internal `/s/<slug>` path for a shopper typing the prefix, 308'd it back to
 * the bare path, and the browser followed that to the URL it had just asked for.
 *
 * Covers:
 * - the hop is recognised by its raw loopback `Host` on a `/s/` path, and only
 *   then;
 * - a shopper who types `/s/<slug>` on their store's own hostname is still sent
 *   to the clean address, on platform subdomains, custom domains and
 *   `<slug>.localhost` alike;
 * - paths that merely begin with an `s` (`/shop`, `/sale`) are not the hop;
 * - the proxy asks with the raw `Host` header, never `getRequestHost`, and asks
 *   before any storefront redirect can be reached;
 * - the rewrite target still starts with the `/s/` the predicate looks for.
 *
 * Run with: npm run verify:storefront-routing
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isStorefrontRewriteHop, resolveStoreFromHost } from "../apps/web/src/lib/host-routing";

let failures = 0;

function check(label: string, passed: boolean, detail = "") {
  if (passed) {
    console.log(`  ok   ${label}`);
    return;
  }

  failures += 1;
  console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`);
}

function section(title: string) {
  console.log(`\n=== ${title} ===`);
}

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

{
  section("the rewrite's own second request is let through");
  check("localhost:3000 on /s/<slug>", isStorefrontRewriteHop("localhost:3000", "/s/worzen"));
  check(
    "localhost:3000 on a page under /s/<slug>",
    isStorefrontRewriteHop("localhost:3000", "/s/worzen/products/hoodie")
  );
  check("127.0.0.1:3000 on /s/<slug>", isStorefrontRewriteHop("127.0.0.1:3000", "/s/worzen"));
  check("a loopback Host in capitals", isStorefrontRewriteHop("LOCALHOST:3000", "/s/worzen"));
  check("localhost with no port", isStorefrontRewriteHop("localhost", "/s/worzen"));
}

{
  section("a shopper typing the prefix is still redirected to the clean address");
  check(
    "platform subdomain",
    !isStorefrontRewriteHop("worzen.storeim.com", "/s/worzen"),
    "the 308 to the bare path must still apply"
  );
  check("custom domain", !isStorefrontRewriteHop("shop.example.com", "/s/worzen/cart"));
  check(
    "<slug>.localhost in development",
    !isStorefrontRewriteHop("worzen.localhost:3000", "/s/worzen")
  );
  check("the seller app host", !isStorefrontRewriteHop("app.storeim.com", "/s/worzen"));
  check("no Host header at all", !isStorefrontRewriteHop(null, "/s/worzen"));
  check("an empty Host header", !isStorefrontRewriteHop("", "/s/worzen"));
}

{
  section("only /s/ paths are the hop");
  check("the home page", !isStorefrontRewriteHop("localhost:3000", "/"));
  check("/shop only starts with an s", !isStorefrontRewriteHop("localhost:3000", "/shop"));
  check("/sale only starts with an s", !isStorefrontRewriteHop("localhost:3000", "/sale"));
  check("/storefront/<slug>", !isStorefrontRewriteHop("localhost:3000", "/storefront/worzen"));
  check("/dashboard", !isStorefrontRewriteHop("127.0.0.1:3000", "/dashboard/sales"));
}

{
  section("host resolution the proxy relies on is unchanged");
  const subdomain = resolveStoreFromHost("worzen.storeim.com");
  check(
    "a platform subdomain is a storefront",
    subdomain.type === "storefront" && subdomain.slug === "worzen",
    JSON.stringify(subdomain)
  );
  check("localhost:3000 is marketing", resolveStoreFromHost("localhost:3000").type === "marketing");
  check(
    "a custom domain is a custom-domain candidate",
    resolveStoreFromHost("worzen.com").type === "custom-domain"
  );
}

{
  section("proxy.ts asks the right question, early enough");
  const proxy = read("apps/web/src/proxy.ts");
  const hopCall = proxy.indexOf('isStorefrontRewriteHop(request.headers.get("host"), pathname)');

  check("the hop is decided by the raw Host header", hopCall !== -1);
  check(
    "never by getRequestHost, which prefers x-forwarded-host",
    !/isStorefrontRewriteHop\(\s*getRequestHost/.test(proxy)
  );

  const firstRedirectAway = proxy.indexOf("redirectAwaySlugPrefix(request,");
  check(
    "it is asked before any storefront redirect is reached",
    hopCall !== -1 && firstRedirectAway !== -1 && hopCall < firstRedirectAway,
    `hop at ${hopCall}, first redirectAwaySlugPrefix call at ${firstRedirectAway}`
  );

  const hopReturnsNext =
    /if \(isStorefrontRewriteHop\([^)]*\), pathname\)\) \{\s*return NextResponse\.next\(\);/.test(
      proxy
    );
  check("and it serves the hop as it stands", hopReturnsNext);

  check(
    "the rewrite target still begins with /s/",
    proxy.includes("url.pathname = `/s/${slug}"),
    "isStorefrontRewriteHop looks for /s/; change both or neither"
  );
}

console.log(
  failures === 0 ? "\nAll storefront routing checks passed." : `\n${failures} check(s) failed.`
);
process.exit(failures === 0 ? 0 : 1);
