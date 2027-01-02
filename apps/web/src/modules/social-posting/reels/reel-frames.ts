import { join } from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { FRAME_SCALE, REEL_HEIGHT, REEL_WIDTH, type ReelShot } from "./reel-plan";

/**
 * The pictures a reel is made of.
 *
 * Text is drawn here and not by ffmpeg, because Bangla has to be shaped: a
 * renderer that only places letters side by side puts the vowel signs in the
 * wrong order. The font is shipped with the app, since a server has none.
 *
 * Apps draw their own buttons over the top 12% and bottom 22% of a reel, so
 * everything worth reading stays between them.
 */

export type ReelWords = {
  /** The shop's own colour, as #rrggbb. */
  accent: string;
  /** "Order now" in the language of the shop's captions. */
  callToAction: string;
  /** "-17%", or empty. */
  discount: string;
  oldPrice: string;
  price: string;
  /** The shop's address, without the https. */
  site: string;
  store: string;
  title: string;
};

const FONT_FILE = join(
  /*turbopackIgnore: true*/ process.cwd(),
  "assets",
  "reels",
  "HindSiliguri-Bold.ttf"
);
const PHOTO = { bottom: 1450, left: 60, top: 500, width: 960 };
const MIDDLE = REEL_WIDTH / 2;
/** How much nearer a `close` shot is. */
const CLOSER = 1.5;

/** One photo over a blurred copy of itself, so no photo is ever cropped to fit. */
export async function drawShot(photo: Buffer, framing: ReelShot["framing"]) {
  const scale = (value: number) => Math.round(value * FRAME_SCALE);
  const width = scale(REEL_WIDTH);
  const height = scale(REEL_HEIGHT);
  const box = { height: scale(PHOTO.bottom - PHOTO.top), width: scale(PHOTO.width) };
  const flat = await sharp(photo)
    .rotate()
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .toBuffer();
  // Blurred small and enlarged: the same look for a fraction of the work.
  const backdrop = await sharp(
    await sharp(flat).resize(135, 240, { fit: "cover" }).blur(7).toBuffer()
  )
    .resize(width, height, { fit: "fill", kernel: "cubic" })
    .modulate({ saturation: 1.25 })
    .toBuffer();
  const picture = await (
    framing === "close"
      ? sharp(
          await sharp(flat)
            .resize(Math.round(box.width * CLOSER), Math.round(box.height * CLOSER), {
              fit: "cover"
            })
            .toBuffer()
        ).extract({
          height: box.height,
          left: Math.round((box.width * (CLOSER - 1)) / 2),
          top: Math.round((box.height * (CLOSER - 1)) / 2),
          width: box.width
        })
      : sharp(flat).resize(box.width, box.height, { fit: "inside" })
  ).toBuffer({ resolveWithObject: true });
  const radius = scale(36);
  const left = Math.round((width - picture.info.width) / 2);
  const top = scale(PHOTO.top) + Math.round((box.height - picture.info.height) / 2);
  const rounded = await sharp(picture.data)
    .ensureAlpha()
    .composite([
      {
        blend: "dest-in",
        input: shape(
          picture.info.width,
          picture.info.height,
          `<rect width="100%" height="100%" rx="${radius}" fill="#fff"/>`
        )
      }
    ])
    .png()
    .toBuffer();

  return sharp(backdrop)
    .composite([
      {
        input: shape(
          width,
          height,
          `<defs><linearGradient id="g" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stop-color="#000" stop-opacity=".72"/>
            <stop offset=".3" stop-color="#000" stop-opacity=".38"/>
            <stop offset=".7" stop-color="#000" stop-opacity=".38"/>
            <stop offset="1" stop-color="#000" stop-opacity=".7"/></linearGradient>
            <filter id="b" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="${scale(22)}"/></filter></defs>
          <rect width="100%" height="100%" fill="url(#g)"/>
          <rect x="${left}" y="${top + scale(16)}" width="${picture.info.width}"
            height="${picture.info.height}" rx="${radius}" fill="#000" opacity=".5"
            filter="url(#b)"/>`
        )
      },
      { input: rounded, left, top }
    ])
    .flatten({ background: "#000000" })
    .jpeg({ chromaSubsampling: "4:4:4", quality: 92 })
    .toBuffer();
}

/** The name, price and discount, still while the photos move behind them. */
export async function drawWords(words: ReelWords) {
  const title = await drawText(words.title, { maxHeight: 200, size: 66, width: 920 });
  const price = await drawText(words.price, {
    color: textOn(words.accent),
    maxHeight: 100,
    size: 74,
    width: 860
  });
  const old = words.oldPrice
    ? await drawText(words.oldPrice, {
        color: textOn(words.accent),
        maxHeight: 60,
        size: 44,
        struck: true,
        width: 300
      })
    : null;
  const gap = old ? 26 : 0;
  const inner = price.width + gap + (old?.width ?? 0);
  const pill = { height: 128, top: PHOTO.bottom - 64, width: Math.min(1000, inner + 112) };
  const pillLeft = Math.round(MIDDLE - pill.width / 2);
  const middle = (height: number) => Math.round(pill.top + (pill.height - height) / 2);
  const layers: OverlayOptions[] = [
    {
      input: shape(
        REEL_WIDTH,
        REEL_HEIGHT,
        `<rect x="${pillLeft}" y="${pill.top + 8}" width="${pill.width}" height="${pill.height}"
          rx="64" fill="#000" opacity=".3"/>
        <rect x="${pillLeft}" y="${pill.top}" width="${pill.width}" height="${pill.height}"
          rx="64" fill="${words.accent}"/>
        ${words.discount ? `<circle cx="930" cy="540" r="88" fill="#e11d48"/>` : ""}`
      )
    },
    {
      input: title.data,
      left: Math.round(MIDDLE - title.width / 2),
      // Sits on the photo's shoulder, whether it is one line or two.
      top: PHOTO.top - 66 - title.height
    },
    { input: price.data, left: Math.round(MIDDLE - inner / 2), top: middle(price.height) }
  ];

  if (old) {
    layers.push({
      input: old.data,
      left: Math.round(MIDDLE - inner / 2) + price.width + gap,
      top: middle(old.height)
    });
  }

  if (words.discount) {
    const badge = await drawText(words.discount, { maxHeight: 80, size: 56, width: 160 });

    layers.push({
      input: badge.data,
      left: Math.round(930 - badge.width / 2),
      top: Math.round(540 - badge.height / 2)
    });
  }

  return canvas().composite(layers).png().toBuffer();
}

/** The last three seconds: whose shop this is, and where to buy. */
export async function drawEndCard(words: ReelWords, logo: Buffer | null) {
  const layers: OverlayOptions[] = [];
  let y = 520;
  const place = (image: { data: Buffer; height: number; width: number }, space: number) => {
    layers.push({ input: image.data, left: Math.round(MIDDLE - image.width / 2), top: y });
    y += image.height + space;
  };
  const mark = logo ? await drawLogo(logo) : null;

  if (mark) {
    place(mark, 48);
  }

  const onAccent = textOn(words.accent);
  const text = (value: string, size: number, maxHeight: number) =>
    drawText(value, { color: onAccent, maxHeight, size, width: 900 });

  place(await text(words.store, mark ? 64 : 104, 230), 56);
  place(await text(words.title, 50, 150), 64);
  place(await text(words.price, 96, 130), 72);

  const action = await drawText(words.callToAction, {
    color: onAccent === "#ffffff" ? words.accent : "#ffffff",
    maxHeight: 90,
    size: 60,
    width: 700
  });
  const button = { height: 132, width: action.width + 128 };

  layers.push(
    {
      input: shape(
        button.width,
        button.height,
        `<rect width="100%" height="100%" rx="66" fill="${onAccent}"/>`
      ),
      left: Math.round(MIDDLE - button.width / 2),
      top: y
    },
    {
      input: action.data,
      left: Math.round(MIDDLE - action.width / 2),
      top: Math.round(y + (button.height - action.height) / 2)
    }
  );
  y += button.height + 40;
  place(await text(words.site, 44, 60), 0);

  const card = await sharp(
    shape(
      REEL_WIDTH,
      REEL_HEIGHT,
      `<defs><linearGradient id="g" x1="0" x2=".3" y1="0" y2="1">
        <stop offset="0" stop-color="#000" stop-opacity="0"/>
        <stop offset="1" stop-color="#000" stop-opacity=".34"/></linearGradient></defs>
      <rect width="100%" height="100%" fill="${words.accent}"/>
      <rect width="100%" height="100%" fill="url(#g)"/>`
    )
  )
    .composite(layers)
    .png()
    .toBuffer();

  return sharp(card)
    .resize(Math.round(REEL_WIDTH * FRAME_SCALE), Math.round(REEL_HEIGHT * FRAME_SCALE))
    .flatten({ background: words.accent })
    .jpeg({ chromaSubsampling: "4:4:4", quality: 92 })
    .toBuffer();
}

/** On white, because that is what most logos were drawn for. */
async function drawLogo(logo: Buffer) {
  try {
    const mark = await sharp(logo, { density: 200 })
      .rotate()
      .trim()
      .resize(420, 200, { fit: "inside" })
      .png()
      .toBuffer({ resolveWithObject: true });
    const width = mark.info.width + 96;
    const height = mark.info.height + 80;
    const data = await sharp(
      shape(width, height, `<rect width="100%" height="100%" rx="36" fill="#fff"/>`)
    )
      .composite([{ input: mark.data, left: 48, top: 40 }])
      .png()
      .toBuffer();

    return { data, height, width };
  } catch {
    return null;
  }
}

/**
 * Text as a picture, made smaller until it fits and cut on a word if it still
 * does not.
 */
async function drawText(
  value: string,
  options: { color?: string; maxHeight: number; size: number; struck?: boolean; width: number }
) {
  let text = drawable(value) || " ";
  let size = options.size;

  for (;;) {
    const { data, info } = await sharp({
      text: {
        align: "centre",
        dpi: 72,
        font: `Hind Siliguri Bold ${size}`,
        fontfile: FONT_FILE,
        rgba: true,
        text:
          `<span foreground="${options.color ?? "#ffffff"}"` +
          `${options.struck ? ' strikethrough="true"' : ""}>${escapeMarkup(text)}</span>`,
        width: options.width,
        wrap: "word-char"
      }
    })
      .png()
      .toBuffer({ resolveWithObject: true });

    if (
      (info.height <= options.maxHeight && info.width <= options.width) ||
      (size <= options.size * 0.6 && text.length < 12)
    ) {
      return { data, height: info.height, width: info.width };
    }

    if (size > options.size * 0.6) {
      size = Math.round(size * 0.88);
    } else {
      const shorter = text
        .replace(/…$/, "")
        .trimEnd()
        .replace(/\s*\S+$/u, "");

      text = `${shorter || Array.from(text).slice(0, 10).join("")}…`;
    }
  }
}

/** What the font can draw. An emoji would come out as an empty box. */
export function drawable(value: string) {
  return value
    .replace(
      /\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\uFE0F|\u200D(?=\p{Extended_Pictographic})/gu,
      ""
    )
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
}

function escapeMarkup(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function shape(width: number, height: number, content: string) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${content}</svg>`
  );
}

function canvas() {
  return sharp({
    create: {
      background: { alpha: 0, b: 0, g: 0, r: 0 },
      channels: 4,
      height: REEL_HEIGHT,
      width: REEL_WIDTH
    }
  });
}

/** The shop's colour, or StoreIM's where it is not one. It goes into markup, so only a hex passes. */
export function accentColor(value: string | null | undefined) {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : "#6d3cf5";
}

/** White or near-black, whichever reads better on the colour. */
export function textOn(color: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(color.slice(at, at + 2), 16) / 255;

    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];

  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? "#16161d" : "#ffffff";
}
