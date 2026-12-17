-- Tightening from Supabase's security and performance advisors. Safe to run more than once.

-- Trigger-only functions: nobody needs to call these directly through the API
revoke execute on function public.feedback_guard() from public, anon, authenticated;
revoke execute on function public.keep_doc_version() from public, anon, authenticated;
revoke execute on function public.touch_budget_doc() from public, anon, authenticated;
revoke execute on function public.touch_profile() from public, anon, authenticated;
revoke execute on function public.touch_summary() from public, anon, authenticated;

-- Used by the security rules of signed-in people only
revoke execute on function public.is_household_member(uuid) from public, anon;
grant execute on function public.is_household_member(uuid) to authenticated;

-- Household actions are for signed-in people only (they check membership themselves)
revoke execute on function public.create_household(text, text) from public, anon;
revoke execute on function public.join_household(text, text) from public, anon;
revoke execute on function public.leave_household() from public, anon;
revoke execute on function public.new_invite_code() from public, anon;
revoke execute on function public.delete_my_cloud_data() from public, anon;

-- Work out who is asking once per query, not once per row
drop policy if exists "owner renames household" on public.households;
create policy "owner renames household" on public.households
  for update to authenticated using (created_by = (select auth.uid())) with check (created_by = (select auth.uid()));
drop policy if exists "members set their own display name" on public.household_members;
create policy "members set their own display name" on public.household_members
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Indexes for links to people (keeps deleting an account fast)
create index if not exists budget_docs_updated_by on public.budget_docs (updated_by);
create index if not exists budget_doc_versions_saved_by on public.budget_doc_versions (saved_by);
create index if not exists budget_doc_versions_replaced_by on public.budget_doc_versions (replaced_by);
create index if not exists month_summaries_updated_by on public.month_summaries (updated_by);
create index if not exists households_created_by on public.households (created_by);
create index if not exists feedback_user_id on public.feedback (user_id);
