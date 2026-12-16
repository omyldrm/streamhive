# StreamHive

**One platform for streams, donations and supporters.**
Go live from your phone or browser with no OBS and no powerful PC. Viewers watch, chat, donate and support streamers monthly without leaving the stream.

Team 2 · KdG · Problem statement dated 05.11.2026

---

## How StreamHive answers the problem statement

| Problem (from the problem statement) | What StreamHive does |
| --- | --- |
| Beginners must install and configure OBS | **Go live in the browser.** Open *Go live*, tap *Use camera* or *Share screen*, add a title, press *Go live*. Nothing to install. |
| Streaming needs a powerful computer | Works on a **phone** or a basic laptop. The browser encodes the video in hardware. You can switch between front and back cameras. |
| Donations live on external services | **Built-in donations** with preset or custom amounts and a message. A fee breakdown (8% commission, payment processing included) is shown before paying. The donation appears as an on-stream alert and in chat. |
| No regular, predictable support | **Monthly supporter tiers** (Bronze €2.99 / Silver €4.99 / Gold €9.99). Supporters get chat badges and a place on the supporter wall. Cancel any time and keep the perks until the paid month ends. Tier changes take effect at the next renewal, so nobody is double-charged. |
| Community spread over different sites | Each channel has **live chat**, a **community wall** and a **supporter wall** in the same place. |
| Viewers follow several streamers | **Follow** channels, get a **live notification** when they go live, and use the *Following* page with live channels on top. |
| Payments must be simple, safe and transparent | All amounts are in euro cents. The 8% commission (business model target 8–10%, below external donation services) is shown up front. Every viewer has a receipt and payment history (*My support*), and every streamer has an earnings dashboard. |

## Features

- **Studio** (`#/live`): camera or screen share (mic and tab/system audio are mixed), camera flip, mute and video toggles, live timer, viewer count, earnings for the current stream, live chat, donation/subscription alerts. Thumbnails are captured automatically for the browse page.
- **Watch page** (`#/c/<username>`): low-latency video, a "tap to unmute" control, full screen, alerts overlay, chat, Follow / Subscribe / Donate, About / Community / Supporters tabs.
- **Browse**: live streams sorted by viewers, category filters, channel search.
- **Creator dashboard**: net/gross earnings, fees, this month's earnings, expected monthly income from supporters, top supporters, recent support, past streams with peak viewers.
- **My support**: active subscriptions (cancel/resume), total given, monthly commitment, full payment history with receipts.
- **Accounts**: sign up / log in (scrypt-hashed passwords, 30-day sessions), profile and bio settings.
- **Public pages**: landing page (`#/`, `#/about`) built around the hive metaphor (Hive = stream, Bees = viewers, Honey = donations, Flowers = regular support), Pricing with a fee calculator and the planned Viewer/Streamer Premium, Help center with a contact form, Community guidelines, Advertise & sponsor, Terms of use and Privacy policy (drafts), and a site-wide footer.
- **Hive Pro** (€19.99/month, "Streamer Premium" in the business model): HD streaming up to 1080p with a higher bitrate, a 6% fee instead of 8%, a PRO badge, boosted placement in Rising channels, Pro analytics in the dashboard, priority support and no ads (the Pro member watches and browses without ads or sponsored messages). Stream recordings and custom alerts/emotes are shown as "coming soon". Cancel anytime; perks last until the end of the paid month.
- **Simulcast to Twitch, YouTube and TikTok**: link the platforms in Settings with their stream keys, tick where to go live in the studio, and StreamHive pushes the same stream to all of them at once, with a live/failed status per platform. Needs ffmpeg on the server (see below).
- **Screen sharing with a camera bubble**: share a window, tab or your whole screen (with tab/system audio mixed with your mic), and turn on a camera bubble that viewers see in the corner. The bubble is sent as a separate small video, so it keeps working while you're in another window; a WebRTC data channel tells viewers when it's on. "Stop sharing" switches back to the camera without dropping viewers.
- **Donate while a streamer is offline**: from the offline channel screen, the Donate button or the 💛 button on Following cards. The donation is tagged "while offline"; when the streamer next goes live they get a summary ("While you were offline, N donations came in") and the messages appear in their chat so they can say thanks.
- **AutoMod, AI chat moderation**: every chat message, donation message and community post is checked by AI (a free local model through Ollama, or Claude) for racist and hateful abuse, harassment, sexual harassment, threats, encouraging self-harm, doxxing and scams before others see it. Streamers pick how strict it is, review what it blocked on the **🛡️ Chat moderation** page (`#/moderation`), approve false positives, and time out or ban people. See below.
- **Light and dark theme** with a toggle in the header (remembered per browser, defaults to the device setting).
- **Growth and safety**: a Share button for channel links (social media), confidential Report on every channel, a support/feedback/advertising contact form (stored in `data/db.json` under `feedback`), and self-service account deletion.
- Mobile-first layout with a bottom navigation bar on phones. It can be installed as a web app (manifest included).

## Run it

Requires **Node.js 18 or newer**. There are no dependencies to install.

```bash
npm start
# → StreamHive is running at http://localhost:3000
```

Open <http://localhost:3000>, create an account and press **Go live**.
To watch your own stream, open the channel in a **second browser or a private window** and log in with a different account (or watch anonymously).

### Testing on a phone

Browsers only allow camera access on **HTTPS** (or `localhost`). To go live from a phone on your network, use one of these options:

- **HTTPS directly:** create a certificate (for example with [mkcert](https://github.com/FiloSottile/mkcert)) and start with

  ```bash
  SSL_KEY=key.pem SSL_CERT=cert.pem npm start
  ```

- **Tunnel:** expose port 3000 over HTTPS with a tunnel service such as `cloudflared tunnel --url http://localhost:3000`.

Watching does not need HTTPS. Only going live does.

### Configuration (environment variables)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATA_DIR` | `./data` | Where `db.json` is stored |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | none | Store data in Supabase instead of `db.json` (see below). `SUPABASE_SERVICE_ROLE_KEY` also works. |
| `SSL_KEY`, `SSL_CERT` | none | Serve over HTTPS |
| `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` | none | TURN relay for viewers behind strict firewalls (comma-separate multiple URLs) |
| `AI_MODERATION` | on | Set to `off` to switch AutoMod off for the whole server |
| `AI_MODERATION_PROVIDER` | automatic | `ollama` (free local model) or `claude`. Automatic: Claude when Claude credentials are set, otherwise Ollama |
| `OLLAMA_URL`, `OLLAMA_MODEL` | `http://127.0.0.1:11434`, `qwen2.5:7b` | Where Ollama runs and which model AutoMod uses |
| `ANTHROPIC_API_KEY` | none | Claude credentials, only for the Claude provider (or sign in with `ant auth login` instead) |
| `AI_MODERATION_MODEL` | `claude-opus-5-5` | The Claude model AutoMod uses |
| `AUTOMOD_WAIT_MS` | `4000` | Longest a message waits for its AI check before it is shown anyway (and removed later if it was abusive) |

You can put these in a `.env` file next to `server.js` (copy `.env.example`). `.env` is ignored by Git.

### Simulcasting to Twitch, YouTube and TikTok

StreamHive can go live on other platforms at the same time. It works like OBS: each platform gives you an RTMP **server URL** and a **stream key**, and StreamHive pushes your stream there.

1. **Install ffmpeg** on the machine that runs the server (it does the encoding and sending):
   - Windows: `winget install Gyan.FFmpeg`, then open a **new** terminal.
   - macOS: `brew install ffmpeg` · Linux: `sudo apt install ffmpeg`.
   - Not on your PATH? Set `FFMPEG_PATH` in `.env` to the full path of `ffmpeg.exe`.
2. Start StreamHive. The console shows `Simulcast: ready (ffmpeg version …)`. Without ffmpeg it says `Simulcast: off` and the studio explains why.
3. In **Settings → Connected platforms**, paste your stream key for Twitch, YouTube and/or TikTok. The page explains where to find each key. Keys are stored on the server and are only ever shown masked (`••••abcd`).
4. In the studio, tick the platforms under **📡 Simulcast** and press **Go live**. Each platform shows *Connecting…*, *● Live* or *✕ Failed* with the reason. If one platform fails (wrong key, for example), the others keep going.

How it works: the studio records its outgoing stream in the browser (MediaRecorder) and uploads it in 1-second pieces to `/api/restream/chunk`. `restream.js` pipes them into ffmpeg, which encodes once to H.264/AAC (720p, or 1080p for Hive Pro) with a keyframe every 2 seconds, and sends it to every chosen platform using ffmpeg's `tee` output. Switching between camera and screen restarts the recording, which gives a 1–2 second gap on the other platforms. Your StreamHive viewers keep watching over WebRTC as before.

Good to know:

- **Bandwidth:** the server uploads the stream once per platform (about 3 Mbit/s each, 6 Mbit/s with Hive Pro HD). On a home connection, simulcast to two platforms at most.
- **TikTok** only gives stream keys to accounts with LIVE access, and often creates a new key for every stream: paste the new key in Settings before going live.
- **YouTube** can take up to 24 hours to enable live streaming for a channel the first time.
- **Titles and chat** are not synced: set the title on each platform yourself, and chat on Twitch/YouTube/TikTok stays on those platforms.
- **Supabase:** stream keys are saved in the `destinations` column of `users`. If you created your tables before this feature, run `supabase/schema.sql` again (it adds the column safely).
- **Later:** "Connect with Twitch/YouTube" buttons (OAuth) could fetch stream keys automatically and sync titles. That needs a developer app registered with each platform.

### Total viewers across platforms

While you simulcast, the studio shows **Total viewers right now** with a breakdown per platform (StreamHive, Twitch, YouTube, TikTok) and a bar showing each platform's share. The player bar shows the same total. Before going live, you choose in the studio's **📡 Simulcast** panel where the stream goes; the choice is shown next to the Go live button ("Goes live on: StreamHive · Twitch · YouTube") and remembered for next time.

The numbers come from each platform's official API (`platform-stats.js`, refreshed about every 15–20 seconds):

- **StreamHive:** always live, no setup.
- **Twitch:** register a free app at [dev.twitch.tv/console](https://dev.twitch.tv/console) (**Register Your Application**, OAuth redirect `http://localhost`, category *Website Integration*). Put the **Client ID** and a new **Client Secret** in `.env` as `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`. In **Settings → Connected platforms**, fill in your **Twitch username**.
- **YouTube:** in [Google Cloud Console](https://console.cloud.google.com), create a project, enable **YouTube Data API v3**, and create an **API key** (**Credentials → Create credentials → API key**). Put it in `.env` as `YOUTUBE_API_KEY`, and fill in your **YouTube channel** (`@handle`) in Settings. Finding the live video uses part of the free daily quota, so StreamHive looks it up once and then only reads the viewer count. A count can take a minute to appear after you go live, and shows "count hidden" if you hide it on YouTube.
- **TikTok:** TikTok has no public API for live viewer counts, so it shows "—". Check the TikTok app for those.

Platforms that can't be counted (not set up, failed, or TikTok) show "—" and are left out of the total; the card then says "some can't be counted".

### AutoMod: AI chat moderation

AutoMod (`automod.js`) sends each chat message, donation message and community post to an AI model, together with the last few chat messages for context, and gets back a verdict: a severity (`none`, `low`, `medium`, `high`) and the categories it breaks (racial or hateful abuse, harassment, sexual harassment, threats, encouraging self-harm, personal information, spam/scams). Friendly banter and gaming trash talk are not flagged.

What happens to a blocked message:

- **Chat and posts** are held back: the sender gets a polite error, and the message lands in the streamer's moderation log.
- **Donations** always go through (no lost money), but an abusive message is hidden from the stream.
- **Timeouts**: high-severity abuse gives a 10-minute timeout from that chat. A second blocked message within 24 hours gives 5 minutes, a third or more gives 30 minutes.
- **Slow checks**: if the AI takes longer than `AUTOMOD_WAIT_MS` (4 s), the message is shown and then removed ("🛡️ A message was removed by AutoMod") if it turns out to be abusive.
- **If the AI is unreachable**, messages go through (so chat never stops). The streamer's own messages are never checked.

Streamers control it on **🛡️ Chat moderation** (account menu, dashboard and studio): on/off, strictness (**Relaxed** blocks only severe abuse, **Balanced** also blocks clear insults and harassment, **Strict** also blocks mild insults), a moderation log with blurred message text (click to show), **Approve** (publishes the message and removes the strike), **Keep blocked**, **Timeout** and **Ban**, and a list of current timeouts and bans. They also get a live notification while streaming.

**Setup (free, no account):** by default AutoMod runs a free, open AI model on your own computer with [Ollama](https://ollama.com). Messages never leave the machine and nothing is billed.

1. Install Ollama: download it from [ollama.com/download](https://ollama.com/download), or run `winget install Ollama.Ollama` on Windows. It starts in the background by itself.
2. Download the model once (about 5 GB): `ollama pull qwen2.5:7b`
3. Start StreamHive. The console shows `AutoMod: on (Ollama, local: qwen2.5:7b)`. If Ollama isn't running yet, AutoMod is off, the moderation page explains how to fix it, and it turns on by itself within 30 seconds once Ollama runs.

`qwen2.5:7b` is a good fit for a laptop with 16 GB of RAM or a gaming GPU and understands Dutch, French and English. On a slower PC, try `OLLAMA_MODEL=qwen2.5:3b` (faster, a bit less accurate). The first check after starting takes a few seconds while the model loads; after that a check takes well under a second on a GPU.

**Optional: Claude instead.** For the most accurate moderation you can use Claude (Anthropic's AI, billed per use) with a [Claude Console](https://platform.claude.com) account: run `ant auth login`, or put a key from platform.claude.com/settings/keys in `.env` as `ANTHROPIC_API_KEY=...`. When Claude credentials are set, AutoMod uses Claude automatically (force a choice with `AI_MODERATION_PROVIDER=ollama` or `claude`). It uses `claude-opus-5-5` at low effort (change it with `AI_MODERATION_MODEL`) with server-side refusal fallbacks: if the model declines a message, the API retries it on a fallback model, and if that also declines, the message is held for the streamer to review. With Claude, messages are sent to Anthropic; the privacy policy page then says so automatically.

In demo mode (opening the HTML files without the server), a small word list stands in for the AI so you can try the flow, and the moderation page shows sample entries.

### Using Supabase as the database

By default StreamHive saves everything in `data/db.json`. To use a Supabase (PostgreSQL) database instead:

1. Create a free project at [supabase.com](https://supabase.com).
2. In the dashboard, open **SQL Editor → New query**, paste the contents of [`supabase/schema.sql`](supabase/schema.sql) and press **Run**. This creates the tables `users`, `sessions`, `follows`, `payments`, `subscriptions`, `posts`, `streams` and `feedback`.
3. Copy `.env.example` to `.env` and fill in:
   - `SUPABASE_URL`: **Project Settings → Data API → Project URL** (looks like `https://abcdefgh.supabase.co`)
   - `SUPABASE_SECRET_KEY`: **Project Settings → API Keys → Secret keys** (starts with `sb_secret_`). The older `service_role` key also works, in `SUPABASE_SERVICE_ROLE_KEY`.
4. Run `npm start`. The console shows `Database: Supabase (...)`. You can now see your data under **Table Editor** in Supabase.

How it works: `supabase-store.js` loads all tables when the server starts and, after every change, sends only the rows that changed (no extra npm packages; it uses Supabase's REST API). Row Level Security is enabled on every table without public policies, so only the server, with the secret key, can read or write. Keep that key out of the website files and out of Git. Live state (who is streaming, chat history) stays in memory as before. Tests always use a local database, even if `.env` points to Supabase.

### Hosting online (Render + Vercel)

StreamHive's server has to keep running: it relays live video connections, chat and viewer counts, and keeps live streams in memory. **Vercel can't run it** (Vercel only runs short functions that stop after each request), so the project is hosted in two places:

- **Real app on [Render](https://render.com)** (free plan), using `render.yaml`:
  1. Sign up at render.com with your GitHub account.
  2. **New → Blueprint**, pick this repository, and confirm.
  3. Fill in `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (same values as in your `.env`). This is required: Render's disk is wiped on every restart, so data has to be stored in Supabase.
  4. After the deploy, the app is at `https://streamhive-xxxx.onrender.com`. It has HTTPS, so cameras work on phones too.

  On the free plan the server sleeps after 15 minutes without visitors; the next visit wakes it up in about a minute (live streams and chat history are reset then, accounts and payments stay in Supabase). Render includes ffmpeg, so simulcast works there. AutoMod is off there (Render has no Ollama). Every push to `main` redeploys automatically.

  ⚠️ Don't run your local server against the same Supabase project while the Render app is live: both keep their own copy of the data and can overwrite each other's changes. Locally, remove the two `SUPABASE_` lines from `.env` (or use a second Supabase project).

- **Demo on [Vercel](https://vercel.com)**: `vercel.json` and `.vercelignore` make Vercel serve only the `public/` folder. Without a server behind it, the site switches to demo mode by itself (sample streamers, simulated going live, fake payments). Good for showing the product without waking up the server.

### Tests

```bash
npm test
```

`test/automod-ollama.test.js` checks the Ollama provider against a stand-in for Ollama (including AutoMod turning on by itself once Ollama starts). `test/automod.test.js` runs the server against a local stand-in for the Claude API (no real calls, nothing billed) and checks held chat messages, timeouts, strictness levels, approving false positives, hidden donation messages, blocked posts, slow checks that remove a message afterwards, refusals, bans, and the request settings (model, structured output, effort, fallbacks). `test/supabase.test.js` checks the Supabase storage against a local stand-in for Supabase's REST API, including a server restart to prove all data is loaded back. `test/api.test.js` runs an end-to-end API test against a real server instance: accounts, account deletion, contact/report messages, follows, going live, WebRTC signalling permissions, chat, donations and fees, the subscription lifecycle (subscribe / no double charge / upgrade at renewal / cancel / resume), community posts, dashboards and ending a stream.

## Architecture

```text
public/            Web app (vanilla HTML/CSS/JS, no build step)
  index.html       Landing page (home)
  browse.html      Browse: live streams + discover channels
  following.html   Following: your channels, live on top
  live.html        Go live: the browser studio
  about.html       About us: why we built StreamHive
  contact.html     Contact form
  premium.html     Hive Pro: the €19.99/month streamer plan
  presets.html     Stream presets: ready-made studio setups (source, mic profile, category, title, tips)
  theme.js         Applies the light/dark theme before the page paints
  mock.js          Demo mode with sample data (used when pages are opened as files)
  app.js           Router, pages, WebRTC broadcaster + viewer, chat, payment flows
  style.css
server.js          Node.js server (zero dependencies)
                   • REST API under /api
                   • Server-Sent Events (/api/events) for chat, alerts, live status, WebRTC signalling
                   • JSON file storage in data/db.json, or Supabase when configured
supabase-store.js  Supabase (PostgreSQL) storage via Supabase's REST API
restream.js        Simulcast: pipes the studio's recording into ffmpeg -> RTMP to Twitch / YouTube / TikTok
platform-stats.js  Live viewer counts from the Twitch and YouTube APIs (cached)
supabase/schema.sql  Tables for Supabase — run once in the SQL Editor
.env.example       Settings template (copy to .env)
test/api.test.js   End-to-end API test
test/supabase.test.js  Supabase storage test (local stand-in, restart round-trip)
```

**How video gets from the streamer to the viewers:** the streamer's browser captures the camera or screen and sends it to each viewer over **WebRTC**. The server only relays the small connection-setup messages (offer, answer, ICE candidates) and checks that a peer may only signal between a live streamer and a viewer in that streamer's room. As a result, the server never handles video, which keeps hosting cheap and latency around one second.

## Moving from prototype to production

This is a complete, working product prototype. These parts are deliberately simplified and should be upgraded for a public launch:

1. **Payments run in demo mode.** No real money moves, and every payment screen says so. For production, connect a licensed payment service provider with marketplace payouts, such as **Mollie Connect** (popular in Belgium, supports Bancontact) or **Stripe Connect**. The provider then handles PSD2 / Strong Customer Authentication, KYC of streamers (anti-money-laundering rules), refunds and chargebacks. Card data never touches StreamHive. The `charge()` function in `server.js` is the single place to swap in.
2. **Scaling video.** Peer-to-peer delivery is ideal for beginners with small audiences. Each viewer uses some of the streamer's upload bandwidth, so expect roughly 5–15 viewers on mobile data and more on good Wi-Fi. For larger audiences, route video through an SFU (for example LiveKit or mediasoup). The browser studio stays exactly the same.
3. **TURN server.** Some viewers on corporate or mobile networks need a relay. Set the `TURN_*` variables (for example with coturn).
4. **Database.** Replace the JSON file with PostgreSQL once there are many users.
5. **Moderation and safety.** Reporting, AutoMod (AI moderation), timeouts and bans are in place. Next steps: a review queue for StreamHive's own moderators, appeals, age rating, and storing the moderation log in the database (it is kept in memory now).

## Streamhive

The Stream Service Everyone Should Use
