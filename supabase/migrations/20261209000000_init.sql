-- Secret Santa schema. Every read/write goes through the `api` Edge Function
-- (service role / direct DB connection). RLS is on with no policies, so the
-- public anon key cannot touch any table.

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
  admin_token_enc  text not null,
  status           text not null default 'draft' check (status in ('draft', 'drawn', 'revealed')),
  drawn_at         timestamptz,
  reminder_sent_at timestamptz,
  created_at       timestamptz not null default now()
);

create table participants (
  id                 uuid primary key default gen_random_uuid(),
  event_id           uuid not null references events (id) on delete cascade,
  name               text not null check (char_length(name) between 1 and 40),
  email              text not null check (char_length(email) between 3 and 254),
  is_organizer       boolean not null default false,
  token_hash         text not null unique,
  token_enc          text not null,
  bought             boolean not null default false,
  email_status       text not null default 'pending' check (email_status in ('pending', 'sent', 'failed')),
  email_error        text,
  last_emailed_at    timestamptz,
  wishlist_pinged_at timestamptz,
  created_at         timestamptz not null default now(),
  unique (event_id, email)
);
create index participants_event_idx on participants (event_id);
create index participants_email_idx on participants (lower(email));

-- giftee_enc = AES-GCM(ASSIGNMENT_KEY, giftee_id, aad = giver_id).
-- The table alone never says who gives to whom.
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

create table thread_notify (
  thread_id text not null,
  to_role   text not null,
  last_at   timestamptz not null,
  primary key (thread_id, to_role)
);

alter table events          enable row level security;
alter table participants    enable row level security;
alter table assignments     enable row level security;
alter table wishlist_items  enable row level security;
alter table messages        enable row level security;
alter table thread_notify   enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on events, participants, assignments, wishlist_items, messages, thread_notify
      from anon, authenticated;
  end if;
end $$;
