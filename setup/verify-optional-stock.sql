-- Read-only checks after setup/optional-stock.sql, in the dedicated project.
select table_name,column_name,data_type,column_default
from information_schema.columns
where table_schema='public' and ((table_name='ep_shop_products' and column_name='track_stock') or (table_name='ep_shop_order_items' and column_name='stock_tracked'))
order by table_name;
select relname,relrowsecurity as rls_enabled from pg_catalog.pg_class where oid in ('public.ep_sandbox_webhook_receipts'::regclass,'public.ep_order_confirmation_delivery'::regclass);
select proname,pg_get_functiondef(oid) like '%stock_tracked%' as uses_tracking_snapshot
from pg_catalog.pg_proc where pronamespace='public'::regnamespace and proname in ('ep_shop_reserve_order','ep_shop_accept_verified_payment','ep_shop_release_unpaid');
