# Security Policy

## Supported versions

Security fixes are made on the active development branch and included in the next Windows release.

## Reporting a vulnerability

Please do not publish working exploits, passwords, tokens, Supabase secrets, or personal data in public issues. Use GitHub's private vulnerability reporting for this repository when it is enabled. Otherwise, contact the repository owner through a private GitHub channel and include a minimal reproduction, affected version, impact, and any logs with secrets removed.

## Project security controls

- The renderer runs with context isolation, sandboxing, Node integration disabled, restrictive Content Security Policy, and no embedded webviews.
- Renderer navigation is denied. External links are opened only after HTTPS URL validation.
- Supabase sessions are stored using the operating system-backed Electron safeStorage API.
- The client contains only the Supabase publishable key. Never add a Supabase service-role or secret key to the repository, installer, or renderer.
- Supabase authorization is enforced by Row Level Security; the public catalogue policy is separate from authenticated administrator checks.
- GitHub Actions uses read-only repository permissions for the Windows build, Dependabot keeps dependencies updated, and CodeQL scans JavaScript/TypeScript.

## Repository owner hardening checklist

Enable GitHub private vulnerability reporting, secret scanning and push protection where available. Protect `main` with required code scanning and build checks, required pull-request review, and no force pushes. Keep Supabase leaked-password protection enabled where the project plan supports it, and review the Supabase Security Advisor regularly.
