# GameZone Supabase backend

The production Supabase project for GameZone has been provisioned and the database schema in `schema.sql` has been applied.

- Project ref: `styhqgcteiqpbpuciikh`
- Project URL: `https://styhqgcteiqpbpuciikh.supabase.co`
- Region: `eu-west-1`
- Plan: Free (the project quote returned $0/month at provisioning)

## Database

Run `schema.sql` in Supabase SQL Editor only when creating a fresh project or intentionally reapplying the idempotent schema. It creates:

- `profiles`: user display profiles
- `user_roles`: server-checked admin role assignments
- `games`: shared game catalogue
- `game_updates`: published game patches
- `favorites`: per-account favorites

RLS is enabled on every public table. The admin check reads `user_roles`; it does not trust user-editable metadata.

## Founder account

The launcher still needs its cloud-auth integration before a founder or member should register. Do not create a local founder account in the current 0.4.0 launcher expecting it to work across devices.

After the cloud-auth UI is implemented:
1. Create/sign in to the intended founder Auth account.
2. In Supabase SQL Editor, replace the email in `bootstrap-admin.sql` with the exact Auth email and run it once.
3. Verify the account appears as `admin` in `public.user_roles`.

Only the project owner should run the bootstrap SQL. Normal launcher users cannot grant themselves the admin role.

## Client key safety

The Electron client may contain only the Supabase Project URL and the public publishable key. Never bundle a Supabase secret key or legacy `service_role` key into the launcher, GitHub repository, or release artifacts.

## Current implementation status

The backend schema is deployed. The existing 0.4.0 application still uses LocalStore for its profile, founder session, catalogue, favorites and patches. The next application change must replace those paths with Supabase Auth and RLS-protected queries, then add a cloud-connection indicator and cross-device synchronization.

Guest profiles can remain local by default. A signed-in GameZone member's profile and favorites will be cloud-backed. Anonymous Supabase sign-in can be enabled later if cross-device guest persistence is desired, but anonymous users cannot recover their account after losing their local session.
