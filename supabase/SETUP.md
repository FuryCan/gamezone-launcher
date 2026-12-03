# GameZone Supabase backend

The GameZone Supabase project is provisioned and its database schema is deployed.

- Project ref: `styhqgcteiqpbpuciikh`
- Project URL: `https://styhqgcteiqpbpuciikh.supabase.co`
- Region: `eu-west-1`
- Plan: Free (the provisioning quote returned $0/month)

## Database

`schema.sql` creates the shared catalogue, profiles, roles, game updates and favorites. Row Level Security is enabled on all five public tables. Admin status is read from `public.user_roles`; it is never taken from renderer input or user-editable Auth metadata.

## Founder account (one global administrator)

The launcher deliberately has no public founder-registration flow. Create the one founder account as the project owner:

1. Open Supabase Dashboard > Authentication > Users > Add user.
2. Set the email to `<lowercase-username>@styhqgcteiqpbpuciikh.supabase.co`. For example, username `furycan` becomes `furycan@styhqgcteiqpbpuciikh.supabase.co`.
3. Set the founder password privately and mark the user as confirmed. This is an internal sign-in identifier, not an inbox; do not use it for member registration.
4. Open `bootstrap-admin.sql`, replace `CHANGE_ME@styhqgcteiqpbpuciikh.supabase.co` with that exact email, and run the script once in SQL Editor.
5. Verify the returned row has role `admin`.

The launcher founder login accepts the username (without the email domain) and the password. If Supabase Dashboard rejects this project-host alias as an email address, stop and use a real email address for the Auth user; the client mapping must then be adjusted to that exact address before login. Never send the founder password in chat, commit it, or add it to the repository.

Normal GameZone members register with their own real email address and password in the launcher. Email-confirmation behavior is controlled by Supabase Auth. For real user roll-out, configure a custom SMTP sender so verification messages can reliably reach members; Supabase's default email service is rate-limited and intended for limited testing. See the Supabase Auth email documentation: https://supabase.com/docs/guides/auth/auth-email-templates.

## Client key and session safety

The Electron client contains only the project's public publishable key. This key is intended for client use and is constrained by the deployed RLS policies. Never bundle a Supabase secret key or legacy `service_role` key into the launcher, GitHub repository, or release artifacts.

The refresh/access token session is stored in the Windows user's application data encrypted with Electron `safeStorage`. Raw credentials are not sent to the renderer process.

## Current implementation status

Launcher 0.5.0 is being implemented on `feature/supabase-cloud`:

- Shared published catalogue and game updates are read from Supabase.
- Admin catalogue and update writes go through authenticated Supabase REST endpoints and remain protected by RLS.
- Member registration/sign-in uses Supabase Auth; member profiles and favorites sync through the cloud.
- Guest profile and guest favorites remain local to the Windows user.
- Downloads, installed-game paths and launcher self-updates remain device-local.

The cloud integration must pass the branch build/tests and a Windows runtime sign-in test before it is merged into `main` or released. The existing 0.4.0 main branch is not changed by this work.
