'use strict';
/*
 * Simulcast ("restream") to Twitch, YouTube and TikTok — no npm dependencies, needs ffmpeg installed.
 *
 * The studio records its outgoing stream in the browser (MediaRecorder, WebM) and uploads it in 1-second chunks.
 * This module pipes those chunks into ffmpeg, which encodes once to H.264/AAC and pushes RTMP to every chosen
 * platform with ffmpeg's "tee" muxer. A platform that fails (wrong key, network) does not stop the others.
 */
const { spawn } = require('child_process');
const crypto = require('crypto');
const path = require('path');

const PLATFORMS = {
  twitch: { name: 'Twitch', defaultServer: 'rtmp://live.twitch.tv/app' },
  youtube: { name: 'YouTube', defaultServer: 'rtmp://a.rtmp.youtube.com/live2' },
  tiktok: { name: 'TikTok', defaultServer: '' },
};

const ingestUrl = (dest) => `${dest.server.replace(/\/+$/, '')}/${dest.key}`;
// Characters with a special meaning in a tee slave specification are escaped with a backslash.
const teeEscape = (s) => s.replace(/[\\|[\]]/g, (c) => `\\${c}`);

// Turn ffmpeg's error text into something a streamer can act on (the original stays in brackets).
function friendlyError(raw) {
  const text = String(raw || '').trim();
  let hint = 'Could not stream to this platform.';
  if (/-138\b|-111\b|refused|-10061\b|timed out|-110\b|-10060\b|name resolution|-11001\b/i.test(text)) {
    hint = "Could not reach the platform's server. Check the server URL and your internet connection.";
  } else if (/Input\/output error|-5\b|Broken pipe|-32\b|end of file|-10054\b|connection reset/i.test(text)) {
    hint = 'The platform closed the connection. This usually means the stream key is wrong or has expired.';
  }
  return text ? `${hint} (${text})` : hint;
}

function ffmpegArgs(outputs, { hd = false } = {}) {
  const [w, h, rate, buf] = hd ? [1920, 1080, '6000k', '12000k'] : [1280, 720, '3000k', '6000k'];
  return [
    '-hide_banner', '-loglevel', 'info',
    '-fflags', '+genpts', '-i', 'pipe:0',
    '-map', '0:v:0', '-map', '0:a:0?',
    // Video: constant 30 fps, keyframe every 2 s (what Twitch and YouTube ask for)
    '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
    '-r', '30', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0',
    '-b:v', rate, '-maxrate', rate, '-bufsize', buf,
    '-vf', `scale=w=${w}:h=${h}:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2`,
    '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-ac', '2',
    // FLV needs codec headers up front; the tee muxer does not request them by itself.
    '-flags', '+global_header',
    '-f', 'tee', '-use_fifo', '1',
    outputs.map((o) => `[f=flv:flvflags=no_duration_filesize:onfail=ignore]${teeEscape(o)}`).join('|'),
  ];
}

function createRestreamer({ ffmpegPath = 'ffmpeg', fakeScript = null, testOutputDir = null, log = console } = {}) {
  const sessions = new Map(); // userId -> session
  const info = { available: false, reason: 'Checking for ffmpeg…', version: null };

  function command(args) {
    return fakeScript ? [process.execPath, [fakeScript, ...args]] : [ffmpegPath, args];
  }

  function detect() {
    return new Promise((resolve) => {
      const [cmd, args] = command(['-version']);
      let out = '';
      let p;
      try {
        p = spawn(cmd, args, { windowsHide: true });
      } catch (e) {
        Object.assign(info, { available: false, reason: `ffmpeg could not start: ${e.message}` });
        return resolve(info);
      }
      p.stdout.on('data', (d) => { out += d; });
      p.on('error', () => {
        Object.assign(info, { available: false, reason: 'ffmpeg is not installed on the server. Install it (e.g. "winget install Gyan.FFmpeg") and restart StreamHive.' });
        resolve(info);
      });
      p.on('close', (code) => {
        if (code === 0) Object.assign(info, { available: true, reason: '', version: (out.split('\n')[0] || '').trim() });
        else if (!info.reason || info.reason.startsWith('Checking')) Object.assign(info, { available: false, reason: `ffmpeg exited with code ${code}` });
        resolve(info);
      });
    });
  }

  function publicStatus(s) {
    if (!s) return null;
    return {
      session: s.id,
      startedAt: s.startedAt,
      bytes: s.bytes,
      platforms: Object.fromEntries(s.platforms.map((p) => [p, { ...s.state[p] }])),
    };
  }

  function start(userId, dests, { hd = false } = {}) {
    if (!info.available) throw new Error(info.reason || 'ffmpeg is not available');
    stop(userId);
    const platforms = dests.map((d) => d.platform);
    const outputs = dests.map((d) => (testOutputDir ? path.join(testOutputDir, `${d.platform}.flv`).replace(/\\/g, '/') : ingestUrl(d)));
    const secrets = dests.map((d) => d.key).filter(Boolean);
    const mask = (line) => secrets.reduce((l, k) => l.split(k).join('****'), line);
    const [cmd, args] = command(ffmpegArgs(outputs, { hd }));
    const proc = spawn(cmd, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    const s = {
      id: crypto.randomBytes(12).toString('hex'), userId, proc, platforms, startedAt: Date.now(), bytes: 0, stopping: false, tail: [],
      state: Object.fromEntries(platforms.map((p) => [p, { state: 'connecting', message: '' }])),
    };
    proc.stdin.on('error', () => { /* ffmpeg already gone */ });
    let buffer = '';
    proc.stderr.on('data', (d) => {
      buffer += d.toString();
      const lines = buffer.split(/\r|\n/);
      buffer = lines.pop();
      for (const raw of lines) {
        const line = mask(raw.trim());
        if (!line) continue;
        s.tail.push(line);
        if (s.tail.length > 40) s.tail.shift();
        // Progress lines ("frame=  120 fps= 30 ...") mean ffmpeg is encoding and pushing.
        if (/^frame=\s*\d+/.test(line) || /^size=\s*\S+/.test(line)) {
          for (const p of platforms) if (s.state[p].state === 'connecting') s.state[p] = { state: 'live', message: '' };
        }
        const failed = /Slave muxer #(\d+) failed:?\s*(.*?)(?:, continuing with.*)?$/.exec(line);
        if (failed) {
          const p = platforms[Number(failed[1])];
          if (p) s.state[p] = { state: 'failed', message: friendlyError(failed[2]) };
        }
      }
    });
    proc.on('close', (code) => {
      if (sessions.get(userId) === s) sessions.delete(userId);
      for (const p of platforms) {
        if (s.stopping) s.state[p] = { state: 'ended', message: '' };
        else if (s.state[p].state !== 'failed') s.state[p] = { state: 'failed', message: s.tail.slice(-1)[0] || `ffmpeg stopped (code ${code})` };
      }
      if (!s.stopping) log.error(`Simulcast for ${userId} stopped unexpectedly (code ${code}): ${s.tail.slice(-3).join(' | ')}`);
    });
    proc.on('error', (e) => {
      for (const p of platforms) s.state[p] = { state: 'failed', message: e.message };
    });
    sessions.set(userId, s);
    return publicStatus(s);
  }

  // Pipe one uploaded chunk (an HTTP request body) into ffmpeg.
  function write(userId, sessionId, req) {
    const s = sessions.get(userId);
    if (!s || s.id !== sessionId || s.stopping) return Promise.reject(Object.assign(new Error('No active simulcast.'), { status: 404 }));
    return new Promise((resolve, reject) => {
      req.on('data', (c) => {
        s.bytes += c.length;
        if (!s.proc.stdin.write(c)) {
          req.pause();
          s.proc.stdin.once('drain', () => req.resume());
        }
      });
      req.on('end', resolve);
      req.on('error', reject);
    });
  }

  function stop(userId) {
    const s = sessions.get(userId);
    if (!s) return;
    s.stopping = true;
    sessions.delete(userId);
    try { s.proc.stdin.end(); } catch { /* ignore */ }
    // Give ffmpeg a moment to flush, then make sure it is gone.
    setTimeout(() => { try { s.proc.kill(); } catch { /* ignore */ } }, 3000).unref();
  }

  const status = (userId) => publicStatus(sessions.get(userId));
  const stopAll = () => { for (const id of [...sessions.keys()]) stop(id); };

  return { detect, info, start, write, stop, status, stopAll };
}

module.exports = { createRestreamer, ffmpegArgs, PLATFORMS, ingestUrl, teeEscape };
