'use strict';
// Tests the Supabase storage (supabase-store.js) against a local stand-in for Supabase's REST API (PostgREST).
// It enforces unique usernames and foreign keys, pages results 2 rows at a time, and the test restarts
// StreamHive to prove the data really comes back from the database.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const KEY = 'sb_secret_local_test_key';
const PKS = {
  users: ['id'], sessions: ['token'], follows: ['follower', 'streamer'], payments: ['id'],
  subscriptions: ['id'], posts: ['id'], streams: ['id'], feedback: ['id'],
};
const tables = Object.fromEntries(Object.keys(PKS).map((n) => [n, new Map()]));
const problems = [];
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'streamhive-supa-'));
let fake;
let fakePort;
let server;
const PORT = 4900 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;

const rowKey = (name, row) => PKS[name].map((c) => String(row[c])).join('|');
function parseIn(v) {
  const inner = v.slice(4, -1);
  const out = [];
  const re = /"((?:[^"\\]|\\.)*)"|([^,]+)/g;
  let m;
  while ((m = re.exec(inner))) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]);
  return out;
}
function cascadeUserDelete(removed) {
  for (const u of removed) {
    for (const [t, cols] of [['sessions', ['user_id']], ['follows', ['follower', 'streamer']], ['posts', ['streamer', 'author']]]) {
      for (const [k, r] of tables[t]) if (cols.some((c) => r[c] === u.id)) tables[t].delete(k);
    }
  }
}

function startFake() {
  fake = http.createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    const fail = (status, message) => {
      problems.push(`${req.method} ${req.url}: ${status} ${message}`);
      send(status, { message });
    };
    try {
      const url = new URL(req.url, 'http://x');
      const name = url.pathname.replace('/rest/v1/', '');
      if (req.headers.apikey !== KEY) return fail(401, 'Invalid API key');
      if (req.headers.authorization) return fail(401, 'sb_secret_ keys must not be sent as a Bearer token');
      const t = tables[name];
      if (!t) return fail(404, `relation "${name}" does not exist`);
      let body = '';
      for await (const c of req) body += c;

      if (req.method === 'GET') {
        const order = (url.searchParams.get('order') || '').split(',').filter(Boolean).map((o) => o.split('.'));
        const rows = [...t.values()].sort((a, b) => {
          for (const [c, dir] of order) {
            if (a[c] < b[c]) return dir === 'desc' ? 1 : -1;
            if (a[c] > b[c]) return dir === 'desc' ? -1 : 1;
          }
          return 0;
        });
        const offset = Number(url.searchParams.get('offset') || 0);
        return send(200, rows.slice(offset, offset + 2)); // "max rows" = 2 to exercise paging
      }
      if (req.method === 'POST') {
        if (url.searchParams.get('on_conflict') !== PKS[name].join(',')) return fail(400, 'wrong on_conflict');
        if (!/resolution=merge-duplicates/.test(req.headers.prefer || '')) return fail(400, 'not an upsert');
        for (const r of JSON.parse(body)) {
          if (name === 'users') {
            for (const other of t.values()) if (other.username === r.username && other.id !== r.id) return fail(409, 'duplicate key value violates unique constraint "users_username_key"');
          }
          if (name === 'sessions' && !tables.users.has(r.user_id)) return fail(409, 'sessions_user_id_fkey');
          if (name === 'follows' && (!tables.users.has(r.follower) || !tables.users.has(r.streamer))) return fail(409, 'follows fkey');
          const k = rowKey(name, r);
          t.set(k, { ...(t.get(k) || {}), ...r });
        }
        return send(201);
      }
      if (req.method === 'DELETE') {
        const filters = [...url.searchParams.entries()];
        const removed = [];
        for (const [k, r] of t) {
          const match = filters.every(([c, v]) => (v.startsWith('in.(') ? parseIn(v).includes(String(r[c])) : v.startsWith('eq.') ? String(r[c]) === v.slice(3) : true));
          if (match) {
            removed.push(r);
            t.delete(k);
          }
        }
        if (name === 'users') cascadeUserDelete(removed);
        return send(204);
      }
      return fail(405, 'method not allowed');
    } catch (e) {
      return fail(500, e.message);
    }
  });
  return new Promise((r) => fake.listen(0, '127.0.0.1', () => { fakePort = fake.address().port; r(); }));
}

function startServer() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
      env: {
        ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR, AI_MODERATION: 'off',
        SUPABASE_URL: `http://127.0.0.1:${fakePort}`, SUPABASE_SECRET_KEY: KEY, SUPABASE_SERVICE_ROLE_KEY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const onData = (d) => {
      out += d;
      if (out.includes('running')) resolve({ proc: p, out: () => out });
    };
    p.stdout.on('data', onData);
    p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (code) => reject(new Error(`server exited ${code}: ${out}`)));
  });
}
async function stopServer() {
  if (!server) return;
  const p = server.proc;
  server = null;
  p.removeAllListeners('exit');
  await new Promise((r) => { p.on('exit', r); p.kill(); });
}

async function call(method, url, { token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
}
async function waitFor(desc, fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timed out waiting for: ${desc}`);
}

before(startFake);
after(async () => {
  await stopServer();
  fake.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('stores everything in Supabase and loads it back after a restart', async () => {
  server = await startServer();
  assert.match(server.out(), /Database: Supabase/);

  const alice = (await call('POST', '/api/auth/register', { body: { username: 'alice', password: 'password123', displayName: 'Alice' } })).data;
  const bob = (await call('POST', '/api/auth/register', { body: { username: 'bob', password: 'password123' } })).data;
  assert.equal((await call('POST', '/api/follows', { token: bob.token, body: { streamer: 'alice' } })).status, 200);
  assert.equal((await call('POST', '/api/donations', { token: bob.token, body: { streamer: 'alice', amount: 500, message: 'Saved in Postgres!' } })).status, 200);
  assert.equal((await call('POST', '/api/subscriptions', { token: bob.token, body: { streamer: 'alice', tier: 'silver' } })).status, 200);
  assert.equal((await call('POST', '/api/posts', { token: alice.token, body: { streamer: 'alice', text: 'Hello hive' } })).status, 200);
  assert.equal((await call('POST', '/api/premium', { token: alice.token })).status, 200);
  assert.equal((await call('POST', '/api/feedback', { body: { kind: 'school', name: 'Tester', email: 't@example.com', message: 'Testing the Supabase storage.' } })).status, 200);

  await waitFor('rows written to Supabase', () => tables.users.size === 2 && tables.payments.size === 3 && tables.follows.size === 1
    && tables.posts.size === 1 && tables.subscriptions.size === 1 && tables.sessions.size === 2 && tables.feedback.size === 1);

  // Column mapping (camelCase in the app, snake_case in Postgres)
  const aliceRow = [...tables.users.values()].find((u) => u.username === 'alice');
  assert.equal(aliceRow.display_name, 'Alice');
  assert.ok(aliceRow.pass_hash && aliceRow.salt);
  assert.equal(aliceRow.premium.status, 'active');
  const donation = [...tables.payments.values()].find((p) => p.type === 'donation');
  assert.equal(donation.from_user, bob.user.id);
  assert.equal(donation.to_user, alice.user.id);
  assert.equal(donation.message, 'Saved in Postgres!');
  assert.equal([...tables.payments.values()].find((p) => p.type === 'premium').to_user, null);
  assert.equal(fs.existsSync(path.join(DATA_DIR, 'db.json')), false); // nothing written to the local file

  // Restart: everything must come back from the database
  await stopServer();
  server = await startServer();
  assert.match(server.out(), /2 users loaded/);
  const login = await call('POST', '/api/auth/login', { body: { username: 'alice', password: 'password123' } });
  assert.equal(login.status, 200);
  assert.equal((await call('GET', '/api/me', { token: bob.token })).data.user.username, 'bob'); // session survived
  const ch = await call('GET', '/api/channels/alice', { token: bob.token });
  assert.equal(ch.data.followers, 1);
  assert.equal(ch.data.following, true);
  assert.equal(ch.data.posts[0].text, 'Hello hive');
  assert.equal(ch.data.user.pro, true);
  assert.equal(ch.data.subscription.tier, 'silver');
  const dash = await call('GET', '/api/me/dashboard', { token: login.data.token });
  assert.equal(dash.data.totals.gross, 500 + 499);
  assert.equal(dash.data.recent.find((p) => p.type === 'donation').message, 'Saved in Postgres!');

  // Deleting an account removes its rows; re-using the username afterwards must not clash
  assert.equal((await call('DELETE', '/api/me', { token: bob.token, body: { password: 'password123' } })).status, 200);
  await waitFor('bob removed', () => ![...tables.users.values()].some((u) => u.username === 'bob') && tables.follows.size === 0
    && ![...tables.sessions.values()].some((x) => x.user_id === bob.user.id));
  assert.equal(tables.payments.size, 3); // payment records are kept
  const bob2 = await call('POST', '/api/auth/register', { body: { username: 'bob', password: 'password123' } });
  assert.equal(bob2.status, 200);
  await waitFor('new bob stored', () => [...tables.users.values()].some((u) => u.username === 'bob' && u.id === bob2.data.user.id));

  assert.deepEqual(problems, []);
});
