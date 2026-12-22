/**
 * The platform's own hostnames.
 *
 * Env-driven because a deployment may not run on `storeim.com`: the same build
 * has to answer on the operator's domain, and both request routing and the
 * on-demand TLS authorisation endpoint have to agree on which names are ours.
 * Defaults keep local development and the existing fixtures working unchanged.
 *
 *   PLATFORM_ROOT_DOMAIN   marketing site + the root tenant subdomains hang off it
 *   PLATFORM_APP_HOST      seller app + platform admin (defaults to app.<root>)
 */
const platformRootDomain = normalizeHostname(process.env.PLATFORM_ROOT_DOMAIN ?? "storeim.com");
const platformAppHost = normalizeHostname(
  process.env.PLATFORM_APP_HOST ?? `app.${platformRootDomain}`
);

const ROOT_HOSTS = new Set([platformRootDomain, `www.${platformRootDomain}`]);
const APP_HOSTS = new Set([platformAppHost]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
/** Subdomains the platform answers on itself, so no store may take them as a slug. */
const RESERVED_SUBDOMAINS = new Set(["admin", "api", "app", "www"]);

/**
 * The same set, for input validation: a store slug that collides with a platform
 * subdomain produces a storefront no one can reach, so it must be refused at the
 * point it is chosen rather than only at routing time.
 */
export const reservedStoreSlugs: ReadonlySet<string> = RESERVED_SUBDOMAINS;

/** The root the platform's own subdomains hang off. */
export const PLATFORM_ROOT_DOMAIN = platformRootDomain;

export function getPlatformRootDomain() {
  return platformRootDomain;
}

/**
 * The subdomain every store gets for free, e.g. `myshop.storeim.com`.
 *
 * Worth a function rather than a template literal at each call site: this string
 * is shown to sellers as the address of their own storefront, and a build that
 * answers on one root domain while telling them another is the kind of wrong
 * that only surfaces when a customer cannot reach the shop. Server-side only —
 * `PLATFORM_ROOT_DOMAIN` is not in the browser bundle, so a client component
 * takes the root domain as a prop instead.
 */
export function storeSubdomain(slug: string) {
  return `${slug}.${platformRootDomain}`;
}

/**
 * True for any hostname the platform already answers on — its root, the seller
 * app, localhost, and the whole `*.<root>` / `*.localhost` tenant space.
 *
 * A seller must never be able to register one of these as a custom domain: the
 * `StoreDomain.domain` column is globally unique, so claiming the app host would
 * let one store squat a hostname the platform routes by other rules.
 */
export function isPlatformHostname(hostname: string) {
  const normalizedHostname = normalizeHostname(hostname);

  return (
    ROOT_HOSTS.has(normalizedHostname) ||
    APP_HOSTS.has(normalizedHostname) ||
    LOCAL_HOSTS.has(normalizedHostname) ||
    normalizedHostname.endsWith(`.${platformRootDomain}`) ||
    normalizedHostname === platformRootDomain ||
    normalizedHostname.endsWith(".localhost")
  );
}

/**
 * The platform's *fixed* hostnames only — root, www, and the app host.
 *
 * Deliberately narrower than `isPlatformHostname`: it excludes the `*.<root>`
 * wildcard. Certificate issuance may only be authorised for names that certainly
 * exist, and anyone can open a TLS handshake with an invented SNI of
 * `whatever.<root>` even though no such DNS record exists. Tenant subdomains are
 * therefore checked against the database instead.
 */
export function isPlatformFixedHostname(hostname: string) {
  const normalizedHostname = normalizeHostname(hostname);

  return ROOT_HOSTS.has(normalizedHostname) || APP_HOSTS.has(normalizedHostname);
}

export type HostRoute =
  | {
      type: "marketing";
    }
  | {
      type: "seller-app";
    }
  | {
      type: "storefront";
      slug: string;
    }
  | {
      domain: string;
      type: "custom-domain";
    };

export function resolveStoreFromHost(hostname: string): HostRoute {
  const normalizedHostname = normalizeHostname(hostname);

  if (ROOT_HOSTS.has(normalizedHostname) || LOCAL_HOSTS.has(normalizedHostname)) {
    return {
      type: "marketing"
    };
  }

  if (APP_HOSTS.has(normalizedHostname)) {
    return {
      type: "seller-app"
    };
  }

  const platformSlug = getSubdomainSlug(normalizedHostname, platformRootDomain);

  if (platformSlug) {
    return {
      type: "storefront",
      slug: platformSlug
    };
  }

  const localhostSlug = getSubdomainSlug(normalizedHostname, "localhost");

  if (localhostSlug) {
    return {
      type: "storefront",
      slug: localhostSlug
    };
  }

  if (isCustomDomainCandidate(normalizedHostname)) {
    return {
      domain: normalizedHostname,
      type: "custom-domain"
    };
  }

  return {
    type: "marketing"
  };
}

/**
 * True for the second pass of the proxy's own storefront rewrite.
 *
 * `rewriteToStorefront` targets `http://localhost:3000/s/<slug>…`. Behind Caddy,
 * Next compares that against its own origin (`https://127.0.0.1:3000`), finds a
 * different one, and serves the rewrite by proxying a real request back into
 * this server. That request runs the proxy again, with `Host: localhost:3000`
 * and an `x-forwarded-host` still naming the shopper's storefront. Read through
 * `x-forwarded-host`, as the proxy reads hosts since the server-action fix, it
 * looks like a shopper asking for `/s/<slug>` on their store, which
 * `redirectAwaySlugPrefix` answers with a 308 to the bare path. The browser
 * follows it to the same URL, and every storefront loops.
 *
 * The raw `Host` is what tells the two apart: a shopper coming through Caddy
 * carries their store's hostname there, and only a request addressed to this
 * server by a loopback name carries `localhost`. Serving such a `/s/` path as
 * it stands is what the proxy did before it preferred `x-forwarded-host`. It is
 * also how the path form on `localhost:3000` has always been served.
 */
export function isStorefrontRewriteHop(hostHeader: string | null, pathname: string) {
  if (!hostHeader || (pathname !== "/s" && !pathname.startsWith("/s/"))) {
    return false;
  }

  return LOCAL_HOSTS.has(normalizeHostname(hostHeader));
}

export function normalizeHostname(hostname: string) {
  return hostname.split(":")[0]?.toLowerCase() ?? "";
}

function getSubdomainSlug(hostname: string, rootDomain: string) {
  if (!hostname.endsWith(`.${rootDomain}`)) {
    return null;
  }

  const slug = hostname.slice(0, -1 * `.${rootDomain}`.length);

  if (!slug || slug.includes(".") || RESERVED_SUBDOMAINS.has(slug)) {
    return null;
  }

  return slug;
}

function isCustomDomainCandidate(hostname: string) {
  return hostname.includes(".") && !LOCAL_HOSTS.has(hostname);
}
