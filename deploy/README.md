# Hostinger VPS deployment

`admin.metusk.com` uses its own Node.js 24 runtime under `/opt/metusk-admin/node`, a `metusk-admin` system account, the `metusk-admin.service` systemd service, and a loopback-only listener on port 3002. Existing websites and their Node runtime are separate.

Source releases live in `/opt/metusk-admin/releases/<commit>`; `/opt/metusk-admin/current` selects the deployed release. Run `npm ci --include=dev --no-audit --no-fund` with the isolated Node runtime and build the release before changing this symlink. Build-time TypeScript dependencies are needed even when `NODE_ENV=production`. Keep the previous release for rollback. Deployments are currently manual; pushing to GitHub alone does not update the VPS.

Production settings are stored only in `/etc/metusk-admin.env` with root-only permissions. Use `.env.example` for variable names, generate independent secrets for this environment, and set these paths:

```text
BETTER_AUTH_URL=https://admin.metusk.com
AUTH_DATABASE_PATH=/var/lib/metusk-admin/auth.sqlite
SELLER_STORAGE_PATH=/var/lib/metusk-admin/sellers
UPLOAD_STORAGE_PATH=/var/lib/metusk-admin/uploads
PAYOUTS_ENABLED=0
```

Back up the persistent database, private uploads, and encryption keys separately. Never copy development databases, `.env.local`, or saved development passwords to the VPS.

With production environment variables loaded, run `npm run auth:migrate`, `npm run kyc:setup`, and `npm run backend:setup` using the isolated Node runtime. Provision or approve only the owner's chosen production account; public registrations remain pending. The UI retains its requested demo mode until storefront integration is separately completed.

Install the service file in `/etc/systemd/system/`. Install the nginx configuration in `sites-available`, link it in `sites-enabled`, and run `nginx -t` before reloading. After DNS resolves to the VPS, use the existing Certbot account to obtain the subdomain certificate and enable HTTPS redirection. Keep Certbot renewal enabled.

Verify the HTTPS login page, unauthenticated API rejection, sign-in/sign-out, service restart, and existing website responses after deployment. Roll back the `current` symlink and restart `metusk-admin.service` if this release fails; database changes require their own migration/backup review.
