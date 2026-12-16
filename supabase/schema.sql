-- StreamHive database schema for Supabase (PostgreSQL)
--
-- How to use: Supabase dashboard -> SQL Editor -> New query -> paste this whole file -> Run.
-- It is safe to run more than once.
--
-- Times are stored as epoch milliseconds (bigint), exactly like the app uses them.
-- Row Level Security is ON for every table with no public policies: only the StreamHive server,
-- using the secret service_role key, can read or write. The public "anon" key gets no access.

create table if not exists public.users (
  id            text primary key,
  username      text not null unique,
  display_name  text not null,
  bio           text not null default '',
  salt          text not null,
  pass_hash     text not null,
  created_at    bigint not null,
  premium       jsonb,                    -- Hive Pro: { status, startedAt, renewsAt } or null
  destinations  jsonb                     -- Connected platforms for simulcast: { twitch: { server, key, enabled }, ... }
);
-- For databases created with an earlier version of this file:
alter table public.users add column if not exists destinations jsonb;
-- AutoMod (AI chat moderation): the streamer's settings and the users banned from their chat
alter table public.users add column if not exists automod jsonb;
alter table public.users add column if not exists chat_bans jsonb;

create table if not exists public.sessions (
  token       text primary key,
  user_id     text not null references public.users (id) on delete cascade,
  created_at  bigint not null
);
create index if not exists sessions_user_idx on public.sessions (user_id);

create table if not exists public.follows (
  follower    text not null references public.users (id) on delete cascade,
  streamer    text not null references public.users (id) on delete cascade,
  created_at  bigint not null,
  primary key (follower, streamer)
);
create index if not exists follows_streamer_idx on public.follows (streamer);

-- Payments are kept after an account is deleted (accounting), so no foreign keys here.
create table if not exists public.payments (
  id          text primary key,
  type        text not null check (type in ('donation', 'subscription', 'premium')),
  from_user   text not null,
  to_user     text,                       -- null for Hive Pro payments (paid to StreamHive)
  amount      integer not null check (amount >= 0),
  fee         integer not null default 0,
  net         integer not null default 0,
  tier        text,
  message     text not null default '',
  renewal     boolean not null default false,
  offline     boolean not null default false,
  currency    text not null default 'EUR',
  provider    text not null default 'demo',
  status      text not null default 'succeeded',
  created_at  bigint not null
);
create index if not exists payments_to_idx on public.payments (to_user, created_at);
create index if not exists payments_from_idx on public.payments (from_user, created_at);

create table if not exists public.subscriptions (
  id          text primary key,
  subscriber  text not null,
  streamer    text not null,
  tier        text not null check (tier in ('bronze', 'silver', 'gold')),
  next_tier   text check (next_tier in ('bronze', 'silver', 'gold')),
  status      text not null check (status in ('active', 'cancelled', 'expired')),
  started_at  bigint not null,
  renews_at   bigint not null
);
create index if not exists subscriptions_streamer_idx on public.subscriptions (streamer);
create index if not exists subscriptions_subscriber_idx on public.subscriptions (subscriber);

create table if not exists public.posts (
  id          text primary key,
  streamer    text not null references public.users (id) on delete cascade,
  author      text not null references public.users (id) on delete cascade,
  text        text not null,
  created_at  bigint not null
);
create index if not exists posts_streamer_idx on public.posts (streamer, created_at);

create table if not exists public.streams (
  id            text primary key,
  streamer      text not null,
  title         text not null,
  category      text not null,
  started_at    bigint not null,
  ended_at      bigint not null,
  peak_viewers  integer not null default 0
);
create index if not exists streams_streamer_idx on public.streams (streamer, ended_at);

create table if not exists public.feedback (
  id          text primary key,
  kind        text not null,
  user_id     text,
  name        text not null default '',
  subject     text not null default '',
  email       text not null default '',
  message     text not null,
  channel     text,
  created_at  bigint not null
);

-- Lock everything down: no access for the public anon/authenticated keys.
alter table public.users          enable row level security;
alter table public.sessions       enable row level security;
alter table public.follows        enable row level security;
alter table public.payments       enable row level security;
alter table public.subscriptions  enable row level security;
alter table public.posts          enable row level security;
alter table public.streams        enable row level security;
alter table public.feedback       enable row level security;

-- Let the StreamHive server (secret key = service_role) use the tables. Newer Supabase projects
-- no longer grant this automatically. The public anon/authenticated keys still get no access.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
