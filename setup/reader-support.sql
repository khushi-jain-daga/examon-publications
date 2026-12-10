-- Additive migration: run only in the dedicated examon-publications project.
begin;
create table if not exists public.ep_reader_reports (
 id uuid primary key,
 kind text not null check(kind in ('correction','support')),
 reader_name text not null check(length(reader_name) between 1 and 100),
 reader_email text not null check(length(reader_email) between 3 and 254),
 book_title text not null default '' check(length(book_title)<=180),
 edition text not null default '' check(length(edition)<=80),
 page_number text not null default '' check(length(page_number)<=30),
 question_number text not null default '' check(length(question_number)<=80),
 chapter text not null default '' check(length(chapter)<=120),
 topic text not null default '' check(length(topic)<=80),
 issue text not null check(length(issue) between 8 and 2000),
 suggested_answer text not null default '' check(length(suggested_answer)<=1500),
 rate_key text not null check(length(rate_key)=64),
 status text not null default 'new' check(status in ('new','reviewing','resolved','closed')),
 staff_note text not null default '' check(length(staff_note)<=2000),
 email_state text not null default 'pending' check(email_state in ('pending','sending','accepted','failed')),
 email_attempted_at timestamptz,
 email_provider_id text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.ep_reader_reports enable row level security;
revoke all on public.ep_reader_reports from public,anon,authenticated;
grant select,insert,update on public.ep_reader_reports to service_role;
grant usage on schema public to service_role;
create index if not exists ep_reader_report_recent on public.ep_reader_reports(created_at desc);
create index if not exists ep_reader_report_rate on public.ep_reader_reports(rate_key,created_at desc);
create or replace function public.ep_submit_reader_report(p_id uuid,p_rate_key text,p_kind text,p_name text,p_email text,p_book text,p_edition text,p_page text,p_question text,p_chapter text,p_topic text,p_issue text,p_answer text)
returns text language plpgsql security invoker set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(89147731::bigint);
 if exists(select 1 from public.ep_reader_reports where id=p_id) then return 'duplicate'; end if;
 if (select count(*) from public.ep_reader_reports where rate_key=p_rate_key and created_at>now()-interval '1 hour')>=5
 or (select count(*) from public.ep_reader_reports where created_at>now()-interval '1 hour')>=100 then return 'limited'; end if;
 insert into public.ep_reader_reports(id,kind,reader_name,reader_email,book_title,edition,page_number,question_number,chapter,topic,issue,suggested_answer,rate_key)
 values(p_id,p_kind,p_name,p_email,p_book,p_edition,p_page,p_question,p_chapter,p_topic,p_issue,p_answer,p_rate_key);
 return 'saved';
end; $$;
revoke all on function public.ep_submit_reader_report(uuid,text,text,text,text,text,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.ep_submit_reader_report(uuid,text,text,text,text,text,text,text,text,text,text,text,text) to service_role;
commit;
notify pgrst,'reload schema';
