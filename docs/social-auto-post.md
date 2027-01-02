# Social Auto-Post: operator setup

Sellers use it at Settings > Social Auto-Post. A platform only lets a registered app ask its
users to sign in, so before Connect works for a platform, one of these has to exist:

- **The seller's own app.** "Set up" on the platform's card opens step-by-step instructions in
  Bangla and English and the two boxes for its keys. Nothing is needed from the operator.
- **One app for every seller**, entered by a platform admin in **Admin > Social Apps**. Sellers
  without their own app then only press Connect. This one needs the platforms' reviews below.

A seller's own app always comes first for their shop. **Telegram needs neither**: each seller
uses their own bot.

After deploying the feature to a database that already has plans, run this once, or no
plan includes it:

```bash
npm run db:backfill-plans
```

`COURIER_CREDENTIALS_KEY` (or `SECRETS_ENCRYPTION_KEY`) must be set, because account
tokens and app secrets are stored encrypted with it.

## What a seller's own app can do

| Platform             | Without any review                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| Facebook + Instagram | Posts to Pages the seller manages. The app must be published, or only the seller sees the posts.    |
| Threads              | Posts to the seller's own profile, once they add themselves as a Threads Tester.                    |
| TikTok               | Sandbox only: TikTok's guidelines refuse apps for private use. Not confirmed to work for every app. |
| Pinterest            | Trial access, where pins are visible only to the seller, until Pinterest grants Standard access.    |

Two pages exist so that sellers can finish these: `/social-app/<store slug>` is the privacy
policy and data-deletion page platforms ask for, and the .txt file TikTok uses to check who owns
the photos is uploaded on the setup page and served from the shop's own photo folder.

## Registering one app for every seller

Admin > Social Apps shows, for each platform, the steps, the permissions to request and the
redirect address to paste into the app. The address comes from `NEXTAUTH_URL` and must match
exactly. Changes work at once, with no restart. Entering a different app ID signs out every
account connected through the old one, so those sellers have to connect again.

- **Meta.** Until App Review and business verification are done, only people with a role on
  the app can connect. If the app uses Facebook Login for Business, enter its
  login configuration ID too. An Instagram account must be Business or
  Creator and linked to a Facebook Page. Personal Facebook profiles cannot be posted to.
- **TikTok.** Photos are only fetched from a domain verified in the TikTok developer portal,
  so verify the `NEXTAUTH_URL` domain (or `STORAGE_PUBLIC_URL`, if that is set). Posts arrive
  as drafts in the seller's inbox: TikTok requires the person to choose who can see each post.
- **Pinterest.** With trial access, pins are visible only to the account that made them. Ask
  for standard access.

## How posts go out

In production the web server sends what is due every minute, from its own timer beside the
campaign one. `CAMPAIGN_SCHEDULER=off` stops both, and `POST /api/cron/campaigns` runs both.
Each account gets at most one post a minute, and a draft product waits until it is Active
and Public.

```bash
journalctl -u dash-web | grep '\[scheduler\] ' | tail
```

Facebook and Instagram can also get a **reel** (`modules/social-posting/reels/`): 8 to 20 seconds
made from the product's photos, cut to music. The server makes it with ffmpeg, one at a time, using
about 20 seconds of one core and 400 MB. ffmpeg comes with `npm ci` (`ffmpeg-static`, an optional
package, so a failed download does not fail the release). If reels fail with "This server cannot
make videos yet", run `npm ci` again, or `apt install ffmpeg`, or set `FFMPEG_PATH`.

The tracks are in `apps/web/public/reel-music/`, all CC0, with their sources in `LICENSE.txt`. Only
add one whose licence allows adverts. Meta's API cannot attach a song from its own library, so a
trending song has to be added by hand in the app, on the reel the product page lets a seller download.

Reels are uploaded straight to Meta, so they also work from localhost.

Under `next dev` nothing goes out by itself; only Share now sends. Platforms download the
photos from this server, so posts with photos need the public https site and fail from
localhost with a message saying so.
