-- Run once in a NEW, dedicated publication Supabase project, not the question database.
-- No service-role key belongs in browser config. Set up staff via Auth dashboard + membership SQL below.
begin;
create schema if not exists ep_private;
revoke all on schema ep_private from public, anon, authenticated;
create table if not exists public.ep_publication_members (
 user_id uuid primary key references auth.users(id) on delete cascade,
 role text not null check(role in ('owner','editor','reviewer'))
);
create table if not exists public.ep_publication_draft (
 id smallint primary key check(id=1), payload jsonb not null check(jsonb_typeof(payload)='object' and jsonb_typeof(payload->'books')='array' and jsonb_typeof(payload->'sections')='array'),
 revision bigint not null default 1, updated_at timestamptz not null default now(), updated_by uuid not null references auth.users(id)
);
create table if not exists public.ep_publication_live (
 id smallint primary key check(id=1), payload jsonb not null check(jsonb_typeof(payload)='object' and jsonb_typeof(payload->'books')='array' and jsonb_typeof(payload->'sections')='array' and not(payload ? 'sales') and not jsonb_path_exists(payload,'$.books[*] ? (@.status != "published")') and not jsonb_path_exists(payload,'$.reviews[*] ? (@.approved != true)')),
 revision bigint not null default 1, updated_at timestamptz not null default now(), updated_by uuid not null references auth.users(id)
);
create table if not exists public.ep_publication_history (
 id bigint generated always as identity primary key, action text not null, revision bigint not null, actor uuid, created_at timestamptz not null default now(), payload jsonb
);
create table if not exists public.ep_publication_notes (
 id bigint generated always as identity primary key, author uuid not null references auth.users(id), note text not null check(length(note) between 1 and 4000), created_at timestamptz not null default now()
);
create table if not exists public.ep_publication_events (
 id bigint generated always as identity primary key, event_type text not null check(event_type in ('book_view','retailer_amazon','retailer_flipkart')), book_id text not null check(length(book_id) between 1 and 80), created_at timestamptz not null default now()
);
create index if not exists ep_publication_event_group on public.ep_publication_events(event_type,book_id);
-- Row-level security plus explicit table grants. Non-members cannot access drafts or private data.
alter table public.ep_publication_members enable row level security;
alter table public.ep_publication_draft enable row level security;
alter table public.ep_publication_live enable row level security;
alter table public.ep_publication_history enable row level security;
alter table public.ep_publication_notes enable row level security;
alter table public.ep_publication_events enable row level security;
revoke all on public.ep_publication_members,public.ep_publication_draft,public.ep_publication_live,public.ep_publication_history,public.ep_publication_notes,public.ep_publication_events from public,anon,authenticated;
grant select on public.ep_publication_members to authenticated;
grant select,insert,update on public.ep_publication_draft to authenticated;
grant select(id,payload) on public.ep_publication_live to anon,authenticated;
grant insert,update on public.ep_publication_live to authenticated;
grant select on public.ep_publication_history to authenticated;
grant select,insert on public.ep_publication_notes to authenticated;
grant select on public.ep_publication_events to authenticated;
grant insert(event_type,book_id) on public.ep_publication_events to anon,authenticated;
grant usage on sequence public.ep_publication_events_id_seq to anon,authenticated;
grant usage on sequence public.ep_publication_notes_id_seq to authenticated;
create policy ep_member_self on public.ep_publication_members for select to authenticated using(user_id=(select auth.uid()));
create policy ep_draft_read on public.ep_publication_draft for select to authenticated using(exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid())));
create policy ep_draft_insert on public.ep_publication_draft for insert to authenticated with check(updated_by=(select auth.uid()) and exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid()) and m.role in ('owner','editor')));
create policy ep_draft_update on public.ep_publication_draft for update to authenticated using(exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid()) and m.role in ('owner','editor'))) with check(updated_by=(select auth.uid()) and exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid()) and m.role in ('owner','editor')));
create policy ep_live_read on public.ep_publication_live for select to anon,authenticated using(true);
create policy ep_live_insert on public.ep_publication_live for insert to authenticated with check(updated_by=(select auth.uid()) and exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid()) and m.role='owner'));
create policy ep_live_update on public.ep_publication_live for update to authenticated using(exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid()) and m.role='owner')) with check(updated_by=(select auth.uid()) and exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid()) and m.role='owner'));
create policy ep_history_read on public.ep_publication_history for select to authenticated using(exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid()) and m.role='owner'));
create policy ep_note_read on public.ep_publication_notes for select to authenticated using(exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid())));
create policy ep_note_insert on public.ep_publication_notes for insert to authenticated with check(author=(select auth.uid()) and exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid())));
create policy ep_event_read on public.ep_publication_events for select to authenticated using(exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid()) and m.role='owner'));
-- Optional engagement recording, disabled in initial seed. Anonymous event counts are not verified sales and can be noisy.
create policy ep_event_insert on public.ep_publication_events for insert to anon,authenticated with check(exists(select 1 from public.ep_publication_live l where l.id=1 and l.payload->'settings'->>'analyticsEnabled'='true' and exists(select 1 from jsonb_array_elements(l.payload->'books') as b where b->>'id'=book_id and b->>'status'='published')));
-- Private trigger functions: no publicly callable definer RPC. Revisions are server-maintained.
create or replace function ep_private.touch_revision() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then new.revision:=1; else new.revision:=old.revision+1; end if;
 new.updated_at:=now(); return new;
end; $$;
revoke all on function ep_private.touch_revision() from public,anon,authenticated;
create trigger ep_draft_touch before insert or update on public.ep_publication_draft for each row execute function ep_private.touch_revision();
create trigger ep_live_touch before insert or update on public.ep_publication_live for each row execute function ep_private.touch_revision();
create or replace function ep_private.audit_publication() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (select auth.uid()) is null or new.updated_by <> (select auth.uid()) then raise exception 'Authorised editor required'; end if;
 if not exists(select 1 from public.ep_publication_members where user_id=(select auth.uid()) and role in ('owner','editor')) then raise exception 'Authorised editor required'; end if;
 if tg_table_name='ep_publication_live' then
  if not exists(select 1 from public.ep_publication_members where user_id=(select auth.uid()) and role='owner') then raise exception 'Owner required'; end if;
  insert into public.ep_publication_history(action,revision,actor,payload) values('publish',new.revision,new.updated_by,new.payload);
 else insert into public.ep_publication_history(action,revision,actor) values('save draft',new.revision,new.updated_by);
 end if; return new;
end; $$;
revoke all on function ep_private.audit_publication() from public,anon,authenticated;
create trigger ep_draft_audit after insert or update on public.ep_publication_draft for each row execute function ep_private.audit_publication();
create trigger ep_live_audit after insert or update on public.ep_publication_live for each row execute function ep_private.audit_publication();
create or replace function public.ep_engagement_summary() returns table(book_id text,event_type text,total bigint) language sql stable security invoker set search_path='' as $$
 select e.book_id,e.event_type,count(*) from public.ep_publication_events e group by e.book_id,e.event_type order by count(*) desc;
$$;
revoke all on function public.ep_engagement_summary() from public,anon,authenticated;
grant execute on function public.ep_engagement_summary() to authenticated;
-- Explicitly public assets only: do not upload private manuscripts, unpublished sensitive content or personal data.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values ('ep-publication-media','ep-publication-media',true,10000000,array['image/png','image/jpeg','image/webp','video/mp4','video/webm']) on conflict(id) do nothing;
create policy ep_media_insert on storage.objects for insert to authenticated with check(bucket_id='ep-publication-media' and exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid()) and m.role in ('owner','editor')));
create policy ep_media_staff_read on storage.objects for select to authenticated using(bucket_id='ep-publication-media' and exists(select 1 from public.ep_publication_members m where m.user_id=(select auth.uid())));
commit;
-- Create staff account(s) through the Supabase Auth dashboard. Replace the UUID below with the owner account's actual ID; do not publish credentials.
-- insert into public.ep_publication_members(user_id,role) values ('00000000-0000-0000-0000-000000000000','owner');
-- To grant editor/reviewer access, create an account, then insert its UUID with the intended role.
