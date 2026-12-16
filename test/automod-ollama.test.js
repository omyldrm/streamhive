'use strict';
// AutoMod with a free local model through Ollama: runs the real server against a stand-in for
// Ollama's REST API (/api/tags and /api/chat), so no model has to be installed for the tests.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 5900 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'streamhive-ollama-'));
const chats = []; // request bodies Ollama received
let ollamaUp = false; // starts "not running" to test that AutoMod turns on by itself later
let fake;
let server;

function startFakeOllama() {
  fake = http.createServer((req, res) => {
    if (!ollamaUp) {
      req.socket.destroy();
      return;
    }
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/api/tags') {
        res.end(JSON.stringify({ models: [{ name: 'qwen2.5:7b', model: 'qwen2.5:7b' }] }));
        return;
      }
      const body = JSON.parse(raw);
      chats.push(body);
      const msg = /<message author="[^"]*">\n([\s\S]*)\n<\/message>/.exec(body.messages[1].content)[1];
      const v = msg.includes('NASTY') ? { severity: 'high', categories: ['hate'], reason: 'Racist insult.' }
        : { severity: 'none', categories: [], reason: 'Fine.' };
      res.end(JSON.stringify({ model: body.model, message: { role: 'assistant', content: JSON.stringify(v) }, done: true }));
    });
  });
  return new Promise((r) => fake.listen(0, '127.0.0.1', () => r(fake.address().port)));
}

async function call(method, url, { token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const register = async (username) => (await call('POST', '/api/auth/register', { body: { username, password: 'password123' } })).data;

before(async () => {
  const port = await startFakeOllama();
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR, SUPABASE_URL: '',
      AI_MODERATION: 'on', AI_MODERATION_PROVIDER: '', ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH_TOKEN: '', ANTHROPIC_PROFILE: '',
      OLLAMA_URL: `http://127.0.0.1:${port}`, OLLAMA_MODEL: '', AI_MODERATION_MODEL: '', AUTOMOD_RECHECK_MS: '300',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (d) => { if (String(d).includes('running')) resolve(); });
    server.on('exit', (code) => reject(new Error(`server exited with ${code}`)));
  });
});

after(() => {
  if (server) server.kill();
  if (fake) fake.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('without Claude credentials AutoMod uses a local Ollama model', async () => {
  const streamer = await register('localqueen');
  const viewer = await register('localtroll');

  // Ollama not running yet: AutoMod is off and explains how to install it; chat keeps working
  let mod = (await call('GET', '/api/me/automod', { token: streamer.token })).data;
  assert.equal(mod.status.available, false);
  assert.match(mod.status.reason, /ollama\.com/);
  assert.equal((await call('GET', '/api/config')).data.automod.provider, 'ollama');
  assert.equal((await call('POST', '/api/chat', { token: viewer.token, body: { streamer: 'localqueen', text: 'NASTY early' } })).status, 200);

  // Ollama starts: AutoMod finds it by itself (rechecked every 30 s; faster in this test)
  ollamaUp = true;
  const deadline = Date.now() + 5000;
  while (!(await call('GET', '/api/me/automod', { token: streamer.token })).data.status.available) {
    assert.ok(Date.now() < deadline, 'AutoMod should turn on once Ollama runs');
    await new Promise((r) => setTimeout(r, 500));
  }
  mod = (await call('GET', '/api/me/automod', { token: streamer.token })).data;
  assert.equal(mod.status.model, 'qwen2.5:7b');

  assert.equal((await call('POST', '/api/chat', { token: viewer.token, body: { streamer: 'localqueen', text: 'gg nice play' } })).status, 200);
  const bad = await call('POST', '/api/chat', { token: viewer.token, body: { streamer: 'localqueen', text: 'NASTY words' } });
  assert.equal(bad.status, 422);
  assert.match(bad.data.error, /Racial or hateful abuse/);

  // The request asks Ollama for JSON that follows the verdict schema, with the system prompt
  const req = chats.at(-1);
  assert.equal(req.model, 'qwen2.5:7b');
  assert.equal(req.stream, false);
  assert.deepEqual(req.format.required, ['severity', 'categories', 'reason']);
  assert.equal(req.messages[0].role, 'system');
  assert.match(req.messages[0].content, /AutoMod/);
  assert.match(req.messages[1].content, /gg nice play/); // earlier chat as context
});
