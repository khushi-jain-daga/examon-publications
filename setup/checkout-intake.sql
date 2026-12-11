-- Run in the dedicated Publications project only. Additive, no changes to existing orders.
begin;
create table if not exists public.ep_checkout_intake (
 id uuid primary key,
 sheet_row integer generated always as identity (start with 2),
 request_hash text not null check(length(request_hash)=64),
 rate_key text not null check(length(rate_key)=64),
 payload jsonb not null,
 quote jsonb not null,
 sheet_saved_at timestamptz,
 created_at timestamptz not null default now(),
 unique(sheet_row)
);
alter table public.ep_checkout_intake enable row level security;
revoke all on public.ep_checkout_intake from public,anon,authenticated;
grant select,insert,update on public.ep_checkout_intake to service_role;
grant usage,select on sequence public.ep_checkout_intake_sheet_row_seq to service_role;
create index if not exists ep_checkout_intake_rate on public.ep_checkout_intake(rate_key,created_at desc);
create or replace function public.ep_save_checkout_intake(p_id uuid,p_hash text,p_rate_key text,p_payload jsonb,p_quote jsonb)
returns text language plpgsql security invoker set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(89147732::bigint);
 if exists(select 1 from public.ep_checkout_intake where id=p_id) then return 'existing'; end if;
 if (select count(*) from public.ep_checkout_intake where rate_key=p_rate_key and created_at>now()-interval '1 hour')>=8
 or (select count(*) from public.ep_checkout_intake where created_at>now()-interval '1 hour')>=100 then return 'limited'; end if;
 insert into public.ep_checkout_intake(id,request_hash,rate_key,payload,quote) values(p_id,p_hash,p_rate_key,p_payload,p_quote);
 return 'saved';
end; $$;
revoke all on function public.ep_save_checkout_intake(uuid,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ep_save_checkout_intake(uuid,text,text,jsonb,jsonb) to service_role;
commit;
notify pgrst,'reload schema';
