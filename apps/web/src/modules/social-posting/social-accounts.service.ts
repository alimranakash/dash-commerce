import { decryptSecret, encryptSecret } from "../../lib/secret-box";
import { deleteStoredMediaFile } from "../media/storage";
import type {
  ConnectableAccount,
  SocialCredentials,
  TokenLifetime
} from "./providers/provider.types";
import { SOCIAL_PUBLISHERS } from "./providers/registry";
import { SocialApiError } from "./providers/social-http";
import { connectTelegram } from "./providers/telegram";
import { OWN_MUSIC } from "./reels/reel-music";
import { saveReelMusic } from "./reels/reel-upload";
import { appForPlatform } from "./social-apps.service";
import {
  cancelQueuedAutoPosts,
  connectAccountRecords,
  createConnectSession,
  deleteAccountRecord,
  deleteConnectSession,
  findAccountsDueForRenewal,
  findConnectSession,
  getAccountWithCredentials,
  getSettingRecord,
  listAccountRecords,
  markAccountNeedsReconnect,
  postponeRenewal,
  saveRenewedCredentials,
  saveSettingRecord,
  setAccountAutoPost
} from "./social-posting.repository";
import {
  DEFAULT_SOCIAL_POSTING_SETTINGS,
  socialPostingSettingsSchema,
  telegramConnectSchema,
  type SocialPostingSettings,
  type SocialPostingSettingsInput,
  type TelegramConnectInput
} from "./social-posting.schema";
import { POST_AS_OPTIONS, type SocialPlatform } from "./social-platforms";

/** Something the seller can act on, in words written for them. */
export class SocialPostingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SocialPostingError";
  }
}

export type SocialAccountView = {
  autoPost: boolean;
  avatarUrl: string | null;
  id: string;
  name: string;
  needsReconnect: boolean;
  platform: SocialPlatform;
  statusNote: string | null;
  username: string | null;
};

export async function getSocialPostingSettings(storeId: string): Promise<SocialPostingSettings> {
  const record = await getSettingRecord(storeId);

  return record
    ? { ...record, postAs: POST_AS_OPTIONS.find((option) => option === record.postAs) ?? "BOTH" }
    : DEFAULT_SOCIAL_POSTING_SETTINGS;
}

export async function saveSocialPostingSettings(
  storeId: string,
  input: SocialPostingSettingsInput,
  /** A track just uploaded, in place of the one before. */
  music?: { data: Buffer; name: string } | undefined
) {
  const data = socialPostingSettingsSchema.parse(input);
  const before = await getSocialPostingSettings(storeId);
  let { reelMusicFile, reelMusicName } = before;

  if (music) {
    reelMusicFile = await saveReelMusic(storeId, music.data);
    reelMusicName = music.name.slice(0, 120);

    if (!reelMusicFile) {
      throw new SocialPostingError("That file could not be read. Upload an MP3, M4A or WAV.");
    }
  }

  if (data.reelMusic === OWN_MUSIC && !reelMusicFile) {
    throw new SocialPostingError("Upload your music, or choose another track.");
  }

  await saveSettingRecord(storeId, { ...data, reelMusicFile, reelMusicName });

  if (before.reelMusicFile && before.reelMusicFile !== reelMusicFile) {
    await deleteStoredMediaFile(before.reelMusicFile);
  }

  if (!data.enabled) {
    await cancelQueuedAutoPosts(storeId);
  }

  return data;
}

/** What a page may show. The tokens stay in the repository's other read. */
export async function listSocialAccounts(storeId: string): Promise<SocialAccountView[]> {
  return (await listAccountRecords(storeId)).map((account) => ({
    autoPost: account.autoPost,
    avatarUrl: account.avatarUrl,
    id: account.id,
    name: account.name,
    needsReconnect: account.status === "NEEDS_RECONNECT",
    platform: account.platform,
    statusNote: account.statusNote,
    username: account.username
  }));
}

export async function connectTelegramAccount(storeId: string, input: TelegramConnectInput) {
  const account = await connectTelegram(telegramConnectSchema.parse(input));

  await connectAccounts(storeId, [account]);

  return account.name;
}

export async function connectAccounts(storeId: string, accounts: ConnectableAccount[]) {
  await connectAccountRecords(
    storeId,
    accounts.map(({ credentials, expiresAt, ...account }) => ({
      ...account,
      credentials: sealCredentials(credentials),
      tokenExpiresAt: expiresAt
    }))
  );
}

export async function setSocialAccountAutoPost(
  storeId: string,
  accountId: string,
  autoPost: boolean
) {
  if (!(await setAccountAutoPost(storeId, accountId, autoPost))) {
    throw new SocialPostingError("That account is no longer connected.");
  }

  if (!autoPost) {
    await cancelQueuedAutoPosts(storeId, accountId);
  }
}

export async function disconnectSocialAccount(storeId: string, accountId: string) {
  if (!(await deleteAccountRecord(storeId, accountId))) {
    throw new SocialPostingError("That account is no longer connected.");
  }
}

/* The choice after a sign-in ------------------------------------------------ */

const SESSION_MS = 30 * 60 * 1000;

/** Keeps what the sign-in returned, encrypted, until the seller has picked. */
export async function holdConnectableAccounts(input: {
  accounts: ConnectableAccount[];
  storeId: string;
  userId: string;
}) {
  return (
    await createConnectSession({
      expiresAt: new Date(Date.now() + SESSION_MS),
      payload: encryptSecret(JSON.stringify(input.accounts)),
      storeId: input.storeId,
      userId: input.userId
    })
  ).id;
}

type SessionKey = { id: string; storeId: string; userId: string };

export type ConnectOption = {
  avatarUrl: string | null;
  connected: boolean;
  /** Names the choice back to the server. Never a token. */
  key: string;
  name: string;
  platform: SocialPlatform;
  username: string | null;
};

export async function listConnectOptions(session: SessionKey): Promise<ConnectOption[] | null> {
  const accounts = await readSession(session);

  if (!accounts) {
    return null;
  }

  const connected = new Set((await listAccountRecords(session.storeId)).map(optionKey));

  return accounts.map((account) => ({
    avatarUrl: account.avatarUrl,
    connected: connected.has(optionKey(account)),
    key: optionKey(account),
    name: account.name,
    platform: account.platform,
    username: account.username
  }));
}

export async function connectChosenAccounts(session: SessionKey, keys: string[]) {
  const accounts = await readSession(session);

  if (!accounts) {
    throw new SocialPostingError("That sign-in has expired. Connect again.");
  }

  // Chosen from what the platform returned, so a key posted by hand can name
  // nothing the seller did not sign in to.
  const chosen = accounts.filter((account) => keys.includes(optionKey(account)));

  if (chosen.length === 0) {
    throw new SocialPostingError("Choose at least one account.");
  }

  await connectAccounts(session.storeId, chosen);
  await deleteConnectSession(session.storeId, session.id);

  return chosen.length;
}

async function readSession(session: SessionKey): Promise<ConnectableAccount[] | null> {
  const record = await findConnectSession(session);
  const payload = decryptSecret(record?.payload);

  if (!payload) {
    return null;
  }

  return (JSON.parse(payload) as ConnectableAccount[]).map((account) => ({
    ...account,
    // Dates do not survive JSON.
    expiresAt: account.expiresAt && new Date(account.expiresAt),
    refreshDueAt: account.refreshDueAt && new Date(account.refreshDueAt)
  }));
}

function optionKey(account: { externalId: string; platform: SocialPlatform }) {
  return `${account.platform}:${account.externalId}`;
}

/* Tokens -------------------------------------------------------------------- */

const RENEW_BEFORE_MS = 10 * 60 * 1000;

/**
 * An account ready to post with, its token renewed first if it is about to run
 * out. Call it inside `withAccountLock`: TikTok and Pinterest replace the
 * refresh token when one is used, so two renewals at once would sign the
 * seller out.
 */
export async function accountForPosting(accountId: string) {
  const account = await getAccountWithCredentials(accountId);

  if (!account || account.status !== "CONNECTED") {
    return null;
  }

  const expiring =
    account.tokenExpiresAt !== null &&
    account.tokenExpiresAt.getTime() - Date.now() < RENEW_BEFORE_MS;

  return {
    ...account,
    app: await appForPlatform(account.storeId, account.platform),
    credentials: expiring ? await renewCredentials(account) : openCredentials(account.credentials)
  };
}

type StoredAccount = NonNullable<Awaited<ReturnType<typeof getAccountWithCredentials>>>;

async function renewCredentials(account: StoredAccount): Promise<SocialCredentials> {
  const credentials = openCredentials(account.credentials);
  const renew = SOCIAL_PUBLISHERS[account.platform].renew;

  if (!renew) {
    return credentials;
  }

  const renewed = await renew(credentials, await appForPlatform(account.storeId, account.platform));

  // Saved before it is used: the old refresh token is already dead.
  await saveRenewedCredentials(account, {
    credentials: sealCredentials(renewed.credentials),
    ...lifetimeColumns(renewed)
  });

  return renewed.credentials;
}

/** Keeps sign-ins alive for a shop that has not posted in a while. */
export async function renewDueAccounts(now: Date) {
  for (const { id } of await findAccountsDueForRenewal(now, 5)) {
    await withAccountLock(id, async () => {
      const account = await getAccountWithCredentials(id);

      // Another of the same sign-in's boards may have just renewed this one.
      if (!account?.refreshDueAt || account.refreshDueAt > now) {
        return;
      }

      try {
        await renewCredentials(account);
      } catch (error) {
        if (error instanceof SocialApiError && error.kind === "auth") {
          await markAccountNeedsReconnect(id, error.message);
        } else {
          console.error("[social] a token could not be renewed:", messageOf(error));
          await postponeRenewal(id, new Date(now.getTime() + 6 * 60 * 60 * 1000));
        }
      }
    });
  }
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "unknown error";
}

function lifetimeColumns(lifetime: TokenLifetime) {
  return { refreshDueAt: lifetime.refreshDueAt, tokenExpiresAt: lifetime.expiresAt };
}

function sealCredentials(credentials: SocialCredentials) {
  return encryptSecret(JSON.stringify(credentials));
}

function openCredentials(sealed: string): SocialCredentials {
  return JSON.parse(decryptSecret(sealed) ?? "{}") as SocialCredentials;
}

/**
 * One thing at a time per sign-in. On `globalThis` because the timer runs in the
 * instrumentation bundle and a seller's own click in another, each with its own
 * copy of this module. One server process runs this app, so memory is enough.
 */
const globalForLocks = globalThis as unknown as {
  dashSocialLocks?: Map<string, Promise<unknown>>;
};
const locks = (globalForLocks.dashSocialLocks ??= new Map<string, Promise<unknown>>());

export async function withAccountLock<T>(accountId: string, run: () => Promise<T>): Promise<T> {
  const account = await getAccountWithCredentials(accountId);
  const key = account
    ? `${account.storeId}:${account.platform}:${account.connectionKey}`
    : accountId;
  const previous = locks.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(run);

  locks.set(key, current);

  try {
    return await current;
  } finally {
    if (locks.get(key) === current) {
      locks.delete(key);
    }
  }
}
