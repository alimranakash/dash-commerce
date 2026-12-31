import {
  decryptSecret,
  encryptSecret,
  isSecretEncryptionConfigured,
  secretHintFor
} from "../../lib/secret-box";
import type { SocialApp } from "./providers/provider.types";
import { SOCIAL_SIGN_INS } from "./providers/registry";
import { SocialApiError } from "./providers/social-http";
import { socialRedirectUri } from "./social-oauth-state";
import {
  platformsOfProvider,
  SOCIAL_OAUTH_PROVIDERS,
  SOCIAL_PLATFORM_DEFINITIONS,
  type SocialOAuthProvider,
  type SocialPlatform
} from "./social-platforms";
import {
  deleteAppRecord,
  deleteStoreAppRecord,
  getAppRecord,
  getStoreAppRecord,
  listAppRecords,
  listStoreAppRecords,
  saveAppRecord,
  saveStoreAppRecord,
  type AppWrite
} from "./social-posting.repository";
import { socialAppSchema, type SocialAppInput } from "./social-posting.schema";

/**
 * The app a sign-in goes through.
 *
 * No platform lets an unknown server ask its users to sign in, so somebody has
 * to register an app and copy its id and secret here. A seller does it for their
 * own shop in Settings > Social Auto-Post. A platform admin can instead do it
 * once for every shop, in Admin > Social Apps, and then a seller only presses
 * Connect. A shop's own app always comes first.
 */

export async function getSocialApp(
  storeId: string,
  provider: SocialOAuthProvider
): Promise<SocialApp | null> {
  const own = await getStoreAppRecord(storeId, provider);

  // One that cannot be read is not passed over for the platform's: the shop's
  // accounts were signed in through it, and work with no other.
  return readApp(own ?? (await getAppRecord(provider)));
}

/** What an account needs to post or renew. Null only for Telegram, which has no app. */
export async function appForPlatform(
  storeId: string,
  platform: SocialPlatform
): Promise<SocialApp | null> {
  const { label, provider } = SOCIAL_PLATFORM_DEFINITIONS[platform];

  if (provider === null) {
    return null;
  }

  const app = await getSocialApp(storeId, provider);

  if (!app) {
    throw new SocialApiError(
      "permanent",
      `${label} has no app keys. Add them in Settings > Social Auto-Post, then retry.`
    );
  }

  return app;
}

/** Whose app a shop signs in through: its own, or the platform's. */
export type SocialAppOwner = "platform" | "store";

export async function listAppOwners(
  storeId: string
): Promise<Partial<Record<SocialOAuthProvider, SocialAppOwner>>> {
  const [shared, own] = await Promise.all([listAppRecords(), listStoreAppRecords(storeId)]);
  const owners = new Map<string, SocialAppOwner | undefined>();

  for (const record of shared) {
    owners.set(record.provider, readApp(record) ? "platform" : undefined);
  }

  for (const record of own) {
    owners.set(record.provider, readApp(record) ? "store" : undefined);
  }

  return Object.fromEntries(owners);
}

export type SocialAppView = {
  appId: string;
  loginConfigId: string;
  provider: SocialOAuthProvider;
  redirectUri: string;
  scopes: string[];
  /** The secret's last characters, or null when none is saved. */
  secretHint: string | null;
};

/** For the admin page: enough to recognise a saved secret, never the secret. */
export async function listSocialAppViews(): Promise<SocialAppView[]> {
  const records = new Map((await listAppRecords()).map((record) => [record.provider, record]));

  return SOCIAL_OAUTH_PROVIDERS.map((provider) => toView(provider, records.get(provider) ?? null));
}

export async function getStoreSocialAppView(storeId: string, provider: SocialOAuthProvider) {
  return toView(provider, await getStoreAppRecord(storeId, provider));
}

function toView(provider: SocialOAuthProvider, record: AppRecord | null): SocialAppView {
  const { scopes } = SOCIAL_SIGN_INS[provider];

  return {
    appId: record?.appId ?? "",
    loginConfigId: record?.loginConfigId ?? "",
    provider,
    redirectUri: socialRedirectUri(provider),
    scopes: [...new Set(platformsOfProvider(provider).flatMap((platform) => scopes(platform)))],
    secretHint: secretHintFor(readApp(record)?.secret)
  };
}

export class SocialAppError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SocialAppError";
  }
}

export async function saveSocialApp(provider: SocialOAuthProvider, input: SocialAppInput) {
  const existing = await getAppRecord(provider);
  const data = await prepareApp(provider, input, existing);

  await saveAppRecord(
    provider,
    data,
    existing && existing.appId !== data.appId ? platformsOfProvider(provider) : []
  );
}

export async function removeSocialApp(provider: SocialOAuthProvider) {
  await deleteAppRecord(provider, platformsOfProvider(provider));
}

export async function saveStoreSocialApp(
  storeId: string,
  provider: SocialOAuthProvider,
  input: SocialAppInput
) {
  const own = await getStoreAppRecord(storeId, provider);
  const data = await prepareApp(provider, input, own);
  const previous = own ?? (await getAppRecord(provider));

  await saveStoreAppRecord(
    storeId,
    provider,
    data,
    previous && previous.appId !== data.appId ? platformsOfProvider(provider) : []
  );
}

export async function removeStoreSocialApp(storeId: string, provider: SocialOAuthProvider) {
  await deleteStoreAppRecord(storeId, provider, platformsOfProvider(provider));
}

async function prepareApp(
  provider: SocialOAuthProvider,
  input: SocialAppInput,
  existing: AppRecord | null
): Promise<AppWrite> {
  const data = socialAppSchema.parse(input);
  const loginConfigId = (provider === "meta" && data.loginConfigId) || null;

  if (!data.appSecret) {
    // A secret belongs to one app, so a new id never inherits the old one's.
    if (!existing || existing.appId !== data.appId) {
      throw new SocialAppError("Enter the app secret too.");
    }

    return { appId: data.appId, appSecret: existing.appSecret, loginConfigId };
  }

  const appSecret = encryptSecret(data.appSecret);
  const app = { id: data.appId, loginConfigId, secret: data.appSecret };

  if ((await SOCIAL_SIGN_INS[provider].accepts?.(app)) === false) {
    throw new SocialAppError(
      "Facebook does not recognise that App ID and secret. Copy both again from App settings > Basic."
    );
  }

  return { appId: data.appId, appSecret, loginConfigId };
}

type AppRecord = AppWrite & { provider: string };

/** Null too when the secret was encrypted with a key this server no longer has. */
function readApp(record: AppRecord | null): SocialApp | null {
  if (!record || !isSecretEncryptionConfigured()) {
    return null;
  }

  try {
    const secret = decryptSecret(record.appSecret);

    return secret ? { id: record.appId, loginConfigId: record.loginConfigId, secret } : null;
  } catch {
    console.error(`[social] a saved ${record.provider} app secret cannot be read`);

    return null;
  }
}
