# Admin authentication

The sign-in page is `/auth/sign-in-simple/` and Create account is `/auth/sign-up-simple/`. An unauthenticated request for `/`, including bookmarked dashboard views, redirects to sign-in before rendering the admin workspace. Better Auth validates passwords and database-backed sessions on the server. New registrations receive the server-controlled `pending` role and see `/auth/access-pending/`; only approved `admin` accounts can open the workspace. Client-supplied roles and attempts to promote an account are rejected or ignored by the auth schema.

The login page has an unchecked **Remember me for 7 days** checkbox. Checked logins use a persistent cookie and a seven-day session. Unchecked logins use a browser-session cookie and expire on the server after eight hours. New registrations also use a browser-session cookie. Browser session-restoration settings can restore session cookies, so the server expiry remains the authoritative limit. Signing out deletes the server session immediately; an old cookie cannot restore it. The workspace rechecks the session on focus and every minute. Login attempts are limited to five per minute and account registrations to three per minute per client IP, with counters kept in the database. Production cookies are HttpOnly, SameSite=Lax and Secure over HTTPS. The app validates the configured origin and does not accept arbitrary redirect destinations.

## Local setup

Use Node.js 24.15 or newer:

```sh
npm ci
npm run auth:setup -- --local
npm run dev
```

Local setup generates a random server secret, a SQLite database in `.data/` and a local administrator. Its generated credentials are in `.openai/local/admin-login.txt`, with owner-only file permissions. `.env.local`, `.data/` and `.openai/local/` are excluded from Git. Local setup is a one-time step; rerunning it does not overwrite an existing account. Do not upload these local files to production.

HTTP development accepts `localhost`, `127.0.0.1` and `[::1]` on the configured port as trusted local origins. Cookies belong to the address used to sign in, so use that same address when returning to a remembered session. Production trusts only the configured origin.

## Deployment

This application needs a Node.js server runtime. Vercel and other serverless Node hosts need PostgreSQL. A single Node server may use SQLite if its database file is on a persistent disk. Static hosting, including the old `out/` Sites preview, cannot run this authentication implementation. Cloudflare Workers needs its own runtime adapter and database binding before deployment there.

Set the following server environment variables using `.env.example` as a guide:

| Variable | Required value |
| --- | --- |
| `BETTER_AUTH_URL` | Exact HTTPS origin, such as `https://admin.example.com`; no path or wildcard |
| `BETTER_AUTH_SECRET` | A unique cryptographically random secret of at least 32 characters |
| `DATABASE_URL` | Production PostgreSQL connection string; use the provider's authenticated TLS configuration |
| `AUTH_DATABASE_PATH` | Alternative to PostgreSQL on a single Node server: absolute SQLite path on a persistent disk |

Generate a secret without adding it to source control:

```sh
node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('base64url'))"
```

From a trusted terminal with the production environment variables set, run migrations and provision the production administrator:

```sh
npm ci
npm run auth:migrate
npm run auth:setup
npm run build
npm start
```

`auth:setup` prompts for the administrator's email, name and password, and provisions an approved administrator. Password entry is hidden and must contain 12–128 characters. On serverless hosting, run the migration and setup commands once from a trusted terminal against the production database, then use `npm run build` as the host's build command. Do not run administrator creation on every deployment. Authentication tables use a `metusk_admin_` prefix to avoid collisions with an existing marketplace schema.

The reverse proxy must replace the `X-Forwarded-For` header with the actual client address and prevent direct public access to the Node origin. Better Auth relies on this address for IP-based throttling. Keep the database persistent and backed up; serverless functions must not use their temporary local filesystem as the auth database.

## Approve a registered account

From a trusted terminal connected to the correct environment:

```sh
npm run auth:approve -- --email person@example.com
```

This approves the existing account without changing its password. The account owner can select **Check access** on the pending screen to open the workspace. Signing in before approval always leads to the pending screen. Accounts created with `auth:setup` are approved immediately.

## Password recovery

The workspace owner can reset an administrator password from a trusted terminal with the corresponding database and secret configured:

```sh
npm run auth:reset
```

This prompts for the administrator's email and new password, then revokes existing sessions. It does not send email or expose a public reset link. Social sign-in buttons are omitted because no OAuth providers have been configured.

## Marketplace integration

This is working authentication for this admin application. Products, categories, customers, orders, payments, licences and seller finance use this project’s database APIs; see [BACKEND.md](BACKEND.md). Browser preferences remain local. This fresh backend is developed within this admin project; the website repository is not reused. Future protected API routes must verify the server session and the `admin` role before reading or changing private data; hiding a navigation item is not authorization.
