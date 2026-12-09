-- Secret Santa schema. Every read/write goes through the `api` Edge Function
-- (direct DB connection). RLS is on with no policies, so the public anon key
-- cannot touch any table.
--
-- No email: people join with a group link, pick their name and set a PIN.
-- Notifications go to an in-site inbox, stored encrypted.

create table events (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (char_length(name) between 1 and 80),
  exchange_date    date not null,
  reveal_at        timestamptz not null,
  budget           text check (char_length(budget) <= 40),
  location         text check (char_length(location) <= 120),
  message          text check (char_length(message) <= 1000),
  reminder_days    int  not null default 3 check (reminder_days between 0 and 30),
  admin_token_hash text not null unique,
  join_code        text not null unique,
  status           text not null default 'draft' check (status in ('draft', 'drawn', 'revealed')),
  drawn_at         timestamptz,
  created_at       timestamptz not null default now()
);

create table participants (
  id                 uuid primary key default gen_random_uuid(),
  event_id           uuid not null references events (id) on delete cascade,
  name               text not null check (char_length(name) between 1 and 40),
  is_organizer       boolean not null default false,
  pin_hash           text,            -- null = nobody has claimed this name yet
  failed_pins        int not null default 0,
  locked_until       timestamptz,
  claimed_at         timestamptz,
  last_seen_at       timestamptz,
  bought             boolean not null default false,
  created_at         timestamptz not null default now(),
  unique (event_id, name)
);
create index participants_event_idx on participants (event_id);

create table sessions (
  token_hash     text primary key,
  participant_id uuid not null references participants (id) on delete cascade,
  created_at     timestamptz not null default now()
);
create index sessions_participant_idx on sessions (participant_id);

-- giftee_enc = AES-GCM(ASSIGNMENT_KEY, giftee_id, aad = giver_id).
create table assignments (
  giver_id   uuid primary key references participants (id) on delete cascade,
  event_id   uuid not null references events (id) on delete cascade,
  giftee_enc text not null
);
create index assignments_event_idx on assignments (event_id);

create table wishlist_items (
  id             uuid primary key default gen_random_uuid(),
  participant_id uuid not null references participants (id) on delete cascade,
  title          text not null check (char_length(title) between 1 and 120),
  url            text check (char_length(url) <= 600),
  note           text check (char_length(note) <= 300),
  price          text check (char_length(price) <= 30),
  priority       smallint not null default 2 check (priority between 1 and 3),
  position       int not null default 0,
  created_at     timestamptz not null default now()
);
create index wishlist_participant_idx on wishlist_items (participant_id);

-- thread_id = HMAC(ASSIGNMENT_KEY, giver_id:giftee_id): rows never name the Santa.
create table messages (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references events (id) on delete cascade,
  thread_id  text not null,
  from_role  text not null check (from_role in ('santa', 'giftee')),
  body       text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index messages_thread_idx on messages (thread_id, created_at);

-- In-site inbox. title/body sealed with aad = participant id, because some
-- items name the giftee.
create table inbox (
  id             uuid primary key default gen_random_uuid(),
  participant_id uuid not null references participants (id) on delete cascade,
  kind           text not null,
  title_enc      text not null,
  body_enc       text not null,
  tab            text,
  read_at        timestamptz,
  created_at     timestamptz not null default now(),
  seq            bigint generated always as identity
);
create index inbox_participant_idx on inbox (participant_id, created_at desc);

alter table events          enable row level security;
alter table participants    enable row level security;
alter table sessions        enable row level security;
alter table assignments     enable row level security;
alter table wishlist_items  enable row level security;
alter table messages        enable row level security;
alter table inbox           enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on events, participants, sessions, assignments, wishlist_items, messages, inbox
      from anon, authenticated;
  end if;
end $$;
