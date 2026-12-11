-- Additive migration for the dedicated Publications project. Existing reservations remain tracked.
begin;
alter table public.ep_shop_products add column if not exists track_stock boolean not null default true;
alter table public.ep_shop_order_items add column if not exists stock_tracked boolean not null default true;
CREATE OR REPLACE FUNCTION public.ep_shop_accept_verified_payment(p_order uuid, p_payment text, p_amount bigint, p_currency text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare o public.ep_shop_orders%rowtype; a public.ep_shop_payment_attempts%rowtype; it record; begin
 select * into strict o from public.ep_shop_orders where id=p_order for update;
 select * into a from public.ep_shop_payment_attempts where provider_payment_id=p_payment;
 if found then
   if a.order_id<>p_order or a.amount_paise<>p_amount or a.currency<>p_currency then raise exception 'Payment identity mismatch'; end if;
   return a.status;
 end if;
 if p_currency is distinct from 'INR' or p_amount is distinct from o.total_paise then raise exception 'Payment amount/currency mismatch; reconcile manually'; end if;
 if o.status<>'awaiting_payment' or o.reservation_status<>'held' then
  insert into public.ep_shop_payment_attempts(provider_payment_id,order_id,amount_paise,currency,status) values(p_payment,p_order,p_amount,p_currency,'review');
  insert into public.ep_shop_order_history(order_id,action,actor) values(p_order,'additional or late payment: manual review','server');
  return 'review';
 end if;
 for it in select * from public.ep_shop_order_items where order_id=p_order and stock_tracked order by product_id loop
  update public.ep_shop_products set stock_on_hand=stock_on_hand-it.qty,reserved_units=reserved_units-it.qty,updated_at=now() where product_id=it.product_id;
 end loop;
 insert into public.ep_shop_payment_attempts(provider_payment_id,order_id,amount_paise,currency,status) values(p_payment,p_order,p_amount,p_currency,'success');
 update public.ep_shop_orders set status='paid',reservation_status='consumed',paid_at=now(),updated_at=now() where id=p_order;
 insert into public.ep_shop_order_history(order_id,action,actor) values(p_order,'payment verified; tracked stock consumed','server');
 insert into public.ep_shop_notification_outbox(order_id,event_key,channel) values(p_order,'order_confirmed','email') on conflict do nothing;
 return 'success';
end $function$;

CREATE OR REPLACE FUNCTION public.ep_shop_release_unpaid(p_order uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare o public.ep_shop_orders%rowtype; it record; begin
 if p_reason is null or p_reason not in ('provider_expired','provider_cancelled','provider_terminal_unpaid','not_created_confirmed') then raise exception 'Provider terminal state required'; end if;
 select * into strict o from public.ep_shop_orders where id=p_order for update;
 if o.status='cancelled' and o.reservation_status='released' then return true; end if;
 if o.status<>'awaiting_payment' or o.reservation_status<>'held' then raise exception 'Order not eligible for release'; end if;
 for it in select * from public.ep_shop_order_items where order_id=p_order and stock_tracked order by product_id loop
  update public.ep_shop_products set reserved_units=reserved_units-it.qty,updated_at=now() where product_id=it.product_id;
 end loop;
 update public.ep_shop_orders set status='cancelled',reservation_status='released',updated_at=now() where id=p_order;
 insert into public.ep_shop_order_history(order_id,action,actor) values(p_order,p_reason,'server');
 return true;
end $function$;

CREATE OR REPLACE FUNCTION public.ep_shop_reserve_order(p_id uuid, p_request_hash text, p_tracking_hash text, p_name text, p_email text, p_phone text, p_address jsonb, p_pin text, p_cart jsonb, p_expected_total bigint, p_policy_version text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare cfg public.ep_shop_settings%rowtype; existing public.ep_shop_orders%rowtype; rec record; b public.ep_shop_products%rowtype; sub bigint:=0; ship bigint; n integer; begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text,0));
 select * into existing from public.ep_shop_orders where id=p_id;
 if found then
   if existing.request_hash is distinct from p_request_hash then raise exception 'Request id reused with different payload'; end if;
   return existing.id;
 end if;
 select * into strict cfg from public.ep_shop_settings where id=1 for share;
 if not cfg.checkout_enabled or not cfg.merchant_confirmed or not cfg.policy_confirmed or not cfg.shipping_confirmed or p_policy_version is distinct from cfg.policy_version then raise exception 'Checkout not available'; end if;
 if not exists(select 1 from public.ep_shop_serviceability where pin=p_pin and enabled) then raise exception 'PIN not confirmed serviceable'; end if;
 if jsonb_typeof(p_cart) is distinct from 'array' then raise exception 'Cart must be an array'; end if;
 n:=jsonb_array_length(p_cart); if n not between 1 and 20 then raise exception 'Invalid cart size'; end if;
 if exists(select 1 from jsonb_array_elements(p_cart) e where jsonb_typeof(e) is distinct from 'object' or coalesce(e->>'product_id','')='' or coalesce(e->>'qty','') !~ '^([1-9]|1[0-9]|20)$') then raise exception 'Invalid cart item'; end if;
 if (select count(distinct e->>'product_id') from jsonb_array_elements(p_cart) e)<>n then raise exception 'Duplicate cart items'; end if;
 for rec in select e->>'product_id' as pid,(e->>'qty')::int as qty from jsonb_array_elements(p_cart) e order by 1 loop
  select * into b from public.ep_shop_products where product_id=rec.pid for update;
  if not found or not b.active or not b.authorized_for_direct_sale or rec.pid in ('3','mechanical-handwritten-notes') or (b.track_stock and b.stock_on_hand-b.reserved_units<rec.qty) then raise exception 'Book unavailable or insufficient stock'; end if;
  sub:=sub+b.price_paise*rec.qty;
 end loop;
 ship:=case when cfg.free_shipping_threshold_paise is not null and sub>=cfg.free_shipping_threshold_paise then 0 else cfg.shipping_fee_paise end;
 if p_expected_total is distinct from sub+ship then raise exception 'Quote changed; refresh checkout'; end if;
 insert into public.ep_shop_orders(id,request_hash,tracking_token_hash,customer_name,customer_email,customer_phone,shipping_address,pin,subtotal_paise,shipping_paise,policy_version,provider_order_id)
 values(p_id,p_request_hash,p_tracking_hash,p_name,p_email,p_phone,p_address,p_pin,sub,ship,cfg.policy_version,'EP-'||replace(p_id::text,'-',''));
 for rec in select e->>'product_id' as pid,(e->>'qty')::int as qty from jsonb_array_elements(p_cart) e order by 1 loop
  select * into strict b from public.ep_shop_products where product_id=rec.pid;
  insert into public.ep_shop_order_items(order_id,product_id,title,sku,qty,unit_paise,stock_tracked) values(p_id,b.product_id,b.title,b.sku,rec.qty,b.price_paise,b.track_stock);
  if b.track_stock then update public.ep_shop_products set reserved_units=reserved_units+rec.qty,updated_at=now() where product_id=b.product_id; end if;
 end loop;
 insert into public.ep_shop_order_history(order_id,action,actor) values(p_id,'reserved','server');
 return p_id;
end $function$;
revoke all on function public.ep_shop_reserve_order(uuid,text,text,text,text,text,jsonb,text,jsonb,bigint,text) from public,anon,authenticated;
grant execute on function public.ep_shop_reserve_order(uuid,text,text,text,text,text,jsonb,text,jsonb,bigint,text) to service_role;
revoke all on function public.ep_shop_accept_verified_payment(uuid,text,bigint,text) from public,anon,authenticated;
grant execute on function public.ep_shop_accept_verified_payment(uuid,text,bigint,text) to service_role;
revoke all on function public.ep_shop_release_unpaid(uuid,text) from public,anon,authenticated;
grant execute on function public.ep_shop_release_unpaid(uuid,text) to service_role;
-- Diagnostic receipts contain no customer details.
create table if not exists public.ep_sandbox_webhook_receipts (
 order_ref text primary key check(order_ref ~ '^EPT-[a-f0-9]{32} pgrst,'reload schema';
),
 event_type text not null check(event_type in ('PAYMENT_SUCCESS_WEBHOOK','PAYMENT_FAILED_WEBHOOK','PAYMENT_USER_DROPPED_WEBHOOK')),
 received_at timestamptz not null default now()
);
alter table public.ep_sandbox_webhook_receipts enable row level security;
revoke all on public.ep_sandbox_webhook_receipts from public,anon,authenticated;
grant select,insert,update on public.ep_sandbox_webhook_receipts to service_role;
-- Keep delivery state separate from legacy notification queue constraints.
create table if not exists public.ep_order_confirmation_delivery (
 order_id uuid primary key references public.ep_shop_orders(id),
 state text not null default 'sending' check(state in ('sending','accepted','failed','uncertain')),
 provider_message_id text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.ep_order_confirmation_delivery enable row level security;
revoke all on public.ep_order_confirmation_delivery from public,anon,authenticated;
grant select,insert,update on public.ep_order_confirmation_delivery to service_role;
commit;
notify pgrst,'reload schema';
