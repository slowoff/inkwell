-- Phone cam: no public access any more. The bucket was public and anyone could read, replace or upload files.
-- The stored photo and the phonecam_msg row are kept. cam/index.html stops working until it uses a login.
update storage.buckets set public = false where id = 'phonecam';
drop policy if exists "phonecam anon select" on storage.objects;
drop policy if exists "phonecam anon insert" on storage.objects;
drop policy if exists "phonecam anon update" on storage.objects;
drop policy if exists "phonecam_msg anon read" on public.phonecam_msg;
