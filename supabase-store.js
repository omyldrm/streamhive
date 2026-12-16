'use strict';
/*
 * Supabase storage for StreamHive — no dependencies.
 *
 * Talks to Supabase's REST API (PostgREST) with fetch. The server keeps working on its in-memory data:
 *   - load():  reads every table once at start-up and builds the same data structure as data/db.json
 *   - sync():  compares the data with what Supabase already has and sends only the changes
 *              (deletes first, children before parents; then upserts, parents before children)
 *
 * Tables are created by supabase/schema.sql.
 */

// Column map per table: [property in the app, column in Postgres, value to use when empty]
const TABLES = [
  {
    name: 'users', pk: ['id'], order: 'created_at.asc,id.asc',
    cols: [['id', 'id'], ['username', 'username'], ['displayName', 'display_name'], ['bio', 'bio', ''], ['salt', 'salt'],
      ['passHash', 'pass_hash'], ['createdAt', 'created_at'], ['premium', 'premium', null],
      ['destinations', 'destinations', null], ['automod', 'automod', null], ['chatBans', 'chat_bans', null]],
    list: (db) => Object.values(db.users),
    put: (db, o) => { db.users[o.id] = o; },
  },
  {
    name: 'sessions', pk: ['token'], order: 'created_at.asc,token.asc',
    cols: [['token', 'token'], ['userId', 'user_id'], ['createdAt', 'created_at']],
    list: (db) => Object.entries(db.sessions).map(([token, s]) => ({ token, ...s })),
    put: (db, o) => { db.sessions[o.token] = { userId: o.userId, createdAt: o.createdAt }; },
  },
  {
    name: 'follows', pk: ['follower', 'streamer'], order: 'created_at.asc,follower.asc,streamer.asc',
    cols: [['follower', 'follower'], ['streamer', 'streamer'], ['createdAt', 'created_at']],
    list: (db) => db.follows,
    put: (db, o) => { db.follows.push(o); },
  },
  {
    name: 'payments', pk: ['id'], order: 'created_at.asc,id.asc',
    cols: [['id', 'id'], ['type', 'type'], ['from', 'from_user'], ['to', 'to_user', null], ['amount', 'amount'], ['fee', 'fee', 0],
      ['net', 'net', 0], ['tier', 'tier', null], ['message', 'message', ''], ['renewal', 'renewal', false], ['offline', 'offline', false],
      ['currency', 'currency', 'EUR'], ['provider', 'provider', 'demo'], ['status', 'status', 'succeeded'], ['createdAt', 'created_at']],
    list: (db) => db.payments,
    put: (db, o) => { db.payments.push(o); },
  },
  {
    name: 'subscriptions', pk: ['id'], order: 'started_at.asc,id.asc',
    cols: [['id', 'id'], ['subscriber', 'subscriber'], ['streamer', 'streamer'], ['tier', 'tier'], ['nextTier', 'next_tier', null],
      ['status', 'status'], ['startedAt', 'started_at'], ['renewsAt', 'renews_at']],
    list: (db) => db.subscriptions,
    put: (db, o) => { db.subscriptions.push(o); },
  },
  {
    name: 'posts', pk: ['id'], order: 'created_at.asc,id.asc',
    cols: [['id', 'id'], ['streamer', 'streamer'], ['author', 'author'], ['text', 'text'], ['createdAt', 'created_at']],
    list: (db) => db.posts,
    put: (db, o) => { db.posts.push(o); },
  },
  {
    name: 'streams', pk: ['id'], order: 'ended_at.asc,id.asc',
    cols: [['id', 'id'], ['streamer', 'streamer'], ['title', 'title'], ['category', 'category'], ['startedAt', 'started_at'],
      ['endedAt', 'ended_at'], ['peakViewers', 'peak_viewers', 0]],
    list: (db) => db.streams,
    put: (db, o) => { db.streams.push(o); },
  },
  {
    name: 'feedback', pk: ['id'], order: 'created_at.asc,id.asc',
    cols: [['id', 'id'], ['kind', 'kind'], ['userId', 'user_id', null], ['name', 'name', ''], ['subject', 'subject', ''],
      ['email', 'email', ''], ['message', 'message'], ['channel', 'channel', null], ['createdAt', 'created_at']],
    list: (db) => db.feedback,
    put: (db, o) => { db.feedback.push(o); },
  },
];

const KEY_SEP = '\u0001';
const UPSERT_BATCH = 500;
const DELETE_BATCH = 100;

function toRow(t, obj) {
  const row = {};
  for (const [js, col, def] of t.cols) {
    let v = obj[js];
    if (v === undefined || v === null) v = def === undefined ? null : def;
    row[col] = v;
  }
  return row;
}
function fromRow(t, row) {
  const obj = {};
  for (const [js, col, def] of t.cols) {
    const v = row[col];
    obj[js] = v === null && def !== undefined && def !== null ? def : v;
  }
  return obj;
}
const keyOf = (t, row) => t.pk.map((c) => String(row[c])).join(KEY_SEP);
const quote = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

function createSupabaseStore({ url, key, fetchImpl = fetch }) {
  if (!/^https?:\/\//.test(url || '')) throw new Error('SUPABASE_URL must look like https://YOUR-PROJECT.supabase.co');
  const base = `${url.replace(/\/+$/, '')}/rest/v1/`;
  const headers = { apikey: key, 'Content-Type': 'application/json', Accept: 'application/json' };
  // Legacy service_role keys are JWTs and also go in the Authorization header; new sb_secret_ keys only use "apikey".
  if (/^eyJ/.test(key)) headers.Authorization = `Bearer ${key}`;

  async function request(method, pathAndQuery, body, prefer) {
    const res = await fetchImpl(base + pathAndQuery, {
      method,
      headers: prefer ? { ...headers, Prefer: prefer } : headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      let detail = text;
      try { const j = JSON.parse(text); detail = j.message || j.hint || text; } catch { /* plain text */ }
      throw new Error(`Supabase ${method} ${pathAndQuery.split('?')[0]} failed (${res.status}): ${String(detail).slice(0, 300)}`);
    }
    return text ? JSON.parse(text) : null;
  }

  // What Supabase currently holds, per table: key -> JSON of the row
  const snapshot = new Map(TABLES.map((t) => [t.name, new Map()]));

  async function load(db) {
    for (const t of TABLES) {
      const snap = snapshot.get(t.name);
      snap.clear();
      let offset = 0;
      for (;;) {
        // Keep paging until an empty page: works whatever "max rows" the project is configured with.
        const rows = await request('GET', `${t.name}?select=*&order=${t.order}&offset=${offset}&limit=1000`);
        if (!rows || !rows.length) break;
        for (const r of rows) {
          const obj = fromRow(t, r);
          t.put(db, obj);
          const row = toRow(t, obj);
          snap.set(keyOf(t, row), JSON.stringify(row));
        }
        offset += rows.length;
      }
    }
    return db;
  }

  async function deleteRemoved(t, keys) {
    const snap = snapshot.get(t.name);
    if (t.pk.length === 1) {
      for (let i = 0; i < keys.length; i += DELETE_BATCH) {
        const part = keys.slice(i, i + DELETE_BATCH);
        await request('DELETE', `${t.name}?${t.pk[0]}=in.(${encodeURIComponent(part.map(quote).join(','))})`, undefined, 'return=minimal');
        part.forEach((k) => snap.delete(k));
      }
    } else {
      for (const k of keys) {
        const vals = k.split(KEY_SEP);
        const filter = t.pk.map((c, i) => `${c}=eq.${encodeURIComponent(vals[i])}`).join('&');
        await request('DELETE', `${t.name}?${filter}`, undefined, 'return=minimal');
        snap.delete(k);
      }
    }
  }

  async function upsertChanged(t, changed) {
    const snap = snapshot.get(t.name);
    const columns = t.cols.map(([, c]) => c).join(',');
    for (let i = 0; i < changed.length; i += UPSERT_BATCH) {
      const part = changed.slice(i, i + UPSERT_BATCH);
      await request('POST', `${t.name}?on_conflict=${t.pk.join(',')}&columns=${columns}`, part.map(([, row]) => row), 'resolution=merge-duplicates,return=minimal');
      part.forEach(([k, , json]) => snap.set(k, json));
    }
  }

  async function syncOnce(db) {
    const plans = TABLES.map((t) => {
      const snap = snapshot.get(t.name);
      const current = new Map();
      for (const obj of t.list(db)) {
        const row = toRow(t, obj);
        current.set(keyOf(t, row), row);
      }
      const changed = [];
      for (const [k, row] of current) {
        const json = JSON.stringify(row);
        if (snap.get(k) !== json) changed.push([k, row, json]);
      }
      const removed = [...snap.keys()].filter((k) => !current.has(k));
      return { t, changed, removed };
    });
    // Deletes first (children before parents) so e.g. a re-used username never clashes with a deleted account.
    for (const p of [...plans].reverse()) if (p.removed.length) await deleteRemoved(p.t, p.removed);
    for (const p of plans) if (p.changed.length) await upsertChanged(p.t, p.changed);
  }

  let running = null;
  let again = false;
  function sync(db) {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await syncOnce(db);
        } while (again);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  return { load, sync, host: new URL(url).host };
}

module.exports = { createSupabaseStore, TABLES };
