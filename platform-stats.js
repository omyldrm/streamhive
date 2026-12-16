'use strict';
/*
 * Live viewer counts from the platforms StreamHive simulcasts to — no npm dependencies.
 *
 * - Twitch:  Helix API "Get Streams" (viewer_count). Needs TWITCH_CLIENT_ID + TWITCH_CLIENT_SECRET (a free app at
 *            dev.twitch.tv) and the streamer's Twitch username.
 * - YouTube: Data API v3 (concurrentViewers of the live video). Needs YOUTUBE_API_KEY and the streamer's channel.
 *            Finding the live video costs 100 quota units, so it is looked up rarely and then cached.
 * - TikTok:  no public API for live viewer counts, so it is reported as unavailable.
 *
 * Results are cached for 20 s per channel, so a studio polling often never hammers the platform APIs.
 */

const CACHE_MS = 20 * 1000;
const YT_LIVE_RECHECK_MS = 90 * 1000; // how often to look for the live video while it is not found yet (quota!)

function parseYouTubeChannel(input) {
  const s = String(input || '').trim();
  let m = /(UC[\w-]{22})/.exec(s);
  if (m) return { id: m[1] };
  m = /@([\w.-]+)/.exec(s);
  if (m) return { handle: `@${m[1]}` };
  return s ? { handle: `@${s.replace(/^@/, '')}` } : null;
}

function createPlatformStats({ env = process.env, fetchImpl = fetch, now = Date.now } = {}) {
  const cfg = {
    twitchId: env.TWITCH_CLIENT_ID || '',
    twitchSecret: env.TWITCH_CLIENT_SECRET || '',
    ytKey: env.YOUTUBE_API_KEY || '',
    // Overridable for tests only
    twitchApi: env.TWITCH_API_BASE || 'https://api.twitch.tv/helix',
    twitchAuth: env.TWITCH_AUTH_BASE || 'https://id.twitch.tv/oauth2',
    ytApi: env.YOUTUBE_API_BASE || 'https://www.googleapis.com/youtube/v3',
  };
  const cache = new Map();
  const ytChannelIds = new Map();
  const ytLiveVideo = new Map(); // channelId -> { videoId, checkedAt }
  let twitchToken = null; // { token, expires }

  async function getJson(url, options = {}) {
    const res = await fetchImpl(url, options);
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok) {
      const msg = (data && (data.message || (data.error && data.error.message) || data.error)) || text.slice(0, 200);
      throw Object.assign(new Error(`${res.status}: ${msg}`), { status: res.status });
    }
    return data;
  }

  async function twitchAuthToken(force = false) {
    if (!force && twitchToken && twitchToken.expires > now() + 60000) return twitchToken.token;
    const q = new URLSearchParams({ client_id: cfg.twitchId, client_secret: cfg.twitchSecret, grant_type: 'client_credentials' });
    const r = await getJson(`${cfg.twitchAuth}/token?${q}`, { method: 'POST' });
    twitchToken = { token: r.access_token, expires: now() + (r.expires_in || 3600) * 1000 };
    return twitchToken.token;
  }

  async function twitch(login) {
    if (!cfg.twitchId || !cfg.twitchSecret) {
      return { state: 'not-configured', viewers: null, message: 'Viewer counts need TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in .env (see README).' };
    }
    if (!login) return { state: 'missing-channel', viewers: null, message: 'Add your Twitch username in Settings → Connected platforms.' };
    const call = async (token) => getJson(`${cfg.twitchApi}/streams?user_login=${encodeURIComponent(login)}`, {
      headers: { 'Client-Id': cfg.twitchId, Authorization: `Bearer ${token}` },
    });
    let r;
    try {
      r = await call(await twitchAuthToken());
    } catch (e) {
      if (e.status !== 401) throw e;
      r = await call(await twitchAuthToken(true)); // token expired: get a new one once
    }
    const s = r && r.data && r.data[0];
    return s ? { state: 'ok', viewers: Number(s.viewer_count) || 0 } : { state: 'waiting', viewers: 0, message: 'Not showing as live on Twitch yet.' };
  }

  async function youtubeChannelId(input) {
    const parsed = parseYouTubeChannel(input);
    if (!parsed) return null;
    if (parsed.id) return parsed.id;
    if (ytChannelIds.has(parsed.handle)) return ytChannelIds.get(parsed.handle);
    const r = await getJson(`${cfg.ytApi}/channels?part=id&forHandle=${encodeURIComponent(parsed.handle)}&key=${encodeURIComponent(cfg.ytKey)}`);
    const id = r && r.items && r.items[0] && r.items[0].id;
    if (id) ytChannelIds.set(parsed.handle, id);
    return id || null;
  }

  async function youtube(channelInput) {
    if (!cfg.ytKey) return { state: 'not-configured', viewers: null, message: 'Viewer counts need YOUTUBE_API_KEY in .env (see README).' };
    if (!channelInput) return { state: 'missing-channel', viewers: null, message: 'Add your YouTube channel (@handle) in Settings → Connected platforms.' };
    const channelId = await youtubeChannelId(channelInput);
    if (!channelId) return { state: 'error', viewers: null, message: 'YouTube channel not found. Check the @handle in Settings.' };
    let live = ytLiveVideo.get(channelId);
    if (!live || (!live.videoId && now() - live.checkedAt > YT_LIVE_RECHECK_MS)) {
      const r = await getJson(`${cfg.ytApi}/search?part=id&channelId=${channelId}&eventType=live&type=video&maxResults=1&key=${encodeURIComponent(cfg.ytKey)}`);
      const videoId = r && r.items && r.items[0] && r.items[0].id && r.items[0].id.videoId;
      live = { videoId: videoId || null, checkedAt: now() };
      ytLiveVideo.set(channelId, live);
    }
    if (!live.videoId) return { state: 'waiting', viewers: 0, message: 'Not showing as live on YouTube yet (it can take a minute).' };
    const r = await getJson(`${cfg.ytApi}/videos?part=liveStreamingDetails&id=${live.videoId}&key=${encodeURIComponent(cfg.ytKey)}`);
    const d = r && r.items && r.items[0] && r.items[0].liveStreamingDetails;
    if (!d || d.actualEndTime) {
      ytLiveVideo.delete(channelId); // that broadcast ended: look for a new one next time
      return { state: 'waiting', viewers: 0, message: 'Not showing as live on YouTube yet.' };
    }
    if (d.concurrentViewers === undefined) return { state: 'hidden', viewers: null, message: 'Your YouTube viewer count is hidden.' };
    return { state: 'ok', viewers: Number(d.concurrentViewers) || 0 };
  }

  async function get(platform, channel) {
    if (platform === 'tiktok') return { state: 'unavailable', viewers: null, message: "TikTok doesn't share live viewer counts with other apps. Check the TikTok app." };
    const key = `${platform}:${String(channel || '').toLowerCase()}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < CACHE_MS) return hit.result;
    let result;
    try {
      result = platform === 'twitch' ? await twitch(channel) : platform === 'youtube' ? await youtube(channel) : { state: 'unavailable', viewers: null };
    } catch (e) {
      result = { state: 'error', viewers: null, message: `Could not get the viewer count (${e.message}).` };
    }
    cache.set(key, { at: now(), result });
    return result;
  }

  return { get, configured: { twitch: !!(cfg.twitchId && cfg.twitchSecret), youtube: !!cfg.ytKey } };
}

module.exports = { createPlatformStats, parseYouTubeChannel };
