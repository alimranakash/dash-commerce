import { NextResponse, type NextRequest } from "next/server";
import { hasPlanFeature } from "../../../../../modules/billing/subscription-limits";
import { SOCIAL_SIGN_INS } from "../../../../../modules/social-posting/providers/registry";
import { getSocialApp } from "../../../../../modules/social-posting/social-apps.service";
import {
  createOAuthState,
  SOCIAL_OAUTH_COOKIE,
  SOCIAL_OAUTH_MAX_AGE,
  socialAppOrigin,
  socialRedirectUri
} from "../../../../../modules/social-posting/social-oauth-state";
import {
  isSocialOAuthProvider,
  platformsOfProvider
} from "../../../../../modules/social-posting/social-platforms";
import { getStoreAccess } from "../../../../../modules/stores/queries";

/**
 * `GET /api/social/connect/<provider>?platform=<platform>` — sends an owner or
 * admin to the platform's sign-in.
 */

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  const { provider } = await context.params;

  if (!isSocialOAuthProvider(provider)) {
    return new NextResponse(null, { status: 404 });
  }

  const { canManage, store, userId } = await getStoreAccess();
  const settings = (query: string) =>
    NextResponse.redirect(`${socialAppOrigin()}/dashboard/settings/social-posting?${query}`);

  if (!canManage || !userId) {
    return settings("error=manager");
  }

  if (!(await hasPlanFeature(store.id, "social_auto_post"))) {
    return settings("locked=social_auto_post");
  }

  const app = await getSocialApp(store.id, provider);
  const platforms = platformsOfProvider(provider);
  const asked = request.nextUrl.searchParams.get("platform");
  const platform = platforms.find((name) => name === asked) ?? platforms[0];

  if (!app || !platform) {
    return settings("error=config");
  }

  const { cookie, nonce } = createOAuthState({ platform, provider, storeId: store.id, userId });
  const response = NextResponse.redirect(
    SOCIAL_SIGN_INS[provider].authorizeUrl({
      app,
      platform,
      redirectUri: socialRedirectUri(provider),
      state: nonce
    })
  );

  response.cookies.set(SOCIAL_OAUTH_COOKIE, cookie, {
    httpOnly: true,
    maxAge: SOCIAL_OAUTH_MAX_AGE,
    path: "/api/social",
    // Lax, not strict: the platform's redirect back is a navigation from its site.
    sameSite: "lax",
    secure: socialAppOrigin().startsWith("https://")
  });

  return response;
}
