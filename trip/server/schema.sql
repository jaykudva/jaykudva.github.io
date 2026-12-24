-- Tables for the accounts version of the trip planner. The original password-based
-- planner (trip/legacy) keeps its own tables: trips, trip_state, trip_meet_prefs.
-- Only the API touches these, with the secret key, so RLS is on with no policies.

create table public.app_trips (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 1 and 80),
  tabs       text[] not null default '{where,when,plan,map}'
             check (tabs <> '{}' and tabs <@ array['where','when','plan','map']),
  created_at timestamptz not null default now()
);

create table public.app_trip_members (
  trip_id   uuid not null references public.app_trips(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  role      text not null check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);
create index app_trip_members_user_idx on public.app_trip_members (user_id);
-- exactly one owner per trip
create unique index app_trip_one_owner on public.app_trip_members (trip_id) where role = 'owner';

create table public.app_trip_invites (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid not null references public.app_trips(id) on delete cascade,
  token      text not null unique,
  created_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  used_by    uuid references auth.users(id) on delete set null,
  used_at    timestamptz,
  revoked_at timestamptz,
  person_id  text check (char_length(person_id) <= 64),  -- the person in the plan this invite is for
  person_name text check (char_length(person_name) <= 40),
  email      text check (char_length(email) <= 254),     -- where it was sent, if it was emailed
  emailed_at timestamptz,
  created_at timestamptz not null default now()
);
create index app_trip_invites_trip_idx on public.app_trip_invites (trip_id);

create table public.app_trip_state (
  trip_id    uuid primary key references public.app_trips(id) on delete cascade,
  state      jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.app_trip_meet_prefs (
  trip_id    uuid not null references public.app_trips(id) on delete cascade,
  person_id  text not null,
  places     jsonb not null default '{}',
  dates      jsonb not null default '[]',
  days_off   integer,
  updated_at timestamptz not null default now(),
  primary key (trip_id, person_id)
);

alter table public.app_trips           enable row level security;
alter table public.app_trip_members    enable row level security;
alter table public.app_trip_invites    enable row level security;
alter table public.app_trip_state      enable row level security;
alter table public.app_trip_meet_prefs enable row level security;
