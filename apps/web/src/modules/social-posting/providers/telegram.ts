import {
  asRecord,
  asRecords,
  asText,
  publishedId,
  requireText,
  SocialApiError,
  socialRequest
} from "./social-http";
import type { ConnectableAccount, SocialPublisher } from "./provider.types";

/**
 * Telegram: the seller's own bot, made an admin of their channel.
 *
 * The one platform with no app to register and nothing to be approved, so it
 * works on any deployment from the first day. The bot token is the whole
 * credential and never expires.
 */

export async function connectTelegram(input: {
  botToken: string;
  chat: string;
}): Promise<ConnectableAccount> {
  const bot = await telegram(input.botToken, "getMe", {});
  const chat = await telegram(input.botToken, "getChat", { chat_id: input.chat });
  const id = requireText(chat.id, "Telegram");
  const member = await telegram(input.botToken, "getChatMember", {
    chat_id: id,
    user_id: requireText(bot.id, "Telegram")
  });
  const isChannel = chat.type === "channel";
  const mayPost = isChannel
    ? member.status === "administrator" && member.can_post_messages === true
    : member.status === "administrator" || member.status === "member";

  if (!mayPost) {
    throw new SocialApiError(
      "permanent",
      isChannel
        ? "Your bot is not an admin of that channel yet. Add it as an admin with “Post messages” allowed."
        : "Your bot is not in that group yet. Add it, then try again."
    );
  }

  const username = asText(chat.username);

  return {
    avatarUrl: null,
    connectionKey: id,
    credentials: { accessToken: input.botToken },
    expiresAt: null,
    externalId: id,
    name: asText(chat.title) ?? username ?? "Telegram channel",
    platform: "TELEGRAM",
    refreshDueAt: null,
    username
  };
}

export const telegramPublisher: SocialPublisher = {
  async publish(target, content) {
    const token = target.credentials.accessToken;
    const chat_id = target.externalId;
    const [first, ...rest] = content.imageUrls;
    // Sent as plain text, with no parse mode, so a product called "A < B" is
    // not read as markup.
    const sent = !first
      ? await telegram(token, "sendMessage", { chat_id, text: content.caption }, true)
      : rest.length === 0
        ? await telegram(
            token,
            "sendPhoto",
            { caption: content.caption, chat_id, photo: first },
            true
          )
        : await telegram(
            token,
            "sendMediaGroup",
            {
              chat_id,
              media: content.imageUrls.map((media, index) => ({
                media,
                type: "photo",
                // Telegram shows an album's caption when only its first photo has one.
                ...(index === 0 ? { caption: content.caption } : {})
              }))
            },
            true
          );
    const externalId = publishedId(sent.message_id);

    return {
      externalId,
      kind: "published",
      permalink:
        target.username && externalId ? `https://t.me/${target.username}/${externalId}` : null
    };
  }
};

async function telegram(
  botToken: string,
  method: string,
  json: Record<string, unknown>,
  publishes = false
) {
  const { body, status } = await socialRequest({
    json,
    method: "POST",
    platform: "Telegram",
    publishes,
    url: `https://api.telegram.org/bot${botToken}/${method}`
  });

  if (body.ok === true) {
    // An album answers with a list of its messages; the first stands for it.
    return asRecord(body.result) ?? asRecords(body.result)[0] ?? {};
  }

  const code = Number(body.error_code) || status;
  const description = asText(body.description) ?? "";

  if (code === 401 || code === 404) {
    throw new SocialApiError("auth", "Telegram did not accept the bot token. Connect it again.");
  }

  if (code === 403) {
    throw new SocialApiError(
      "auth",
      "Your bot can no longer post in that channel. Make it an admin again, then reconnect."
    );
  }

  if (code === 429) {
    const seconds = Number(asRecord(body.parameters)?.retry_after);

    throw new SocialApiError(
      "retry",
      "Telegram asked us to slow down.",
      (Number.isFinite(seconds) ? seconds + 1 : 60) * 1000
    );
  }

  if (/chat not found/i.test(description)) {
    throw new SocialApiError(
      "permanent",
      "Telegram cannot find that channel. Check the @username, and that your bot has been added to it."
    );
  }

  throw new SocialApiError(
    "permanent",
    description ? `Telegram: ${description}` : "Telegram refused the post."
  );
}
