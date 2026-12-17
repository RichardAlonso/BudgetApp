-- Optional usernames, so people can sign in with "username + password" as well as "email + password".
-- The username table is never readable directly. Signing in with a username goes through
-- login_email(), which hands back the account's email only when the password is right,
-- so a username alone never reveals anyone's email. Failed tries are limited per username
-- and per network address.

create table if not exists public.usernames (
  username   text primary key,
  user_id    uuid not null unique references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.usernames enable row level security;
revoke all on public.usernames from anon, authenticated;

create table if not exists public.login_attempts (
  key text not null,
  at  timestamptz not null default now()
);
create index if not exists login_attempts_key_at on public.login_attempts (key, at);
alter table public.login_attempts enable row level security;
revoke all on public.login_attempts from anon, authenticated;

-- 3–20 characters: lowercase letters, numbers, dot, underscore; starts with a letter or number; not an email
create or replace function public.username_ok(p text)
returns boolean language sql immutable set search_path = '' as $$
  select p is not null
     and p ~ '^[a-z0-9][a-z0-9_.]{2,19}$'
     and p !~ '\.\.'
     and p not in ('admin', 'administrator', 'root', 'support', 'help', 'system', 'budget', 'budgetplanner', 'owner', 'null', 'undefined')
$$;

-- A username held by a sign-up that was never confirmed is freed after a day
create or replace function public.username_free(p text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.username_ok(p) and not exists (
    select 1 from public.usernames n join auth.users a on a.id = n.user_id
    where n.username = p
      and (a.email_confirmed_at is not null or a.created_at > now() - interval '1 day')
  )
$$;

create or replace function public.username_available(p_username text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.username_free(lower(trim(p_username)))
$$;

-- Username sign-in: returns the account's email only for the right password, else null
create or replace function public.login_email(p_username text, p_password text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  u   text := lower(trim(coalesce(p_username, '')));
  ip  text := coalesce(split_part(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ',', 1), 'unknown');
  ku  text := 'u:' || u;
  ki  text := 'ip:' || encode(extensions.digest(ip || '|budget-login', 'sha256'), 'hex');
  uid uuid;
  em  text;
  pw  text;
begin
  if p_password is null or length(p_password) > 200 or not public.username_ok(u) then return null; end if;
  if (select count(*) from public.login_attempts where key = ku and at > now() - interval '15 minutes') >= 8
     or (select count(*) from public.login_attempts where key = ki and at > now() - interval '15 minutes') >= 30 then
    raise exception 'Too many tries. Wait a few minutes, or sign in with your email.' using errcode = 'P0001';
  end if;
  select n.user_id into uid from public.usernames n where n.username = u;
  if uid is not null then
    select a.email, a.encrypted_password into em, pw from auth.users a where a.id = uid;
    if coalesce(pw, '') <> '' and extensions.crypt(p_password, pw) = pw then
      delete from public.login_attempts where key = ku;
      return em;
    end if;
  end if;
  insert into public.login_attempts (key) values (ku), (ki);
  delete from public.login_attempts where at < now() - interval '1 day';
  return null;
end $$;

-- Set, change (pass a new name) or remove (pass null or '') your own username
create or replace function public.claim_username(p_username text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  u  text := lower(trim(coalesce(p_username, '')));
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  if u = '' then
    delete from public.usernames where user_id = me;
    return null;
  end if;
  if not public.username_ok(u) then
    raise exception 'Usernames are 3 to 20 letters, numbers, dots or underscores.' using errcode = '22023';
  end if;
  if exists (select 1 from public.usernames where username = u and user_id = me) then return u; end if;
  if not public.username_free(u) then raise exception 'That username is taken.' using errcode = '23505'; end if;
  delete from public.usernames where username = u; -- an expired, never-confirmed hold
  insert into public.usernames (username, user_id) values (u, me)
    on conflict (user_id) do update set username = excluded.username, created_at = now();
  return u;
end $$;

create or replace function public.my_username()
returns text language sql stable security definer set search_path = '' as $$
  select username from public.usernames where user_id = auth.uid()
$$;

-- Keep the username chosen on the sign-up form (sent as account metadata). Never blocks a sign-up.
create or replace function public.reserve_username()
returns trigger language plpgsql security definer set search_path = '' as $$
declare u text := lower(trim(coalesce(new.raw_user_meta_data ->> 'username', '')));
begin
  if public.username_free(u) then
    delete from public.usernames where username = u;
    insert into public.usernames (username, user_id) values (u, new.id) on conflict do nothing;
  end if;
  return new;
exception when others then
  return new;
end $$;

drop trigger if exists on_auth_user_username on auth.users;
create trigger on_auth_user_username after insert on auth.users
  for each row execute function public.reserve_username();

revoke all on function public.username_ok(text), public.username_free(text), public.reserve_username() from public, anon, authenticated;
revoke all on function public.username_available(text), public.login_email(text, text), public.claim_username(text), public.my_username() from public;
grant execute on function public.username_available(text), public.login_email(text, text) to anon, authenticated;
grant execute on function public.claim_username(text), public.my_username() to authenticated;
