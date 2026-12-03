-- Run this only AFTER you have registered your own account in GameZone.
-- Replace the email below with the exact email address of your account.
-- Run in Supabase Dashboard > SQL Editor as the project owner.

insert into public.user_roles (user_id, role)
select id, 'admin'
from auth.users
where lower(email) = lower('furycanm@styhqgcteiqpbpuciikh.supabase.co')
on conflict (user_id)
do update set role = excluded.role;

-- Verify that exactly your account has the admin role:
select u.email, r.role
from public.user_roles r
join auth.users u on u.id = r.user_id
where r.role = 'admin';
