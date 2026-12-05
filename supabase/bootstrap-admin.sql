-- GameZone founder bootstrap
-- 1) In Supabase Dashboard > Authentication > Users, create the founder user.
-- 2) Use this email format: <lowercase-username>@styhqgcteiqpbpuciikh.supabase.co
--    Example: furycan@styhqgcteiqpbpuciikh.supabase.co
-- 3) Set the password privately and mark the account as confirmed.
-- 4) Replace the placeholder below with the exact email, then run in SQL Editor.
-- Never put a password or a secret/service_role key in this file.
insert into public.user_roles (user_id, role)
select id, 'admin'
from auth.users
where lower(email) = lower('CHANGE_ME@styhqgcteiqpbpuciikh.supabase.co')
on conflict (user_id) do update set role = excluded.role;

-- Verify the assigned administrator:
select u.email, r.role
from auth.users u
join public.user_roles r on r.user_id = u.id
where r.role = 'admin';
