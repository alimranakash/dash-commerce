# Campaign scheduler

Marketing campaigns send in batches, and something has to ask for the next batch
on a timer. **In production the web server does this itself**, every minute, so
there is nothing to set up: [instrumentation.ts](../apps/web/src/instrumentation.ts)
starts it when `dash-web` starts. It starts scheduled campaigns, advances the ones
already sending, and starts SMS automations (the due reminder among them).

Check it after a deploy:

```bash
journalctl -u dash-web | grep '\[scheduler\]' | tail
```

`sending scheduled campaigns and SMS automations every minute` means it is running.
The campaign and automation pages show a warning when nothing has run for ten
minutes.

- **It never runs in development.** `next dev` is often pointed at a database with
  a live SMS gateway, and starting it must not text customers.
- **`CAMPAIGN_SCHEDULER=off`** in `.env` switches it off, for a second server on
  the same database or one driven from outside (below).
- **What is late is not sent on its own.** An automation run more than two hours
  late is skipped, and the next one goes out on its day. A campaign more than two
  hours past its time, or stuck half-sent for a day, is paused with the reason on
  it, and the seller presses Resume or cancels it.

- **Social Auto-Post** has a timer of its own beside this one, under the same rules, and
  the endpoint below runs it too. See [docs/social-auto-post.md](../docs/social-auto-post.md).

## Driving it from outside (optional)

One endpoint runs the same tick:

```
POST /api/cron/campaigns
Authorization: Bearer $CRON_SECRET
```

It returns within about 45 seconds and does nothing when nothing is due. Running
it alongside the built-in timer is safe. It is the way to run one tick by hand on
a development machine, where it sends real SMS if a gateway is configured.

### Set the secret

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Put it in the repo-root `.env` as `CRON_SECRET=…` and restart the app. While it
is unset the endpoint (not the built-in timer) answers `503` and refuses to do anything — an
unauthenticated way to make a server send thousands of SMS is not something to
leave open by forgetting a variable.

### systemd

`/etc/systemd/system/dash-campaigns.service`:

```ini
[Unit]
Description=StoreIM campaign scheduler tick
After=network-online.target dash-web.service

[Service]
Type=oneshot
User=dash
Group=dash
EnvironmentFile=/srv/dash-commerce/.env
# --fail so a non-2xx is a unit failure and shows up in systemctl/journalctl
# rather than passing silently. --max-time is above the endpoint's own budget.
ExecStart=/usr/bin/curl --fail --silent --show-error --max-time 120 \
  -X POST http://127.0.0.1:3000/api/cron/campaigns \
  -H "Authorization: Bearer ${CRON_SECRET}"
```

`/etc/systemd/system/dash-campaigns.timer`:

```ini
[Unit]
Description=Run the StoreIM campaign scheduler every minute

[Timer]
OnBootSec=2min
OnUnitActiveSec=1min
# Ticks that pile up while the server was down collapse into one.
Persistent=false
AccuracySec=10s

[Install]
WantedBy=timers.target
```

```bash
systemctl daemon-reload
systemctl enable --now dash-campaigns.timer
systemctl list-timers dash-campaigns.timer
journalctl -u dash-campaigns -f
```

### plain cron

```cron
* * * * * curl --fail --silent --max-time 120 -X POST http://127.0.0.1:3000/api/cron/campaigns -H "Authorization: Bearer REPLACE_WITH_CRON_SECRET" >/dev/null
```

Putting the secret in a crontab line means it is readable by anyone who can read
the crontab, and it appears in process listings while curl runs. The systemd unit
above reads it from `.env` instead and is the better option where there is a
choice.

### hosted schedulers

Anything that can make an authenticated HTTP request works. `GET` is accepted as
well as `POST`, because several hosted schedulers can only issue one.

## Notes

- **Overlapping ticks are safe.** Two sweeps that meet on the same campaign claim
  different batches of it. One-message-per-recipient is held by a conditional
  claim in the database, not by arranging for only one scheduler to exist.
- **A paused campaign stays paused.** When a store exhausts its monthly SMS
  allowance mid-send, the campaign pauses with the reason on it, and the
  scheduler leaves it alone. Resuming is a decision with a cost attached, so a
  person makes it.
- **The endpoint is internal.** Reach it on `127.0.0.1`. `deploy/Caddyfile`
  already blocks `/api/domains/authorize` from the outside; add
  `/api/cron/campaigns` to that same block if the app is ever exposed directly.
- **Check an outside timer is working:** `journalctl -u dash-campaigns -n 20`, or
  look for `[scheduler] campaigns:` lines in `journalctl -u dash-web`.
