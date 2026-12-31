import { NextResponse, type NextRequest } from "next/server";
import { SOCIAL_SIGN_INS } from "../../../../../modules/social-posting/providers/registry";
import {
  connectAccounts,
  holdConnectableAccounts
} from "../../../../../modules/social-posting/social-accounts.service";
import { getSocialApp } from "../../../../../modules/social-posting/social-apps.service";
import {
  readOAuthState,
  SOCIAL_OAUTH_COOKIE,
  socialAppOrigin,
  socialRedirectUri
} from "../../../../../modules/social-posting/social-oauth-state";
import { isSocialOAuthProvider } from "../../../../../modules/social-posting/social-platforms";
import { getStoreAccess } from "../../../../../modules/stores/queries";

/**
 * `GET /api/social/callback/<provider>` — where the platform sends the seller back.
 *
 * What went wrong is passed on as one of a few codes, never as the platform's
 * text: everything in this address can be written by whoever made the link.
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

  const query = request.nextUrl.searchParams;
  const state = readOAuthState(
    request.cookies.get(SOCIAL_OAUTH_COOKIE)?.value,
    query.get("state"),
    provider
  );

  if (!state) {
    return back("error=state");
  }

  // Still the same person, in the same store, still allowed to.
  const { canManage, store, userId } = await getStoreAccess();

  if (!canManage || store.id !== state.storeId || userId !== state.userId) {
    return back("error=state");
  }

  const code = query.get("code");

  if (!code) {
    return back("error=denied");
  }

  const app = await getSocialApp(store.id, provider);

  if (!app) {
    return back("error=config");
  }

  const signIn = SOCIAL_SIGN_INS[provider];

  try {
    const accounts = await signIn.exchange({
      app,
      code,
      platform: state.platform,
      redirectUri: socialRedirectUri(provider)
    });

    if (accounts.length === 0) {
      return back(
        `error=${{ INSTAGRAM: "noinstagram", PINTEREST: "noboards" }[state.platform as string] ?? "nopages"}`
      );
    }

    if (!signIn.picks) {
      await connectAccounts(store.id, accounts);

      return back(`connected=${accounts.length}`);
    }

    const session = await holdConnectableAccounts({ accounts, storeId: store.id, userId });

    return back(`session=${session}`, "/choose");
  } catch (error) {
    console.error(
      `[social] ${provider} sign-in failed:`,
      error instanceof Error ? error.message : "unknown error"
    );

    return back("error=exchange");
  }
}

function back(query: string, page = "") {
  const response = NextResponse.redirect(
    `${socialAppOrigin()}/dashboard/settings/social-posting${page}?${query}`
  );

  // Good for one callback, whatever came of it.
  response.cookies.set(SOCIAL_OAUTH_COOKIE, "", { maxAge: 0, path: "/api/social" });

  return response;
}
