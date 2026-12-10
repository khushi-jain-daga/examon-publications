-- Additive migration. Run on the dedicated Publications database only.
begin;
-- Legacy six-table schema only: fail closed on the existing 13-table production schema.
do $ begin if exists(select 1 from information_schema.columns where table_schema='public' and table_name='ep_shop_settings' and column_name='checkout_enabled') then raise exception 'Existing production commerce schema detected. Do not run legacy migration; use schema-alignment backend.'; end if; end $;
create table if not exists public.ep_shop_settings (
 id integer primary key check(id=1), enabled boolean not null default false,
 shipping_pins text[] not null default '{}', shipping_paise integer check(shipping_paise>=0),
 free_over_paise integer check(free_over_paise>0), updated_at timestamptz not null default now());
insert into public.ep_shop_settings(id) values(1) on conflict do nothing;
create table if not exists public.ep_shop_products (
 id text primary key, title text not null, price_paise integer not null check(price_paise>=100 and price_paise<=100000000),
 mrp_paise integer not null check(mrp_paise>=price_paise), stock integer not null check(stock>=0),
 grams integer not null check(grams>0), enabled boolean not null default false,
 updated_at timestamptz not null default now());
create table if not exists public.ep_shop_coupons (
 code text primary key check(code ~ '^[A-Z0-9_-]{1,32}$'), amount_paise integer not null check(amount_paise>0),
 min_paise integer not null default 0 check(min_paise>=0), enabled boolean not null default false);
create table if not exists public.ep_shop_orders (
 id text primary key, access_hash text not null, request_hash text not null, customer jsonb not null,
 lines jsonb not null, subtotal_paise integer not null, shipping_paise integer not null,
 discount_paise integer not null, total_paise integer not null check(total_paise>=100), coupon text,
 payment_state text not null default 'pending' check(payment_state in ('pending','paid','expired','review')),
 shipment_state text not null default 'unfulfilled' check(shipment_state in ('unfulfilled','packing','shipped','delivered','returned','cancelled')),
 payment_id text unique, provider_state text, courier text, awb text, tracking_url text,
 request_kind text check(request_kind in ('cancel','return')), request_reason text,
 refund_id text, refund_state text, refund_paise integer, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists public.ep_shop_events (
 event_key text primary key, order_id text, kind text not null, created_at timestamptz not null default now());
create table if not exists public.ep_shop_outbox (
 id bigint generated always as identity primary key, order_id text not null references public.ep_shop_orders(id),
 kind text not null, created_at timestamptz not null default now(), unique(order_id,kind));
create index if not exists ep_shop_orders_created on public.ep_shop_orders(created_at desc);
create index if not exists ep_shop_orders_state on public.ep_shop_orders(payment_state,shipment_state);
-- No browser may read/write any commerce table directly. All calls go through server APIs.
do $$ declare t text; begin foreach t in array array['ep_shop_settings','ep_shop_products','ep_shop_coupons','ep_shop_orders','ep_shop_events','ep_shop_outbox'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on table public.%I from public, anon, authenticated',t);
 execute format('grant select,insert,update,delete on table public.%I to service_role',t);
end loop; end $$;
grant usage,select on sequence public.ep_shop_outbox_id_seq to service_role;
-- Quote/reservation share one authoritative calculation. Lock rows in ID order to avoid oversell.
create or replace function public.ep_shop_quote(p_items jsonb,p_pin text,p_coupon text,p_reserve boolean default false)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.ep_shop_settings%rowtype; b public.ep_shop_products%rowtype; c public.ep_shop_coupons%rowtype; x record; lines jsonb:='[]'; sub bigint:=0; fee integer; disc integer:=0; qty integer;
begin
 select * into s from public.ep_shop_settings where id=1 for share;
 if not found or not s.enabled then raise exception 'Checkout is disabled'; end if;
 if p_pin !~ '^[1-9][0-9]{5}$' or not (p_pin=any(s.shipping_pins)) or s.shipping_paise is null then raise exception 'Delivery is not configured for this PIN code'; end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 20 then raise exception 'Invalid cart'; end if;
 if exists(select 1 from jsonb_array_elements(p_items) a where jsonb_typeof(a->'qty')<>'number' or coalesce(a->>'qty','') !~ '^[1-9][0-9]?$' or coalesce(a->>'id','') !~ '^[A-Za-z0-9_-]{1,100}$') then raise exception 'Invalid cart line'; end if;
 for x in select a->>'id' as id,sum((a->>'qty')::integer) as q from jsonb_array_elements(p_items) a group by 1 order by 1 loop
  if x.q>20 then raise exception 'Quantity exceeds limit'; end if; qty:=x.q;
  select * into b from public.ep_shop_products where id=x.id for update;
  if not found or not b.enabled or b.stock<qty then raise exception 'Book unavailable or insufficient stock'; end if;
  sub:=sub+b.price_paise::bigint*qty;
  if sub>100000000 then raise exception 'Order exceeds amount limit'; end if;
  lines:=lines||jsonb_build_array(jsonb_build_object('id',b.id,'title',b.title,'qty',qty,'unit_paise',b.price_paise,'grams',b.grams));
  if p_reserve then update public.ep_shop_products set stock=stock-qty where id=b.id; end if;
 end loop;
 fee:=case when s.free_over_paise is not null and sub>=s.free_over_paise then 0 else s.shipping_paise end;
 if coalesce(p_coupon,'')<>'' then
  select * into c from public.ep_shop_coupons where code=p_coupon and enabled for share;
  if not found or sub<c.min_paise then raise exception 'Coupon not applicable'; end if;
  disc:=least(c.amount_paise,sub-100);
 end if;
 if sub+fee-disc not between 100 and 100000000 then raise exception 'Invalid total'; end if;
 return jsonb_build_object('lines',lines,'subtotal_paise',sub,'shipping_paise',fee,'discount_paise',disc,'total_paise',sub+fee-disc);
end $$;
create or replace function public.ep_shop_reserve(p_id text,p_access_hash text,p_request_hash text,p_customer jsonb,p_items jsonb,p_coupon text,p_expected integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare o public.ep_shop_orders%rowtype; q jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_id,0));
 select * into o from public.ep_shop_orders where id=p_id;
 if found then
  if o.access_hash<>p_access_hash or o.request_hash<>p_request_hash then raise exception 'Order reference conflict'; end if;
  return to_jsonb(o);
 end if;
 q:=public.ep_shop_quote(p_items,p_customer->>'pin',p_coupon,true);
 if (q->>'total_paise')::integer<>p_expected then raise exception 'Price changed; request a fresh quote'; end if;
 insert into public.ep_shop_orders(id,access_hash,request_hash,customer,lines,subtotal_paise,shipping_paise,discount_paise,total_paise,coupon)
 values(p_id,p_access_hash,p_request_hash,p_customer,q->'lines',(q->>'subtotal_paise')::integer,(q->>'shipping_paise')::integer,(q->>'discount_paise')::integer,(q->>'total_paise')::integer,nullif(p_coupon,'')) returning * into o;
 return to_jsonb(o);
end $$;
-- Only authoritative server-side provider observations may call this function.
create or replace function public.ep_shop_observe(p_id text,p_state text,p_payment_id text,p_event text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare o public.ep_shop_orders%rowtype; x jsonb;
begin
 select * into o from public.ep_shop_orders where id=p_id for update;
 if not found then return null; end if;
 if p_event is not null then insert into public.ep_shop_events(event_key,order_id,kind) values(p_event,p_id,p_state) on conflict do nothing; end if;
 if p_state='paid' then
  if p_payment_id is null or p_payment_id='' then raise exception 'Missing verified payment ID'; end if;
  if o.payment_state='pending' then
   update public.ep_shop_orders set payment_state='paid',payment_id=p_payment_id,provider_state='PAID',updated_at=now() where id=p_id;
   insert into public.ep_shop_outbox(order_id,kind) values(p_id,'payment_confirmed') on conflict do nothing;
  elsif o.payment_state='expired' or (o.payment_state='paid' and o.payment_id<>p_payment_id) then
   update public.ep_shop_orders set payment_state='review',provider_state='PAID_REVIEW',updated_at=now() where id=p_id;
  end if;
 elsif p_state='expired' and o.payment_state='pending' then
  for x in select value from jsonb_array_elements(o.lines) order by value->>'id' loop
   update public.ep_shop_products set stock=stock+(x->>'qty')::integer where id=x->>'id';
  end loop;
  update public.ep_shop_orders set payment_state='expired',shipment_state='cancelled',provider_state='EXPIRED',updated_at=now() where id=p_id;
 elsif p_state='review' then update public.ep_shop_orders set payment_state='review',provider_state='REVIEW',updated_at=now() where id=p_id;
 end if;
 select * into o from public.ep_shop_orders where id=p_id; return to_jsonb(o);
end $$;
create or replace function public.ep_shop_dispatch(p_id text,p_state text,p_courier text,p_awb text,p_url text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare o public.ep_shop_orders%rowtype; begin
 select * into o from public.ep_shop_orders where id=p_id for update;
 if not found or o.payment_state<>'paid' or o.refund_id is not null then raise exception 'Order is not eligible for dispatch'; end if;
 if not ((o.shipment_state='unfulfilled' and p_state='packing') or (o.shipment_state='packing' and p_state='shipped') or (o.shipment_state='shipped' and p_state='delivered') or (o.shipment_state='delivered' and p_state='returned')) then raise exception 'Invalid shipment transition'; end if;
 if p_state='shipped' and (coalesce(p_courier,'')='' or coalesce(p_awb,'')='') then raise exception 'Courier and AWB required'; end if;
 update public.ep_shop_orders set shipment_state=p_state,courier=coalesce(nullif(p_courier,''),courier),awb=coalesce(nullif(p_awb,''),awb),tracking_url=coalesce(nullif(p_url,''),tracking_url),updated_at=now() where id=p_id returning * into o;
 insert into public.ep_shop_outbox(order_id,kind) values(p_id,p_state) on conflict do nothing;return to_jsonb(o);
end $$;
-- Full refunds only in this initial build; stable ID prevents duplicate refunds on retry.
create or replace function public.ep_shop_refund_prepare(p_id text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare o public.ep_shop_orders%rowtype; begin
 select * into o from public.ep_shop_orders where id=p_id for update;
 if not found or o.payment_state<>'paid' or o.shipment_state not in ('unfulfilled','packing','returned') then raise exception 'Order not eligible for refund'; end if;
 if o.refund_id is null then update public.ep_shop_orders set refund_id='rf_'||id,refund_state='REQUESTED',refund_paise=total_paise,updated_at=now() where id=p_id returning * into o; end if;
 return to_jsonb(o);
end $$;
create or replace function public.ep_shop_refund_observe(p_id text,p_refund_id text,p_state text,p_amount integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare o public.ep_shop_orders%rowtype; begin
 select * into o from public.ep_shop_orders where id=p_id for update;
 if not found or o.refund_id is distinct from p_refund_id or o.refund_paise is distinct from p_amount then raise exception 'Refund mismatch'; end if;
 if o.refund_state<>'SUCCESS' then
 update public.ep_shop_orders set refund_state=p_state,shipment_state=case when p_state='SUCCESS' and shipment_state in ('unfulfilled','packing') then 'cancelled' else shipment_state end,updated_at=now() where id=p_id returning * into o;
 if p_state='SUCCESS' then insert into public.ep_shop_outbox(order_id,kind) values(p_id,'refund_confirmed') on conflict do nothing;end if;
 end if;return to_jsonb(o);
end $$;
revoke all on function public.ep_shop_quote(jsonb,text,text,boolean),public.ep_shop_reserve(text,text,text,jsonb,jsonb,text,integer),public.ep_shop_observe(text,text,text,text),public.ep_shop_dispatch(text,text,text,text,text),public.ep_shop_refund_prepare(text),public.ep_shop_refund_observe(text,text,text,integer) from public,anon,authenticated;
grant execute on function public.ep_shop_quote(jsonb,text,text,boolean),public.ep_shop_reserve(text,text,text,jsonb,jsonb,text,integer),public.ep_shop_observe(text,text,text,text),public.ep_shop_dispatch(text,text,text,text,text),public.ep_shop_refund_prepare(text),public.ep_shop_refund_observe(text,text,text,integer) to service_role;
create or replace function public.ep_shop_set_product(p_id text,p_title text,p_price integer,p_mrp integer,p_grams integer,p_delta integer,p_enabled boolean)
returns void language plpgsql security invoker set search_path='' as $$
begin
 insert into public.ep_shop_products(id,title,price_paise,mrp_paise,grams,stock,enabled)
 values(p_id,p_title,p_price,p_mrp,p_grams,greatest(p_delta,0),p_enabled)
 on conflict(id) do update set title=excluded.title,price_paise=excluded.price_paise,mrp_paise=excluded.mrp_paise,grams=excluded.grams,stock=ep_shop_products.stock+p_delta,enabled=excluded.enabled,updated_at=now();
end $$;
revoke all on function public.ep_shop_set_product(text,text,integer,integer,integer,integer,boolean) from public,anon,authenticated;
grant execute on function public.ep_shop_set_product(text,text,integer,integer,integer,integer,boolean) to service_role;
commit;
