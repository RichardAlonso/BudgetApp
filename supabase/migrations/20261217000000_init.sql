-- Budget Planner cloud sync schema (Supabase / Postgres)
-- Run once in the Supabase SQL editor, or with `supabase db push`.
--
-- Model: a "household" is one shared budget. Each person signs in with their email and belongs to
-- exactly one household (just themselves, or shared with a partner via an invite code).
-- The app stores its data as documents, matching the offline storage format:
--   "settings"      shared budget settings (categories, currency, accounts…)
--   "m-YYYY-MM"     one month: incomes, expenses, paycheck assignments, daily spending
-- Personal preferences (name, language, colors) live in `profiles` and follow the person, not the household.
-- Row Level Security makes every row visible only to the members of its household.

-- Supabase installs pgcrypto in the `extensions` schema; functions below refer to it by full name
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------- Tables ----------
create table if not exists public.households (
  id          uuid primary key default gen_random_uuid(),
  name        text not null default 'Our budget' check (char_length(name) between 1 and 60),
  invite_code text not null unique default upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 8)),
  created_by  uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);

create table if not exists public.household_members (
  household_id uuid not null references public.households (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  role         text not null default 'member' check (role in ('owner', 'member')),
  display_name text check (display_name is null or char_length(display_name) <= 40),
  joined_at    timestamptz not null default now(),
  primary key (household_id, user_id),
  unique (user_id) -- one household per person
);

create table if not exists public.budget_docs (
  household_id uuid not null references public.households (id) on delete cascade,
  doc_key      text not null check (doc_key = 'settings' or doc_key ~ '^m-\d{4}-\d{2}$'),
  kind         text not null check (kind in ('settings', 'month')),
  data         jsonb,
  deleted      boolean not null default false,
  client_t     bigint not null default 0,          -- the device's change time (ms), for ordering
  version      bigint not null default 1,          -- +1 on every change; devices send the version they edited
  updated_by   uuid references auth.users (id) on delete set null,
  updated_at   timestamptz not null default now(),
  primary key (household_id, doc_key),
  check (pg_column_size(data) < 2000000)            -- ~2 MB per month is far more than any budget needs
);
create index if not exists budget_docs_pull on public.budget_docs (household_id, updated_at);

create table if not exists public.profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb not null default '{}'::jsonb check (pg_column_size(data) < 50000),
  updated_at timestamptz not null default now()
);

create table if not exists public.feedback (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  type       text not null default 'idea' check (type in ('idea', 'bug', 'love', 'question')),
  rating     smallint check (rating is null or rating between 1 and 5),
  message    text not null check (char_length(message) between 1 and 1000),
  contact    text check (contact is null or char_length(contact) <= 120),
  lang       text check (lang is null or char_length(lang) <= 10),
  version    text check (version is null or char_length(version) <= 20),
  device     text check (device is null or char_length(device) <= 120),
  user_id    uuid default auth.uid() references auth.users (id) on delete set null,
  ip_hash    text
);

-- ---------- Helpers ----------
create or replace function public.is_household_member(hid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.household_members m where m.household_id = hid and m.user_id = auth.uid());
$$;

create or replace function public.touch_budget_doc()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  new.version := case when tg_op = 'UPDATE' then old.version + 1 else 1 end;
  return new;
end $$;
drop trigger if exists budget_docs_touch on public.budget_docs;
create trigger budget_docs_touch before insert or update on public.budget_docs
  for each row execute function public.touch_budget_doc();

create or replace function public.touch_profile()
returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before insert or update on public.profiles
  for each row execute function public.touch_profile();

-- Feedback spam guard: at most 5 messages per 10 minutes from one network address, 500 per day in total
create or replace function public.feedback_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  ip text := coalesce(split_part(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ',', 1), 'unknown');
begin
  new.ip_hash := encode(extensions.digest(ip || '|budget-feedback', 'sha256'), 'hex');
  new.created_at := now();
  if (select count(*) from public.feedback where ip_hash = new.ip_hash and created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'Too many messages, please try again later' using errcode = 'P0001';
  end if;
  if (select count(*) from public.feedback where created_at > now() - interval '1 day') >= 500 then
    raise exception 'Feedback is temporarily closed' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists feedback_guard on public.feedback;
create trigger feedback_guard before insert on public.feedback
  for each row execute function public.feedback_guard();

-- ---------- Household actions (the only way to create, join or leave) ----------
create or replace function public.create_household(p_name text default 'Our budget', p_display_name text default null)
returns public.households language plpgsql security definer set search_path = public as $$
declare h public.households;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select hh.* into h from public.households hh join public.household_members m on m.household_id = hh.id where m.user_id = auth.uid();
  if found then return h; end if; -- already in one: return it
  insert into public.households (name, created_by) values (coalesce(nullif(trim(p_name), ''), 'Our budget'), auth.uid()) returning * into h;
  insert into public.household_members (household_id, user_id, role, display_name) values (h.id, auth.uid(), 'owner', left(p_display_name, 40));
  return h;
end $$;

create or replace function public.join_household(p_code text, p_display_name text default null)
returns public.households language plpgsql security definer set search_path = public as $$
declare h public.households; old_h uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into h from public.households where invite_code = upper(trim(p_code));
  if not found then raise exception 'That invite code was not found' using errcode = 'P0002'; end if;
  select household_id into old_h from public.household_members where user_id = auth.uid();
  if old_h = h.id then return h; end if;
  if old_h is not null then
    delete from public.household_members where user_id = auth.uid();
    -- remove the old household if nobody is left in it
    delete from public.households where id = old_h and not exists (select 1 from public.household_members where household_id = old_h);
  end if;
  insert into public.household_members (household_id, user_id, role, display_name) values (h.id, auth.uid(), 'member', left(p_display_name, 40));
  return h;
end $$;

create or replace function public.leave_household()
returns void language plpgsql security definer set search_path = public as $$
declare old_h uuid;
begin
  select household_id into old_h from public.household_members where user_id = auth.uid();
  if old_h is null then return; end if;
  delete from public.household_members where user_id = auth.uid();
  delete from public.households where id = old_h and not exists (select 1 from public.household_members where household_id = old_h);
  -- If the owner left a shared budget, the longest-standing member becomes the owner
  update public.household_members set role = 'owner'
   where household_id = old_h
     and not exists (select 1 from public.household_members where household_id = old_h and role = 'owner')
     and user_id = (select user_id from public.household_members where household_id = old_h order by joined_at limit 1);
  update public.households h set created_by = m.user_id
    from public.household_members m where h.id = old_h and m.household_id = old_h and m.role = 'owner';
end $$;

create or replace function public.new_invite_code()
returns text language plpgsql security definer set search_path = public as $$
declare hid uuid; code text;
begin
  select household_id into hid from public.household_members where user_id = auth.uid() and role = 'owner';
  if hid is null then raise exception 'Only the owner can change the invite code'; end if;
  code := upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 8));
  update public.households set invite_code = code where id = hid;
  return code;
end $$;

-- Deletes everything this person stored: their profile, and their household if they are the last member
create or replace function public.delete_my_cloud_data()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.leave_household();
  delete from public.profiles where user_id = auth.uid();
end $$;

revoke all on function public.create_household(text, text), public.join_household(text, text), public.leave_household(),
  public.new_invite_code(), public.delete_my_cloud_data() from public, anon;
grant execute on function public.create_household(text, text), public.join_household(text, text), public.leave_household(),
  public.new_invite_code(), public.delete_my_cloud_data() to authenticated;

-- Save several budget documents at once, safely when two people edit at the same moment.
-- Each row carries "base": the version the device last saw. If someone else saved in between,
-- that row is not written and comes back under "conflicts" so the device can merge and try again.
-- Runs with the caller's rights, so row-level security still applies.
create or replace function public.push_docs(p_hid uuid, p_rows jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  r jsonb;
  cur public.budget_docs;
  applied jsonb := '[]'::jsonb;
  conflicts jsonb := '[]'::jsonb;
  saved public.budget_docs;
begin
  if auth.uid() is null or not public.is_household_member(p_hid) then
    raise exception 'Not a member of this budget' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 400 then
    raise exception 'Too many changes at once' using errcode = '22023';
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    select * into cur from public.budget_docs where household_id = p_hid and doc_key = r->>'doc_key' for update;
    if found and cur.version is distinct from nullif(r->>'base', '')::bigint then
      conflicts := conflicts || jsonb_build_object(
        'doc_key', cur.doc_key, 'kind', cur.kind, 'data', cur.data, 'deleted', cur.deleted, 'client_t', cur.client_t,
        'version', cur.version, 'updated_by', cur.updated_by, 'updated_at', cur.updated_at);
      continue;
    end if;
    insert into public.budget_docs as d (household_id, doc_key, kind, data, deleted, client_t)
    values (p_hid, r->>'doc_key', r->>'kind', r->'data', coalesce((r->>'deleted')::boolean, false), coalesce((r->>'client_t')::bigint, 0))
    on conflict (household_id, doc_key) do update
      set kind = excluded.kind, data = excluded.data, deleted = excluded.deleted, client_t = excluded.client_t
    returning * into saved;
    applied := applied || jsonb_build_object('doc_key', saved.doc_key, 'version', saved.version, 'updated_at', saved.updated_at);
  end loop;
  return jsonb_build_object('applied', applied, 'conflicts', conflicts);
end $$;
revoke all on function public.push_docs(uuid, jsonb) from public, anon;
grant execute on function public.push_docs(uuid, jsonb) to authenticated;

-- ---------- Row Level Security ----------
alter table public.households        enable row level security;
alter table public.household_members enable row level security;
alter table public.budget_docs       enable row level security;
alter table public.profiles          enable row level security;
alter table public.feedback          enable row level security;

drop policy if exists "members read their household" on public.households;
create policy "members read their household" on public.households
  for select to authenticated using (public.is_household_member(id));
drop policy if exists "owner renames household" on public.households;
create policy "owner renames household" on public.households
  for update to authenticated using (created_by = auth.uid()) with check (created_by = auth.uid());

drop policy if exists "members see each other" on public.household_members;
create policy "members see each other" on public.household_members
  for select to authenticated using (public.is_household_member(household_id));
drop policy if exists "members set their own display name" on public.household_members;
create policy "members set their own display name" on public.household_members
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "members read docs" on public.budget_docs;
create policy "members read docs" on public.budget_docs
  for select to authenticated using (public.is_household_member(household_id));
drop policy if exists "members add docs" on public.budget_docs;
create policy "members add docs" on public.budget_docs
  for insert to authenticated with check (public.is_household_member(household_id));
drop policy if exists "members change docs" on public.budget_docs;
create policy "members change docs" on public.budget_docs
  for update to authenticated using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Anyone (signed in or not) may add feedback; nobody can read it through the API (read it in the dashboard)
drop policy if exists "anyone sends feedback" on public.feedback;
create policy "anyone sends feedback" on public.feedback
  for insert to anon, authenticated with check (true);

grant select, insert, update on public.budget_docs to authenticated;
grant select, update on public.households, public.household_members to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant insert on public.feedback to anon, authenticated;
revoke select on public.feedback from anon, authenticated;

-- ---------- Realtime: partners see each other's changes live ----------
do $$ begin
  alter publication supabase_realtime add table public.budget_docs;
exception when duplicate_object then null; when undefined_object then null; end $$;
