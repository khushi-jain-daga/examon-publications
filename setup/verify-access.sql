-- Run as project SQL administrator AFTER applying the schema. These are inspection queries, not substitutes for role tests.
select schemaname,tablename,rowsecurity from pg_tables where schemaname='public' and tablename like 'ep_publication_%' order by tablename;
select tablename,policyname,roles,cmd,qual,with_check from pg_policies where schemaname='public' and tablename like 'ep_publication_%' order by tablename,policyname;
select policyname,roles,cmd,qual,with_check from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'ep_media_%';
select id,public,file_size_limit,allowed_mime_types from storage.buckets where id='ep-publication-media';
-- Test the real API with separate authorised users. Owner can publish; editor cannot publish; reviewer cannot write draft; nonmember cannot read draft; unauthenticated client can read only the live snapshot. Anonymous event insert must fail until analyticsEnabled is explicitly true. Unapproved or draft books must never appear in the live payload.
