/**
 * Social Auto-Post check.
 *
 * There is no test runner in this repo, so this is the executable check for
 * posting products to social media. No database and no network: `fetch` is
 * replaced by a script of canned answers, and a request nobody scripted fails.
 *
 * Covers:
 * - captions: empty lines dropped, the price and link kept when a platform is
 *   short of room, Instagram's 30 hashtags, Threads' emoji counting, a product's
 *   own caption getting the link;
 * - every platform's requests, in order, and what its refusals mean: reconnect,
 *   wait, stop, or "this may already be live", which is never sent again;
 * - a sign-in only counts in the browser that started it, unaltered and in time;
 * - photos: one shape every platform takes, as JPEG, and no address fetched for
 *   a seller;
 * - reels: cut on the beat within both platforms' limits, music licensed for
 *   adverts only, the file sent in three steps and never published twice;
 * - app keys: a shop's own first, then the platform's, and the guide to making one;
 * - the wiring: the plan and role gates, tokens never reaching a page, posts
 *   queued after the product is saved, drafts waiting, and the scheduler apart
 *   from the SMS one.
 *
 * Run with: npm run verify:social-posting
 */
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";

process.env.NEXTAUTH_SECRET = "verify-social-posting";
process.env.NEXTAUTH_URL = "https://app.example.test";
delete process.env.STORAGE_PUBLIC_URL;

const modulePath = "../apps/web/src/modules/social-posting";
const captions = await import(`${modulePath}/social-caption`);
const platforms = await import(`${modulePath}/social-platforms`);
const schema = await import(`${modulePath}/social-posting.schema`);
const oauth = await import(`${modulePath}/social-oauth-state`);
const media = await import(`${modulePath}/social-media-files`);
const music = await import(`${modulePath}/reels/reel-music`);
const plans = await import(`${modulePath}/reels/reel-plan`);
const frames = await import(`${modulePath}/reels/reel-frames`);
const { soundFormat } = await import(`${modulePath}/reels/reel-upload`);
const { contentTypeForMediaKey } = await import("../apps/web/src/modules/media/storage");
const guides = await import(`${modulePath}/social-app-guides`);
const { SocialApiError } = await import(`${modulePath}/providers/social-http`);
const { SOCIAL_PUBLISHERS, SOCIAL_SIGN_INS } = await import(`${modulePath}/providers/registry`);
const { connectTelegram } = await import(`${modulePath}/providers/telegram`);

const { buildCaption, measureCaption, normalizeHashtags, captionPrices, countHashtags } = captions;

let failures = 0;

function check(label: string, passed: boolean, detail = "") {
  console.log(`  ${passed ? "ok  " : "FAIL"} ${label}${passed || !detail ? "" : ` — ${detail}`}`);

  if (!passed) {
    failures += 1;
  }
}

function same(label: string, actual: unknown, expected: unknown) {
  const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];

  check(label, a === e, `got ${a}, expected ${e}`);
}

const section = (title: string) => console.log(`\n=== ${title} ===`);
const read = (path: string) =>
  readFileSync(join(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");

/* A pretend internet -------------------------------------------------------- */

type Sent = { body: Record<string, unknown>; headers: Headers; method: string; url: URL };
type Answer = { body?: unknown; status?: number } | "timeout";

let answers: Array<[string, Answer]> = [];
let sent: Sent[] = [];

globalThis.fetch = (async (input: URL, init: RequestInit = {}) => {
  const raw = init.body;
  const url = new URL(input);

  sent.push({
    body:
      raw instanceof URLSearchParams
        ? Object.fromEntries(raw)
        : raw instanceof Uint8Array
          ? { bytes: raw.length }
          : raw
            ? JSON.parse(String(raw))
            : {},
    headers: new Headers(init.headers),
    method: init.method ?? "GET",
    url
  });

  const [match, answer] = answers.shift() ?? ["nothing", "timeout"];

  if (!url.href.includes(match)) {
    throw new Error(`expected a request to ${match}, got ${url.origin}${url.pathname}`);
  }

  if (answer === "timeout") {
    throw new DOMException("timed out", "TimeoutError");
  }

  return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 });
}) as typeof fetch;

// Waiting for a platform to process photos is real time nobody needs here.
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((run: () => void) => realTimeout(run, 0)) as typeof setTimeout;

function script(...next: Array<[string, Answer]>) {
  answers = next;
  sent = [];
}

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return error instanceof SocialApiError ? (error as { kind: string; message: string }) : null;
  }

  return null;
}

const app = { id: "app-id", loginConfigId: null, secret: "app-secret" };
const target = {
  app,
  credentials: { accessToken: "SECRET-TOKEN", refreshToken: "SECRET-REFRESH" },
  externalId: "42",
  username: "myshop"
};
const content = (photos: number) => ({
  altText: "Cotton Panjabi",
  caption: "New in",
  imageUrls: Array.from({ length: photos }, (_, i) => `https://app.example.test/${i}.jpg`),
  link: "https://shop.example.test/products/x",
  title: "Cotton Panjabi",
  video: null as Buffer | null
});
const reel = { ...content(0), video: Buffer.alloc(1234) };

const product = {
  description: "Soft cotton, made for hot days.",
  hashtags: "#eid #dhaka",
  link: "https://shop.example.test/products/panjabi",
  oldPrice: "",
  price: "৳1,250",
  store: "Worzen",
  title: "Cotton Panjabi"
};

{
  section("captions");
  const english = buildCaption({
    platform: "FACEBOOK",
    product,
    template: captions.CAPTION_PRESETS.en
  });

  same(
    "the ready caption, with the empty old-price line gone",
    english,
    "✨ New in: Cotton Panjabi\n\nSoft cotton, made for hot days.\n\n💰 Price: ৳1,250\n🛒 Order now: https://shop.example.test/products/panjabi\n\n#eid #dhaka"
  );
  check(
    "an old price is shown when there is one",
    buildCaption({
      platform: "FACEBOOK",
      product: { ...product, oldPrice: "৳1,500" },
      template: captions.CAPTION_PRESETS.en
    }).includes("Was: ৳1,500")
  );
  check(
    "Pinterest carries the link itself, so the caption has none",
    !buildCaption({
      platform: "PINTEREST",
      product,
      template: captions.CAPTION_PRESETS.en
    }).includes("http")
  );

  const long = { ...product, description: "খুব সুন্দর পাঞ্জাবি। ".repeat(200) };

  for (const platform of platforms.SOCIAL_PLATFORMS) {
    const { captionLimit, linkInCaption } = platforms.SOCIAL_PLATFORM_DEFINITIONS[platform];

    for (const [name, input] of [
      ["a long description", { product: long, template: captions.CAPTION_PRESETS.bn }],
      [
        "a huge custom caption",
        { custom: "🎉 অফার ".repeat(1200), product, template: captions.CAPTION_PRESETS.bn }
      ]
    ] as const) {
      const caption = buildCaption({ platform, ...input });
      const length = measureCaption(caption, platform);

      check(
        `${platform}: ${name} fits${linkInCaption ? " and keeps the link" : ""}`,
        length <= captionLimit && caption.includes(product.link) === linkInCaption,
        `${length} of ${captionLimit}`
      );
      check(
        `${platform}: …and is cut cleanly`,
        !/[\ud800-\udbff](?![\udc00-\udfff])/.test(caption)
      );
    }

    check(
      `${platform}: the price survives a long description`,
      buildCaption({ platform, product: long, template: captions.CAPTION_PRESETS.bn }).includes(
        product.price
      )
    );
  }

  same(
    "a product's own caption replaces the template and still gets the link and hashtags",
    buildCaption({
      custom: "Only 10 left!",
      platform: "FACEBOOK",
      product,
      template: captions.CAPTION_PRESETS.en
    }),
    "Only 10 left!\n\n🛒 Order now: https://shop.example.test/products/panjabi\n\n#eid #dhaka"
  );
  same(
    "…but not twice",
    buildCaption({
      custom: "See https://x.test #sale",
      platform: "FACEBOOK",
      product,
      template: captions.CAPTION_PRESETS.en
    }),
    "See https://x.test #sale"
  );
  same(
    "an unknown placeholder is left as typed",
    captions.renderCaption("{nope} {title}", product),
    "{nope} Cotton Panjabi"
  );

  const tags = Array.from({ length: 45 }, (_, i) => `#tag${i}`).join(" ");

  same(
    "Instagram never gets a 31st hashtag",
    countHashtags(
      buildCaption({ custom: tags, platform: "INSTAGRAM", product, template: "{title}" })
    ),
    30
  );
  same("Threads counts an emoji by its bytes", measureCaption("a🎉", "THREADS"), 5);
  same(
    "hashtags are tidied",
    normalizeHashtags("eid sale, #dress ##dress ঈদ_অফার!"),
    "#eid #sale #dress #ঈদ_অফার"
  );
  same(
    "options are quoted as a range",
    captionPrices({ compareAtPrice: 900, currency: "BDT", price: 1, variantPrices: [800, 500] })
      .price,
    "৳500 – ৳800"
  );
  same(
    "a lower compare-at price is not an old price",
    captionPrices({ compareAtPrice: 100, currency: "BDT", price: 200.5, variantPrices: [] }),
    { oldPrice: "", price: "৳200.50" }
  );
}

{
  section("what a seller types");
  const settings = {
    captionTemplate: "{title}",
    delayMinutes: "10",
    enabled: true,
    hashtags: "a b",
    postAs: "BOTH",
    reelMusic: "auto"
  };

  same("settings parse", schema.socialPostingSettingsSchema.parse(settings), {
    captionTemplate: "{title}",
    delayMinutes: 10,
    enabled: true,
    hashtags: "#a #b",
    postAs: "BOTH",
    reelMusic: "auto"
  });
  check(
    "a track that is not on the list is refused",
    !schema.socialPostingSettingsSchema.safeParse({ ...settings, reelMusic: "../x" }).success
  );
  check(
    "an unlisted wait is refused",
    !schema.socialPostingSettingsSchema.safeParse({ ...settings, delayMinutes: "7" }).success
  );
  check(
    "a 31st hashtag is refused",
    !schema.socialPostingSettingsSchema.safeParse({
      ...settings,
      hashtags: Array.from({ length: 31 }, (_, i) => `t${i}`).join(" ")
    }).success
  );
  const keys = { appId: " 123456 ", appSecret: "", loginConfigId: "" };

  same("an app id is trimmed", schema.socialAppSchema.parse(keys).appId, "123456");

  for (const bad of [
    { appId: "" },
    { appId: "12 34" },
    { appSecret: "a b" },
    { loginConfigId: "x" }
  ]) {
    check(
      `${JSON.stringify(bad)} is refused`,
      !schema.socialAppSchema.safeParse({ ...keys, ...bad }).success
    );
  }

  check(
    "posting is off until someone turns it on",
    !schema.DEFAULT_SOCIAL_POSTING_SETTINGS.enabled
  );

  const botToken = `123456789:${"A".repeat(35)}`;

  for (const chat of ["myshop", "@myshop", "https://t.me/myshop", "t.me/myshop"]) {
    same(
      `${chat} is @myshop`,
      schema.telegramConnectSchema.parse({ botToken, chat }).chat,
      "@myshop"
    );
  }

  same(
    "a private channel's id is kept",
    schema.telegramConnectSchema.parse({ botToken, chat: "-1001234567890" }).chat,
    "-1001234567890"
  );
  check(
    "a token that could reach another address is refused",
    !schema.telegramConnectSchema.safeParse({ botToken: "1/../../x", chat: "a" }).success
  );
}

{
  section("Facebook");
  const { publish } = SOCIAL_PUBLISHERS.FACEBOOK;

  script(
    ["/42/photos", { body: { id: "p1" } }],
    ["/42/photos", { body: { id: "p2" } }],
    ["/42/feed", { body: { id: "42_7" } }]
  );
  same("two photos become one post", await publish(target, content(2)), {
    externalId: "42_7",
    kind: "published",
    permalink: "https://www.facebook.com/42_7"
  });
  check(
    "photos are uploaded unpublished",
    sent.slice(0, 2).every((r) => r.body.published === "false")
  );
  same("…and named by the post", sent[2]?.body["attached_media[1]"], '{"media_fbid":"p2"}');
  check(
    "every request is signed with the app's secret",
    sent.every((r) => /^[0-9a-f]{64}$/.test(String(r.body.appsecret_proof)))
  );
  check(
    "the token is never in an address",
    sent.every((r) => !r.url.href.includes("SECRET"))
  );

  script(["/42/feed", { body: { id: "42_8" } }]);
  await publish(target, content(0));
  same("with no photo, the link makes the preview", sent[0]?.body.link, content(0).link);

  script(["/42/photos", "timeout"]);
  same(
    "a photo that timed out can be retried",
    (await failure(() => publish(target, content(1))))?.kind,
    "retry"
  );

  script(["/42/feed", "timeout"]);
  same(
    "a post that timed out is never sent twice",
    (await failure(() => publish(target, content(0))))?.kind,
    "ambiguous"
  );

  script(["/42/feed", { body: {}, status: 502 }]);
  same(
    "nor one the server failed on",
    (await failure(() => publish(target, content(0))))?.kind,
    "ambiguous"
  );

  for (const [code, kind] of [
    [190, "auth"],
    [200, "auth"],
    [10, "auth"],
    [32, "retry"],
    [368, "permanent"],
    [506, "permanent"],
    [1, "ambiguous"]
  ] as const) {
    script(["/42/feed", { body: { error: { code, message: "x" } }, status: 400 }]);
    same(
      `error ${code} means ${kind}`,
      (await failure(() => publish(target, content(0))))?.kind,
      kind
    );
  }

  script([
    "/42/feed",
    { body: { error: { code: 190, message: "SECRET-TOKEN is bad" } }, status: 400 }
  ]);
  check(
    "an error message carries no token",
    !(await failure(() => publish(target, content(0))))?.message.includes("SECRET")
  );
}

{
  section("Instagram");
  const { publish, resume } = SOCIAL_PUBLISHERS.INSTAGRAM;
  const ready: [string, Answer] = ["status_code", { body: { status_code: "FINISHED" } }];

  script(
    ["/42/media", { body: { id: "c1" } }],
    ready,
    ["/42/media_publish", { body: { id: "m1" } }],
    ["permalink", { body: { permalink: "https://instagram.com/p/x" } }]
  );
  same("one photo", await publish(target, content(1)), {
    externalId: "m1",
    kind: "published",
    permalink: "https://instagram.com/p/x"
  });

  script(
    ["/42/media", { body: { id: "a" } }],
    ["/42/media", { body: { id: "b" } }],
    ["/42/media", { body: { id: "parent" } }],
    ready,
    ["/42/media_publish", { body: { id: "m2" } }],
    ["permalink", "timeout"]
  );
  same(
    "a carousel, published even when its address cannot be read",
    (await publish(target, content(2))).kind,
    "published"
  );
  same(
    "its caption is on the carousel",
    [sent[0]?.body.caption, sent[2]?.body.caption],
    [undefined, "New in"]
  );
  same("its children are named", sent[2]?.body.children, "a,b");

  script(
    ["/42/media", { body: { id: "c9" } }],
    ...Array.from({ length: 4 }, (): [string, Answer] => [
      "status_code",
      { body: { status_code: "IN_PROGRESS" } }
    ])
  );
  const slow = await publish(target, content(1));

  same(
    "a slow one is resumed later, not started again",
    [slow.kind, slow.state],
    ["processing", { container: "c9" }]
  );

  script(
    ["/c9", { body: { status_code: "FINISHED" } }],
    ["/media_publish", { body: { id: "m9" } }],
    ["permalink", { body: {} }]
  );
  same("…from where it was", (await resume!(target, slow.state)).kind, "published");

  script(["/c9", { body: { status_code: "ERROR" } }]);
  same(
    "unusable photos stop it",
    (await failure(() => resume!(target, { container: "c9" })))?.kind,
    "permanent"
  );
  script();
  same(
    "no photo, no request",
    [(await failure(() => publish(target, content(0))))?.kind, sent.length],
    ["permanent", 0]
  );
}

{
  section("TikTok");
  const { publish, renew, resume } = SOCIAL_PUBLISHERS.TIKTOK;
  const ok = { code: "ok" };

  script(
    ["/content/init/", { body: { data: { publish_id: "t1" }, error: ok } }],
    ["/status/fetch/", { body: { data: { status: "SEND_TO_USER_INBOX" }, error: ok } }]
  );
  same("a product becomes a draft in the inbox", await publish(target, content(1)), {
    externalId: "t1",
    kind: "drafted"
  });
  same(
    "it is never posted for them",
    [sent[0]?.body.post_mode, "privacy_level" in (sent[0]?.body.post_info as object)],
    ["MEDIA_UPLOAD", false]
  );

  script(["/status/fetch/", { body: { data: { status: "PROCESSING_DOWNLOAD" }, error: ok } }]);
  same(
    "still downloading is not finished",
    (await resume!(target, { publishId: "t1" })).kind,
    "processing"
  );
  script([
    "/status/fetch/",
    { body: { data: { fail_reason: "photo_pull_failed", status: "FAILED" }, error: ok } }
  ]);
  same(
    "a failed download is tried again",
    (await failure(() => resume!(target, { publishId: "t1" })))?.kind,
    "retry"
  );

  // TikTok answers some refusals with HTTP 200.
  for (const [code, kind] of [
    ["access_token_invalid", "auth"],
    ["spam_risk_too_many_pending_share", "retry"],
    ["url_ownership_unverified", "permanent"]
  ] as const) {
    script(["/content/init/", { body: { error: { code } } }]);
    same(
      `${code} means ${kind}, whatever the HTTP status`,
      (await failure(() => publish(target, content(1))))?.kind,
      kind
    );
  }

  script([
    "/oauth/token/",
    { body: { access_token: "a2", expires_in: 7200, open_id: "o", refresh_token: "r2" } }
  ]);
  const renewed = await renew!(target.credentials, app);

  same("renewing keeps the new refresh token", renewed.credentials, {
    accessToken: "a2",
    refreshToken: "r2"
  });
  script(["/oauth/token/", { body: { error: "invalid_grant" } }]);
  same(
    "a dead refresh token asks for a reconnect",
    (await failure(() => renew!(target.credentials, app)))?.kind,
    "auth"
  );
}

{
  section("Threads, Pinterest and Telegram");
  const threads = SOCIAL_PUBLISHERS.THREADS;
  const done: [string, Answer] = ["status", { body: { status: "FINISHED" } }];

  script(
    ["/42/threads", { body: { id: "a" } }],
    ["/42/threads", { body: { id: "b" } }],
    done,
    done,
    ["/42/threads", { body: { id: "p" } }],
    done,
    ["/42/threads_publish", { body: { id: "t9" } }],
    ["permalink", { body: { permalink: "https://threads.com/x" } }]
  );
  same(
    "a Threads carousel waits for its photos",
    (await threads.publish(target, content(2))).permalink,
    "https://threads.com/x"
  );

  const pinterest = SOCIAL_PUBLISHERS.PINTEREST;

  script(["/v5/pins", { body: { id: "77" }, status: 201 }]);
  same(
    "a pin",
    (await pinterest.publish(target, content(1))).permalink,
    "https://www.pinterest.com/pin/77/"
  );
  same(
    "…links to the product and names its board",
    [sent[0]?.body.link, sent[0]?.body.board_id],
    [content(1).link, "42"]
  );
  script(["/v5/pins", { body: { id: "78" }, status: 201 }]);
  await pinterest.publish(target, content(3));
  same(
    "several photos make a carousel",
    (sent[0]?.body.media_source as { source_type: string }).source_type,
    "multiple_image_urls"
  );
  script(["/oauth/token", { body: { access_token: "a", expires_in: 1 } }]);
  same(
    "a refresh token Pinterest does not replace is kept",
    (await pinterest.renew!(target.credentials, app)).credentials.refreshToken,
    "SECRET-REFRESH"
  );

  const telegram = SOCIAL_PUBLISHERS.TELEGRAM;

  script([
    "/sendMediaGroup",
    { body: { ok: true, result: [{ message_id: 5 }, { message_id: 6 }] } }
  ]);
  same(
    "an album's link is its first photo",
    (await telegram.publish(target, content(2))).permalink,
    "https://t.me/myshop/5"
  );
  script(["/sendMessage", { body: { ok: true, result: { message_id: 7 } } }]);
  await telegram.publish(target, content(0));
  check("text is sent as text, not markup", !("parse_mode" in (sent[0]?.body ?? {})));
  script([
    "/sendMessage",
    { body: { error_code: 429, ok: false, parameters: { retry_after: 30 } }, status: 429 }
  ]);
  const limited = (await failure(() => telegram.publish(target, content(0)))) as {
    kind: string;
    retryAfterMs?: number;
  } | null;

  same(
    "Telegram's own wait is honoured",
    [limited?.kind, limited?.retryAfterMs],
    ["retry", 31_000]
  );

  const chat: Array<[string, Answer]> = [
    ["/getMe", { body: { ok: true, result: { id: 9 } } }],
    [
      "/getChat",
      {
        body: {
          ok: true,
          result: { id: -1001234567890, title: "My shop", type: "channel", username: "myshop" }
        }
      }
    ]
  ];
  const member = (extra: object): [string, Answer] => [
    "/getChatMember",
    { body: { ok: true, result: extra } }
  ];

  script(...chat, member({ can_post_messages: true, status: "administrator" }));
  same(
    "a channel connects by its id",
    (await connectTelegram({ botToken: "t", chat: "@myshop" })).externalId,
    "-1001234567890"
  );
  script(...chat, member({ can_post_messages: false, status: "administrator" }));
  check(
    "…only when the bot may post there",
    (await failure(() => connectTelegram({ botToken: "t", chat: "@myshop" }))) !== null
  );
}

{
  section("signing in");
  const meta = SOCIAL_SIGN_INS.meta;

  script(
    ["/oauth/access_token", { body: { access_token: "short" } }],
    ["fb_exchange_token", { body: { access_token: "long" } }],
    [
      "/me/accounts",
      {
        body: {
          data: [
            {
              access_token: "page-1",
              id: "1",
              instagram_business_account: { id: "9", username: "shop.ig" },
              name: "Shop"
            }
          ],
          paging: { cursors: { after: "c" }, next: "https://x" }
        }
      }
    ],
    [
      "after=c",
      {
        body: {
          data: [
            { access_token: "page-2", id: "2", name: "Outlet" },
            { id: "3", name: "No token" }
          ]
        }
      }
    ]
  );
  const signIn = { app, code: "c", redirectUri: "https://r" };
  const found = await meta.exchange({ ...signIn, platform: "FACEBOOK" });

  same(
    "a Facebook sign-in finds every Page, across pages of results",
    found.map((a: { externalId: string; platform: string }) => `${a.platform}:${a.externalId}`),
    ["FACEBOOK:1", "FACEBOOK:2"]
  );
  check(
    "…and asks nothing about Instagram, which its app may not have",
    sent.every((request) => !request.url.href.includes("instagram"))
  );

  script(
    ["/oauth/access_token", { body: { access_token: "short" } }],
    ["fb_exchange_token", { body: { access_token: "long" } }],
    [
      "/me/accounts",
      {
        body: {
          data: [
            {
              access_token: "page-1",
              id: "1",
              instagram_business_account: { id: "9", username: "shop.ig" },
              name: "Shop"
            },
            { access_token: "page-2", id: "2", name: "No Instagram" }
          ]
        }
      }
    ]
  );
  const linked = await meta.exchange({ ...signIn, platform: "INSTAGRAM" });

  same(
    "an Instagram one finds the linked account, with its Page's token",
    linked.map((a: { credentials: { accessToken: string }; externalId: string }) => [
      a.externalId,
      a.credentials.accessToken
    ]),
    [["9", "page-1"]]
  );
  check(
    "each asks only for its own permissions",
    !meta.scopes("FACEBOOK").some((scope: string) => scope.startsWith("instagram")) &&
      !meta.scopes("INSTAGRAM").includes("pages_manage_posts")
  );
  check(
    "both can see a Page that belongs to a business portfolio",
    ["FACEBOOK", "INSTAGRAM"].every((name) => meta.scopes(name).includes("business_management"))
  );

  script(["/oauth/access_token", { body: { error: { code: 1 } }, status: 400 }]);
  same("a badly copied secret is caught when it is saved", await meta.accepts(app), false);
  script(["/oauth/access_token", "timeout"]);
  same("…but Facebook being down is not the seller's mistake", await meta.accepts(app), true);

  for (const provider of platforms.SOCIAL_OAUTH_PROVIDERS) {
    const url = new URL(
      SOCIAL_SIGN_INS[provider].authorizeUrl({
        app,
        platform: platforms.platformsOfProvider(provider)[0],
        redirectUri: oauth.socialRedirectUri(provider),
        state: "n"
      })
    );

    check(
      `${provider}: the sign-in goes to the platform, with our state and no secret`,
      url.protocol === "https:" &&
        url.searchParams.get("state") === "n" &&
        url.searchParams.get("redirect_uri") ===
          `https://app.example.test/api/social/callback/${provider}` &&
        url.href.includes("app-id") &&
        !url.href.includes("secret")
    );
  }

  const { cookie, nonce } = oauth.createOAuthState({
    platform: "INSTAGRAM",
    provider: "meta",
    storeId: "s",
    userId: "u"
  });

  same(
    "the callback in the same browser counts",
    oauth.readOAuthState(cookie, nonce, "meta")?.storeId,
    "s"
  );
  same(
    "…and still knows which platform it was for",
    oauth.readOAuthState(cookie, nonce, "meta")?.platform,
    "INSTAGRAM"
  );
  check("without the cookie it does not", oauth.readOAuthState(undefined, nonce, "meta") === null);
  check("with another state it does not", oauth.readOAuthState(cookie, "other", "meta") === null);
  check("with no state it does not", oauth.readOAuthState(cookie, null, "meta") === null);
  check("on another platform it does not", oauth.readOAuthState(cookie, nonce, "tiktok") === null);
  check(
    "after an hour it does not",
    oauth.readOAuthState(cookie, nonce, "meta", Date.now() + 3_700_000) === null
  );

  const forged = `${Buffer.from(JSON.stringify({ expiresAt: Date.now() + 1e6, nonce, provider: "meta", storeId: "victim", userId: "u" })).toString("base64url")}.${cookie.split(".")[1]}`;

  check("nor when it names another store", oauth.readOAuthState(forged, nonce, "meta") === null);
}

{
  section("making an app of your own");
  const copied = (provider: string, name: string) =>
    guides.SOCIAL_APP_GUIDES[provider].steps.some((step: { copy?: string }) => step.copy === name);

  for (const provider of platforms.SOCIAL_OAUTH_PROVIDERS) {
    const guide = guides.SOCIAL_APP_GUIDES[provider];

    check(
      `${provider}: every step is in Bangla and English`,
      guide.steps.every(
        ({ words }: { words: { bn: string; en: string } }) =>
          /[\u0980-\u09ff]/.test(words.bn) && !/[\u0980-\u09ff]/.test(words.en)
      )
    );
    check(
      `${provider}: the same screen names are quoted in both`,
      guide.steps.every(({ words }: { words: { bn: string; en: string } }) =>
        (words.bn.match(/“[^”]+”/g) ?? []).every((name) => words.en.includes(name))
      )
    );
    check(`${provider}: hands over the redirect address`, copied(provider, "redirect"));
  }

  for (const provider of ["meta", "threads", "pinterest"]) {
    check(`${provider}: hands over a privacy policy`, copied(provider, "privacy"));
    check(
      `${provider}: Facebook is told the domain`,
      provider !== "meta" || copied(provider, "domain")
    );
  }

  check(
    "the two that can disappoint say so before the work starts",
    ["tiktok", "pinterest"].every((name) => guides.SOCIAL_APP_GUIDES[name].warning)
  );
  check(
    "TikTok's file gets the photo folder first",
    copied("tiktok", "photoFolder") &&
      guides.SOCIAL_APP_GUIDES.tiktok.steps.some((step: { upload?: true }) => step.upload)
  );
}

{
  section("reels");
  const facebook = SOCIAL_PUBLISHERS.FACEBOOK;
  const instagram = SOCIAL_PUBLISHERS.INSTAGRAM;
  const start: [string, Answer] = ["/42/video_reels", { body: { video_id: "v1" } }];
  const upload: [string, Answer] = [
    "rupload.facebook.com/video-upload/v27.0/v1",
    { body: { success: true } }
  ];
  const status = (video: string, processing = "in_progress"): [string, Answer] => [
    "/v1?",
    { body: { status: { processing_phase: { status: processing }, video_status: video } } }
  ];

  script(start, upload, status("processing"), status("ready"), [
    "/42/video_reels",
    { body: { success: true } }
  ]);
  same("Facebook: a reel is published once it is ready", await facebook.publish(target, reel), {
    externalId: "v1",
    kind: "published",
    permalink: "https://www.facebook.com/reel/v1"
  });
  same(
    "…the file goes up whole, with the token in a header and not the address",
    [
      sent[1]?.body.bytes,
      sent[1]?.headers.get("authorization"),
      sent[1]?.headers.get("file_size"),
      sent[1]?.headers.get("offset"),
      sent[1]?.url.search
    ],
    [1234, "OAuth SECRET-TOKEN", "1234", "0", ""]
  );
  same(
    "…and the last request publishes it with its caption",
    [sent[4]?.body.upload_phase, sent[4]?.body.video_state, sent[4]?.body.description],
    ["finish", "PUBLISHED", "New in"]
  );

  script(start, upload, status("processing", "error"));
  same(
    "a video Facebook cannot use is never published",
    [(await failure(() => facebook.publish(target, reel)))?.kind, sent.length],
    ["permanent", 3]
  );
  script(start, ["rupload", { body: { debug_info: { retriable: true } }, status: 400 }]);
  same(
    "a failed upload is worth another try",
    (await failure(() => facebook.publish(target, reel)))?.kind,
    "retry"
  );
  script(start, upload, status("ready"), ["/42/video_reels", "timeout"]);
  same(
    "no answer to the last request is never sent again",
    (await failure(() => facebook.publish(target, reel)))?.kind,
    "ambiguous"
  );

  script(
    ["/42/media", { body: { id: "r1" } }],
    ["rupload.facebook.com/ig-api-upload/v27.0/r1", { body: { success: true } }],
    ...Array.from({ length: 4 }, (): [string, Answer] => [
      "status_code",
      { body: { status_code: "IN_PROGRESS" } }
    ])
  );
  const slow = await instagram.publish(target, reel);

  same(
    "Instagram: a reel is uploaded, shown in the feed, and waited for",
    [sent[0]?.body.media_type, sent[0]?.body.share_to_feed, sent[1]?.body.bytes, slow.state],
    ["REELS", "true", 1234, { container: "r1", reel: "1" }]
  );
  script(["/r1", { body: { status_code: "ERROR" } }]);
  check(
    "…and a refusal speaks of the video, not the photos",
    Boolean((await failure(() => instagram.resume!(target, slow.state)))?.message.includes("video"))
  );

  same(
    "only Facebook and Instagram get one",
    platforms.SOCIAL_PLATFORMS.map((name: string) => [
      name,
      platforms.formatsFor(name, platforms.formatsOf("REEL"))[0]
    ]).filter(([, format]: string[]) => format === "REEL"),
    [
      ["FACEBOOK", "REEL"],
      ["INSTAGRAM", "REEL"]
    ]
  );

  for (const track of music.REEL_TRACKS) {
    for (let photos = 1; photos <= plans.REEL_MAX_PHOTOS + 1; photos += 1) {
      const plan = plans.planReel({ bpm: track.bpm, photoCount: photos, seed: "p" });
      const shown = new Set(plan.shots.map((shot: { photo: number }) => shot.photo));
      const offBeat = plan.cuts.some((cut: number) => {
        const beats = cut / plan.beatSeconds;

        return Math.abs(beats - Math.round(beats)) > 1e-6;
      });

      if (
        offBeat ||
        plan.totalSeconds < 8 ||
        plan.totalSeconds > 20 ||
        shown.size !== Math.min(photos, plans.REEL_MAX_PHOTOS)
      ) {
        check(`${track.id} with ${photos} photos`, false, JSON.stringify(plan));
      }
    }
  }

  check("every reel is 8 to 20 seconds, cut on the beat, with every photo in it", true);
  check(
    "each track is there, and named in the licence file",
    music.REEL_TRACKS.every(
      (track: { id: string }) =>
        readFileSync(`apps/web/public${music.reelTrackUrl(track.id)}`).length > 50_000 &&
        read("apps/web/public/reel-music/LICENSE.txt").includes(track.id)
    )
  );
  same(
    "a product keeps its track, and products differ",
    [
      music.pickReelTrack("auto", "a").id === music.pickReelTrack("auto", "a").id,
      new Set(Array.from({ length: 50 }, (_, index) => music.pickReelTrack("auto", `p${index}`).id))
        .size > 5,
      music.pickReelTrack("roof-tops", "a").id
    ],
    [true, true, "roof-tops"]
  );
  same(
    "an emoji the font cannot draw is left out",
    frames.drawable("নতুন ✨ 🧥\n পাঞ্জাবি 5"),
    "নতুন পাঞ্জাবি 5"
  );
  same(
    "only a plain colour reaches the drawing",
    [frames.accentColor('"/><x'), frames.accentColor("#FACC15"), frames.textOn("#facc15")],
    ["#6d3cf5", "#facc15", "#16161d"]
  );
  same(
    "an upload is known by its bytes, and a playlist is not music",
    [
      soundFormat(Buffer.from("ID3\x04rest of it")),
      soundFormat(Buffer.from("\0\0\0\x20ftypM4A ")),
      soundFormat(Buffer.from("RIFF1234WAVE")),
      soundFormat(Buffer.from("#EXTM3U\nhttp://169.254.169.254/"))
    ],
    ["mp3", "mov", "wav", null]
  );
  same(
    "only this module's videos and music are served",
    [
      "/uploads/stores/s/social/reel-ab.mp4",
      "/uploads/stores/s/social/music-a-b.m4a",
      "/uploads/stores/s/x.mp4",
      "/uploads/stores/s/social/other.mp4",
      "/uploads/stores/s/social/reel-ab.mp4.part"
    ].map(contentTypeForMediaKey),
    ["video/mp4", "audio/mp4", null, null, null]
  );
}

{
  section("photos");
  const origin = process.cwd();
  const folder = await mkdtemp(join(tmpdir(), "verify-social-"));

  try {
    process.chdir(folder);
    await mkdir(join(folder, "public/uploads/stores/s1"), { recursive: true });

    const photo = (width: number, height: number) =>
      sharp({ create: { background: "#cc3344", channels: 4, height, width } })
        .webp()
        .toBuffer();

    await writeFile("public/uploads/stores/s1/tall.webp", await photo(300, 900));
    await writeFile("public/uploads/stores/s1/wide.webp", await photo(900, 200));
    await writeFile("secret.txt", "no");
    script();

    const urls = await media.socialImageUrls("s1", [
      "/uploads/stores/s1/tall.webp",
      "https://app.example.test/uploads/stores/s1/wide.webp",
      "/uploads/stores/s1/missing.webp",
      "/uploads/../../secret.txt",
      "http://169.254.169.254/latest",
      "https://cdn.example.test/x.jpg"
    ]);

    same("unreadable, escaping and plain-http ones are left out", urls.length, 3);
    same(
      "one hosted elsewhere is passed on, never fetched",
      [urls[2], sent.length],
      ["https://cdn.example.test/x.jpg", 0]
    );

    for (const url of urls.slice(0, 2)) {
      const info = await sharp(
        await readFile(join(folder, "public", new URL(url).pathname))
      ).metadata();

      same(
        "a copy is a JPEG in the first photo's shape, 4:5 at the tallest",
        [info.format, info.width, info.height],
        ["jpeg", 1080, 1350]
      );
    }

    const social = "public/uploads/stores/s1/social";

    await writeFile(`${social}/reel-${"a".repeat(40)}.mp4`, "x");
    await writeFile(`${social}/reel-${"b".repeat(40)}.mp4.part`, "x");
    await writeFile(`${social}/music-1-2.m4a`, "x");
    await media.pruneSocialImages(Date.now() + 3 * 24 * 60 * 60 * 1000);
    check(
      "old copies are cleared and the seller's own photo is not",
      (await readFile("public/uploads/stores/s1/tall.webp")).length > 0 &&
        (await readFile(join(folder, "public", new URL(urls[0]).pathname)).catch(() => null)) ===
          null
    );
    same("…nor the shop's own music, while old reels are", (await readdir(social)).sort(), [
      "music-1-2.m4a"
    ]);
  } finally {
    process.chdir(origin);
    await rm(folder, { force: true, recursive: true });
  }

  check(
    "a live site can hand its photos over",
    media.canServePublicMedia("https://app.storeim.com")
  );

  for (const bad of ["http://app.storeim.com", "https://localhost:3000", "https://10.0.0.1", ""]) {
    check(`${bad || "an unset address"} cannot`, !media.canServePublicMedia(bad));
  }
}

{
  section("the wiring");
  const base = "apps/web/src/modules/social-posting";
  const repository = read(`${base}/social-posting.repository.ts`);
  const posts = read(`${base}/social-posts.service.ts`);
  const accounts = read(`${base}/social-accounts.service.ts`);
  const accountActions = read(`${base}/social-accounts.actions.ts`);
  const postActions = read(`${base}/social-posts.actions.ts`);
  const products = read("apps/web/src/modules/products/product.actions.ts");
  const connect = read("apps/web/src/app/api/social/connect/[provider]/route.ts");
  const callback = read("apps/web/src/app/api/social/callback/[provider]/route.ts");
  const instrumentation = read("apps/web/src/instrumentation.ts");
  const campaigns = read("apps/web/src/modules/campaigns/campaign-scheduler.ts");
  const body = (source: string, name: string) => {
    const start = source.indexOf(`function ${name}(`);

    return start < 0 ? "" : source.slice(start, source.indexOf("\n}\n", start));
  };

  const apps = read(`${base}/social-apps.service.ts`);
  const appActions = read("apps/web/src/modules/admin/admin-social.actions.ts");

  for (const name of ["saveSocialAppAction", "removeSocialAppAction"]) {
    check(
      `${name} asks for a platform admin first`,
      /\{\s*await requirePlatformAdmin\(\);/.test(body(appActions, name))
    );
  }

  check(
    "an app's secret is encrypted",
    apps.includes("const appSecret = encryptSecret(data.appSecret)")
  );
  check(
    "…and a page gets a hint of it, never the secret",
    body(apps, "toView").includes("secretHintFor(") &&
      !/^\s*(appSecret|secret):/m.test(body(apps, "toView"))
  );
  check(
    "a new app id signs out the accounts that used the old one, and no others",
    apps.split(".appId !== data.appId ? platformsOfProvider(provider) : []").length === 3 &&
      repository.includes("store: { socialApps: { none: { provider } } }")
  );
  check(
    "no provider reads a key from the environment",
    ["meta", "pinterest", "threads", "tiktok", "provider.types"].every(
      (name) => !read(`${base}/providers/${name}.ts`).includes("process.env")
    )
  );
  check(
    "tokens are encrypted on the way in",
    accounts.includes("credentials: sealCredentials(credentials)") &&
      accounts.includes("payload: encryptSecret(")
  );
  check(
    "the list a page reads never selects them",
    !repository
      .slice(
        repository.indexOf("const accountView"),
        repository.indexOf("satisfies Prisma.SocialAccountSelect")
      )
      .includes("credentials") &&
      !body(accounts, "listSocialAccounts").includes("credentials") &&
      !body(accounts, "listConnectOptions").includes("credentials")
  );
  check(
    "a new product is queued only after all of it is saved",
    products.indexOf("queued = await queueNewProductPosts(") >
      products.indexOf("await saveProductContentFields(")
  );
  check(
    "the API's create queues too",
    read("apps/web/src/app/api/products/route.ts").includes("queueNewProductPosts(")
  );
  check(
    "queueing re-checks the switch and the plan",
    /settings\.enabled \|\| !\(await hasPlanFeature/.test(body(posts, "queueNewProductPosts"))
  );
  check(
    "…and an account gets a product once, ever",
    posts.includes("dedupeKey: `auto:${account.id}:${input.productId}${") &&
      repository.includes("skipDuplicates: true")
  );
  check(
    "a draft waits until it is on the storefront",
    body(repository, "findDuePostIds").includes(
      'product: { status: "ACTIVE", visibility: "PUBLIC" }'
    )
  );
  check(
    "…and is read again as the storefront reads it",
    body(repository, "getProductForPosting").includes("publicProductWhere(storeId)")
  );
  const reels = read(`${base}/social-reels.service.ts`);
  const reelRoute = read("apps/web/src/app/api/social/reel/route.ts");

  check(
    "one reel is made at a time, and a post waits for its turn unclaimed",
    body(reels, "start").includes("reels.running.size > 0") &&
      /file === null\s*\? null/.test(body(posts, "buildContent"))
  );
  check(
    "a reel's photos come from our own disk",
    !/fetch\(/.test(reels) && reels.includes("photos.map(readProductImage)")
  );
  check(
    "the preview reads the signed-in store and its plan",
    reelRoute.includes("await requireStore()") &&
      reelRoute.includes('hasPlanFeature(store.id, "social_auto_post")')
  );
  check(
    "uploading music needs the plan and the seller's word that they may use it",
    /if \(upload\) \{\s*await requirePlanFeature[\s\S]*?reelMusicRights/.test(
      body(accountActions, "saveSocialPostingSettingsAction")
    )
  );
  check(
    "one post at a time for each account",
    body(repository, "findDuePostIds").includes('distinct: ["accountId"]')
  );
  check(
    "a post is claimed by the status it was read with",
    /scheduledAt: \{ lte: now \}, status: post\.status/.test(body(repository, "claimPost"))
  );
  check("sending re-checks the plan", body(posts, "send").includes('"social_auto_post"'));
  check(
    "only a refusal worth repeating is repeated",
    body(posts, "recordFailure").includes('error.kind === "retry" && attempts < MAX_ATTEMPTS')
  );
  check(
    "sending happens inside the account's lock",
    posts.includes("withAccountLock(post.accountId, () => send(")
  );

  check(
    "a shop's own app comes before the platform's",
    body(apps, "getSocialApp").includes("own ?? (await getAppRecord(provider))")
  );
  check(
    "removing the keys is never gated",
    !body(accountActions, "removeSocialAppKeysAction").includes("requirePlanFeature")
  );

  for (const name of [
    "connectTelegramAction",
    "connectChosenAccountsAction",
    "saveSocialAppKeysAction",
    "saveVerificationFileAction"
  ]) {
    check(`${name} needs the plan`, body(accountActions, name).includes("requirePlanFeature("));
  }

  check(
    "switching on needs it",
    /if \(enabled && [\s\S]*?requirePlanFeature/.test(
      body(accountActions, "saveSocialPostingSettingsAction")
    ) &&
      /if \(autoPost\) \{\s*await requirePlanFeature/.test(
        body(accountActions, "setSocialAccountAutoPostAction")
      )
  );
  check(
    "disconnecting and cancelling never do",
    !body(accountActions, "disconnectSocialAccountAction").includes("requirePlanFeature") &&
      !body(postActions, "cancelSocialPostAction").includes("requirePlanFeature")
  );
  check(
    "the sign-in needs an owner or admin, and the plan",
    connect.includes("!canManage") && connect.includes("hasPlanFeature(")
  );
  check(
    "the callback asks again who they are",
    callback.includes("store.id !== state.storeId || userId !== state.userId")
  );
  check(
    "the server's own timer starts under the campaigns' rules",
    instrumentation.indexOf("!schedulerAllowed(process.env)") <
      instrumentation.indexOf("startSocialScheduler();")
  );
  check("…and is not part of the SMS tick", !campaigns.includes("social-posting"));
}

console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`}`);
process.exit(failures === 0 ? 0 : 1);
