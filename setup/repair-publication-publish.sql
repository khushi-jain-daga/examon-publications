-- Existing dedicated publication database only. Do not rerun the base schema.
-- No grants to write as anon; existing owner-only RLS and audit triggers stay enabled.
begin;
alter table public.ep_publication_live enable row level security;
grant select (id,payload) on public.ep_publication_live to anon, authenticated;
grant select on public.ep_publication_members to authenticated;
grant insert (id,payload,updated_by), update (payload,updated_by) on public.ep_publication_live to authenticated;
-- Restore the three intended named policies without opening draft/customer data.
drop policy if exists ep_live_read on public.ep_publication_live;
create policy ep_live_read on public.ep_publication_live for select to anon,authenticated using (true);
drop policy if exists ep_live_insert on public.ep_publication_live;
create policy ep_live_insert on public.ep_publication_live for insert to authenticated
with check (updated_by=(select auth.uid()) and exists (
 select 1 from public.ep_publication_members m where m.user_id=(select auth.uid()) and m.role='owner'
));
drop policy if exists ep_live_update on public.ep_publication_live;
create policy ep_live_update on public.ep_publication_live for update to authenticated
using (exists (select 1 from public.ep_publication_members m where m.user_id=(select auth.uid()) and m.role='owner'))
with check (updated_by=(select auth.uid()) and exists (
 select 1 from public.ep_publication_members m where m.user_id=(select auth.uid()) and m.role='owner'
));
notify pgrst, 'reload schema';
commit;
-- Verify the intended privileges without returning customer or staff data.
select has_column_privilege('authenticated','public.ep_publication_live','id','INSERT') as owner_insert_id,
       has_column_privilege('authenticated','public.ep_publication_live','payload','UPDATE') as owner_update_payload,
       has_column_privilege('anon','public.ep_publication_live','payload','SELECT') as public_catalogue_read,
       has_column_privilege('anon','public.ep_publication_live','payload','UPDATE') as public_update_must_be_false;
