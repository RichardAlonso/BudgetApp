-- Budget Planner v4.0: long-term reports, change history and usage numbers for the app owner.
-- Safe to run more than once.

-- ---------- Month summaries: a few numbers per month, written by the app, used for reports ----------
-- The app works out each month's totals with the same rules as its own screens (paychecks, bills,
-- daily spending) and saves them here, so the database can report across every month and every device.
create table if not exists public.month_summaries (
  household_id uuid not null references public.households (id) on delete cascade,
  month        date not null,                         -- first day of the month
  income       numeric(14,2) not null default 0,
  planned      numeric(14,2) not null default 0,
  spent        numeric(14,2) not null default 0,       -- bills (actual, or planned when not entered) + unbudgeted daily
  daily_spent  numeric(14,2) not null default 0,       -- everything logged in Daily
  saved        numeric(14,2) not null default 0,       -- money put into Savings lines
  net_worth    numeric(14,2),                          -- month-end snapshot, when accounts are tracked
  entries      integer not null default 0,             -- number of Daily entries
  by_category  jsonb not null default '{}'::jsonb,     -- {"Housing": 1200, ...}
  by_member    jsonb not null default '{}'::jsonb,     -- {"1a2b3c4d": 310.5, "": 20}: Daily spending per person
  merchants    jsonb not null default '{}'::jsonb,     -- {"coffee shop": {"n": 4, "amt": 18.5}}
  currency     text,
  updated_by   uuid references auth.users (id) on delete set null,
  updated_at   timestamptz not null default now(),
  primary key (household_id, month),
  check (pg_column_size(by_category) + pg_column_size(by_member) + pg_column_size(merchants) < 200000)
);

create or replace function public.touch_summary()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists month_summaries_touch on public.month_summaries;
create trigger month_summaries_touch before insert or update on public.month_summaries
  for each row execute function public.touch_summary();

alter table public.month_summaries enable row level security;
drop policy if exists "members read summaries" on public.month_summaries;
create policy "members read summaries" on public.month_summaries
  for select to authenticated using (public.is_household_member(household_id));
drop policy if exists "members write summaries" on public.month_summaries;
create policy "members write summaries" on public.month_summaries
  for insert to authenticated with check (public.is_household_member(household_id));
drop policy if exists "members update summaries" on public.month_summaries;
create policy "members update summaries" on public.month_summaries
  for update to authenticated using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));
drop policy if exists "members remove summaries" on public.month_summaries;
create policy "members remove summaries" on public.month_summaries
  for delete to authenticated using (public.is_household_member(household_id));
grant select, insert, update, delete on public.month_summaries to authenticated;

-- ---------- Change history: the previous copy of a document is kept on every save ----------
create table if not exists public.budget_doc_versions (
  id           bigint generated always as identity primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  doc_key      text not null,
  version      bigint not null,
  data         jsonb,
  deleted      boolean not null default false,
  saved_by     uuid references auth.users (id) on delete set null,  -- who saved this copy
  saved_at     timestamptz not null,
  replaced_by  uuid references auth.users (id) on delete set null,  -- who saved the next one
  replaced_at  timestamptz not null default now()
);
create index if not exists budget_doc_versions_recent on public.budget_doc_versions (household_id, replaced_at desc);
create index if not exists budget_doc_versions_doc on public.budget_doc_versions (household_id, doc_key, version desc);

-- Keeps the last 30 copies of each document (plenty to undo a mistake, small enough to stay free-tier friendly)
create or replace function public.keep_doc_version()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.data is not distinct from new.data and old.deleted = new.deleted then
    return new;
  end if;
  insert into public.budget_doc_versions (household_id, doc_key, version, data, deleted, saved_by, saved_at, replaced_by)
  values (old.household_id, old.doc_key, old.version, old.data, old.deleted, old.updated_by, old.updated_at, auth.uid());
  delete from public.budget_doc_versions v
  where v.household_id = old.household_id and v.doc_key = old.doc_key
    and v.id not in (
      select id from public.budget_doc_versions
      where household_id = old.household_id and doc_key = old.doc_key
      order by version desc limit 30);
  return new;
end $$;
drop trigger if exists budget_docs_keep_version on public.budget_docs;
create trigger budget_docs_keep_version after update on public.budget_docs
  for each row execute function public.keep_doc_version();

alter table public.budget_doc_versions enable row level security;
drop policy if exists "members read history" on public.budget_doc_versions;
create policy "members read history" on public.budget_doc_versions
  for select to authenticated using (public.is_household_member(household_id));
grant select on public.budget_doc_versions to authenticated;

-- Recent changes, newest first, with who made them (for the "Recent activity" list)
create or replace function public.recent_activity(p_limit int default 30)
returns table (doc_key text, version bigint, changed_by uuid, changed_by_name text, changed_at timestamptz, deleted boolean)
language sql stable set search_path = public as $$
  with me as (select household_id from public.household_members where user_id = auth.uid())
  select d.doc_key, d.version, d.updated_by, m.display_name, d.updated_at, d.deleted
  from public.budget_docs d
  join me on me.household_id = d.household_id
  left join public.household_members m on m.household_id = d.household_id and m.user_id = d.updated_by
  union all
  select v.doc_key, v.version, v.saved_by, m.display_name, v.saved_at, v.deleted
  from public.budget_doc_versions v
  join me on me.household_id = v.household_id
  left join public.household_members m on m.household_id = v.household_id and m.user_id = v.saved_by
  order by 5 desc
  limit least(greatest(coalesce(p_limit, 30), 1), 200);
$$;
revoke all on function public.recent_activity(int) from public, anon;
grant execute on function public.recent_activity(int) to authenticated;

-- ---------- The report: everything the Trends screen shows, worked out in the database ----------
create or replace function public.budget_report(p_months int default 12)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  hid uuid;
  first_month date;
  last_month date;
  result jsonb;
begin
  select household_id into hid from public.household_members where user_id = auth.uid();
  if hid is null then
    return jsonb_build_object('months', '[]'::jsonb);
  end if;
  select max(month) into last_month from public.month_summaries where household_id = hid and month <= date_trunc('month', now() + interval '1 month')::date;
  if last_month is null then
    return jsonb_build_object('months', '[]'::jsonb);
  end if;
  first_month := case when coalesce(p_months, 0) <= 0 then '1900-01-01'::date
                      else (last_month - make_interval(months => least(p_months, 240) - 1))::date end;

  with s as (
    select * from public.month_summaries
    where household_id = hid and month between first_month and last_month
  ),
  series as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'month', to_char(month, 'YYYY-MM'), 'income', income, 'planned', planned, 'spent', spent,
      'daily', daily_spent, 'saved', saved, 'net', income - spent, 'net_worth', net_worth, 'entries', entries,
      'rate', case when income > 0 then round(saved / income * 100) end) order by month), '[]'::jsonb) as j
    from s
  ),
  tot as (
    select count(*) as n, coalesce(sum(income), 0) as income, coalesce(sum(spent), 0) as spent,
           coalesce(sum(saved), 0) as saved, coalesce(sum(entries), 0) as entries
    from s
  ),
  cats as (
    select c.key as cat, sum(c.value::numeric) as total,
           sum(c.value::numeric) filter (where s.month > last_month - interval '3 months') as recent,
           sum(c.value::numeric) filter (where s.month <= last_month - interval '3 months' and s.month > last_month - interval '6 months') as before
    from s, jsonb_each_text(s.by_category) c
    group by c.key
  ),
  members as (
    select b.key as tag, sum(b.value::numeric) as total,
           (select display_name from public.household_members hm
             where hm.household_id = hid and b.key <> '' and hm.user_id::text like b.key || '%' limit 1) as name
    from s, jsonb_each_text(s.by_member) b
    group by b.key
  ),
  merch as (
    select lower(trim(m.key)) as name, sum((m.value ->> 'n')::int) as n, sum((m.value ->> 'amt')::numeric) as amt
    from s, jsonb_each(s.merchants) m
    group by lower(trim(m.key))
    order by 3 desc
    limit 10
  ),
  yoy as (
    select to_char(a.month, 'YYYY-MM') as month, a.spent, b.spent as last_year_spent, a.income, b.income as last_year_income
    from public.month_summaries a
    join public.month_summaries b on b.household_id = a.household_id and b.month = (a.month - interval '1 year')::date
    where a.household_id = hid and a.month = last_month
  ),
  streak as (
    -- months in a row, ending with the latest one, where income was more than spending
    select count(*) as n from (
      select month, income - spent > 0 as good,
             sum(case when income - spent > 0 then 0 else 1 end) over (order by month desc) as breaks
      from public.month_summaries where household_id = hid and month <= last_month
    ) x where breaks = 0
  ),
  best as (
    select to_char(month, 'YYYY-MM') as month, income - spent as net from s order by income - spent desc limit 1
  ),
  worst as (
    select to_char(month, 'YYYY-MM') as month, income - spent as net from s order by income - spent asc limit 1
  ),
  nw as (
    select (select net_worth from s where net_worth is not null order by month asc limit 1) as first_nw,
           (select net_worth from s where net_worth is not null order by month desc limit 1) as last_nw
  )
  select jsonb_build_object(
    'from', to_char(first_month, 'YYYY-MM'),
    'to', to_char(last_month, 'YYYY-MM'),
    'months', (select j from series),
    'totals', (select jsonb_build_object(
        'months', n, 'income', income, 'spent', spent, 'saved', saved, 'net', income - spent, 'entries', entries,
        'avg_income', case when n > 0 then round(income / n, 2) else 0 end,
        'avg_spent', case when n > 0 then round(spent / n, 2) else 0 end,
        'savings_rate', case when income > 0 then round(saved / income * 100) else 0 end,
        'yearly_savings_pace', case when n > 0 then round((income - spent) / n * 12, 2) else 0 end) from tot),
    'categories', (select coalesce(jsonb_agg(jsonb_build_object(
        'cat', cat, 'total', round(total, 2),
        'avg', round(total / greatest((select n from tot), 1), 2),
        'recent_avg', round(coalesce(recent, 0) / 3, 2),
        'before_avg', round(coalesce(before, 0) / 3, 2),
        'change_pct', case when coalesce(before, 0) > 0 then round((coalesce(recent, 0) - before) / before * 100) end)
        order by total desc), '[]'::jsonb) from cats where total <> 0),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('tag', tag, 'name', name, 'total', round(total, 2)) order by total desc), '[]'::jsonb) from members where total <> 0),
    'merchants', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'n', n, 'amt', round(amt, 2))), '[]'::jsonb) from merch),
    'yoy', (select to_jsonb(yoy) from yoy),
    'streak', (select n from streak),
    'best', (select to_jsonb(best) from best),
    'worst', (select to_jsonb(worst) from worst),
    'net_worth', (select jsonb_build_object('first', first_nw, 'last', last_nw, 'change', last_nw - first_nw) from nw)
  ) into result;
  return result;
end $$;
revoke all on function public.budget_report(int) from public, anon;
grant execute on function public.budget_report(int) to authenticated;

-- ---------- Usage numbers for the app owner (Supabase dashboard → SQL editor: select * from app_stats) ----------
-- No one can read this through the app's public key; only the project owner sees it in the dashboard.
create or replace view public.app_stats with (security_invoker = true) as
select
  (select count(*) from auth.users) as people,
  (select count(*) from auth.users where last_sign_in_at > now() - interval '30 days') as signed_in_last_30_days,
  (select count(*) from public.households) as budgets,
  (select count(*) from (select household_id from public.household_members group by household_id having count(*) > 1) x) as shared_budgets,
  (select count(distinct household_id) from public.budget_docs where updated_at > now() - interval '7 days') as budgets_active_last_7_days,
  (select count(*) from public.budget_docs where kind = 'month' and not deleted) as months_stored,
  (select count(*) from public.feedback) as feedback_messages,
  (select count(*) from public.feedback where created_at > now() - interval '7 days') as feedback_last_7_days;
revoke all on public.app_stats from public, anon, authenticated;
