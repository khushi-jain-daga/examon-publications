-- Apply only after inspecting the live schema and testing against a copy.
-- Fee remains zero until the matching application release is deployed and tested.
begin;
alter table public.ep_shop_settings add column if not exists handling_fee_paise integer not null default 0 check (handling_fee_paise between 0 and 100000);
alter table public.ep_shop_order_items add column if not exists handling_unit_paise integer not null default 0 check (handling_unit_paise between 0 and 100000);
do $migration$
declare src text; patched text; old_sub text := 'sub:=sub+b.price_paise*rec.qty;'; old_cols text := 'qty,unit_paise,stock_tracked)'; old_values text := 'rec.qty,b.price_paise,b.track_stock)';
begin
 select pg_catalog.pg_get_functiondef('public.ep_shop_reserve_order(uuid,text,text,text,text,text,jsonb,text,jsonb,bigint,text)'::regprocedure) into strict src;
 if position('handling_unit_paise' in src)>0 then raise exception 'Already modified: inspect existing function before applying'; end if;
 if position(old_sub in src)=0 or position(old_cols in src)=0 or position(old_values in src)=0 then raise exception 'Live reserve function differs from reviewed source; migration aborted'; end if;
 patched:=replace(src,old_sub,'sub:=sub+(b.price_paise+cfg.handling_fee_paise)::bigint*rec.qty;');
 patched:=replace(patched,old_cols,'qty,unit_paise,stock_tracked,handling_unit_paise)');
 patched:=replace(patched,old_values,'rec.qty,b.price_paise+cfg.handling_fee_paise,b.track_stock,cfg.handling_fee_paise)');
 execute patched;
end $migration$;
revoke all on function public.ep_shop_reserve_order(uuid,text,text,text,text,text,jsonb,text,jsonb,bigint,text) from public,anon,authenticated;
grant execute on function public.ep_shop_reserve_order(uuid,text,text,text,text,text,jsonb,text,jsonb,bigint,text) to service_role;
commit;
notify pgrst,'reload schema';
