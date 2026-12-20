# Metusk backend

This is this admin project's fresh backend: Next.js Route Handlers, TypeScript, PostgreSQL through `pg`, and SQLite for a local/single-server installation. No Designhub code, database, keys or records are imported.

## Local setup

Use Node 24.15 or newer:

```sh
npm ci
npm run auth:setup -- --local
npm run kyc:setup -- --local
npm run backend:setup
npm run dev
```

Setup is repeatable and preserves records. It creates category defaults and the visible 30-day Standard licence package; it does not insert sample products, customers, orders, transactions or sellers. Local setup creates an independent `COMMERCE_ENCRYPTION_KEY` in the Git-ignored `.env.local`. If licences already exist and their key is missing, setup refuses to replace it. Back up the original encryption keys separately from the database.

The admin screens now load commerce records from the server. Old browser preview data is preserved but is not an authoritative source and is not automatically imported. Browser preferences remain local.

## API access

All `/api/admin/*` reads/writes require a current database-backed admin session. Writes require a trusted Origin and reject cross-site requests. `localhost` and `127.0.0.1` aliases are allowed only in local development on the configured port. JSON bodies are bounded to 1 MB. Responses are private/no-store. Unauthenticated and non-admin callers receive 401/403.

`GET /api/admin/workspace` returns `{ source: "database", customers, licenses, csrfToken, gateway }`. Customer snapshots use `source: "live"`; payment/licence APIs also use `live` to mean server-managed data. Gateway mode is shown separately as `unconfigured`, `test` or `live`.

### Catalogue

| Endpoint | Method | Body / result |
| --- | --- | --- |
| `/api/admin/products` | GET | Database products (including `seo`), category names and versioned `categorySeo` map |
| `/api/admin/products` | POST | `{ name, category, price, status, seo? }` |
| `/api/admin/products/:id` | PATCH | Same fields plus `version` |
| `/api/admin/products/import` | POST | `{ products: [...] }`, 1–500, atomic |
| `/api/admin/categories` | GET / POST | POST `{ name, seo? }` |
| `/api/admin/categories` | PATCH | `{ name, version, seo }` updates an existing category's SEO |
| `/api/admin/products/:id/seller` | POST | `{ sellerId }`, or `null` for platform ownership |

Prices are validated decimal INR, stored as integer paise. IDs/authors/timestamps are assigned by the server. Product versions prevent stale overwrites. Names/categories are normalized and duplicate imports roll back completely. Sales counts update atomically with confirmed captures/full refunds. Existing orders retain their seller, price, commission and package snapshots when catalogue settings change.

SEO uses `{ title, description, slug, imageAlt }`, limited to 70/320/120/200 characters respectively. Slugs must use lowercase letters, numbers and single hyphens; Unicode letters are supported. Blank title, slug and alt text use the entity name. Imports without SEO generate unique slugs; explicitly duplicated slugs return 409. Product updates that omit `seo` preserve existing SEO. Category SEO has its own `version` to reject stale updates. Repeat `npm run backend:setup` when deploying this change: the additive SEO table backfills existing products/categories without replacing their records or customized metadata.

In the current admin preview, product and category SEO persist in browser storage. Edit a product's **Search engine optimization (SEO)** section, or use **Products → Category SEO**. The search preview uses an example domain. These fields do not publish pages: the separate public storefront must consume them for page metadata, URLs and main-image alt text. Existing published URL changes require redirects in that storefront. The admin itself remains `noindex`.

### Customers and orders

| Endpoint | Method | Body / result |
| --- | --- | --- |
| `/api/admin/customers` | GET | Customer/order/activity snapshot |
| `/api/admin/customers` | POST | `{ name, email, country }` |
| `/api/admin/customers/:id` | GET | `{ state, version }`, persisted notes |
| `/api/admin/customers/:id` | PATCH | `{ state, version }`; note authors/timestamps are server-owned |
| `/api/admin/orders` | GET | Customer/order snapshot |
| `/api/admin/orders` | POST | `{ customerId, productId, requestId }` |
| `/api/admin/orders/:id/checkout` | POST | `{}`; creates/reuses a Razorpay order and returns public checkout parameters |
| `/api/admin/orders/:id/reconcile` | POST | `{ providerOrderId }`; recovery after a lost provider-order response |

The current UI sells one design per order. Only Published designs priced at least INR 1 can enter paid checkout. The server selects the price and active default package; a caller cannot set a paid status or change the amount. Repeating a request ID for the same actor and input returns the original order. Reusing it for a different purchase returns 409. There is no manual "mark paid" bypass.

Customer creation creates a contact record, not an admin/buyer login. The buyer endpoints below bind a contact to the authenticated user only after verified email ownership. They never accept a browser-supplied identity as authorization.

### Payments and refunds

| Endpoint | Method | Body / result |
| --- | --- | --- |
| `/api/admin/payments` | GET | `{ source: "live", asOf, records }` |
| `/api/admin/payments/:id/capture` | POST | `{}` |
| `/api/admin/payments/:id/refund` | POST | `{ reason }`, full refund |
| `/api/admin/payments/reconcile` | POST | `{}`, checks up to 100 pending operations and resumes saved refund requests |
| `/api/webhooks/razorpay` | POST | Original signed Razorpay body, provider event ID |

Payment mutations/reconciliation additionally require `X-CSRF-Token` from the workspace response. Capture/refund require `Idempotency-Key: payment-{capture|refund}-{paymentId}`. Gateway credentials and webhook secrets stay server-side. Missing credentials return a clear 503, never simulated success.

Before capture/refund, the backend fetches canonical provider state and verifies the stored order, provider IDs, exact amount and INR currency. Raw-body HMAC verification and persisted event deduplication protect webhooks. Captures create the licence, sales counter and seller credit in one transaction. Repeated/out-of-order notifications cannot reissue a licence, duplicate earnings or regress a refunded order.

Refund requests remain pending until the provider reports `processed`. Each attempt persists its provider idempotency identity and original payload. An ambiguous response is retried with that same identity; a confirmed failure permits a new attempt. The worker resumes saved refund requests. A processed refund appends a ledger deduction and revokes access. External partial refunds are recorded in exact paise, hold access/payout release for review, and reconcile to a full reversal without rounding drift. The admin refund action currently requests a full refund only.

Lost checkout creation responses are deliberately not retried blindly: recover the existing Razorpay order ID from the merchant dashboard using its receipt (the local order ID), then call the reconcile endpoint. It checks receipt, amount and currency before attachment.

### Licences

| Endpoint | Method | Body |
| --- | --- | --- |
| `/api/admin/licenses` | GET | Packages and masked keys |
| `/api/admin/licenses/package` | POST | `{ id?, name, validityDays, active, requestId }` |
| `/api/admin/licenses/default` | POST | `{ id, requestId }` |
| `/api/admin/licenses/issue` | POST | `{ orderId, packageId, requestId }` |
| `/api/admin/licenses/renew` | POST | `{ id, packageId, requestId }` |
| `/api/admin/licenses/revoke` | POST | `{ id, reason, requestId }` |
| `/api/admin/licenses/reveal` | POST | `{ id }`, audited full key |
| `/api/admin/licenses/verify` | POST | `{ key, customerId, productId }` |

Key hashes and AES-GCM-encrypted originals are stored server-side. Normal lists/exports contain masked keys; full-key reveals are authorized and audited. Production keys are not saved in localStorage. Mutations persist request IDs, including renewals, so a response retry cannot add validity twice. Only an eligible confirmed purchase can receive a licence. Refund/revocation/expiry and payment reconciliation are enforced on protected downloads using server time. Editing a package does not rewrite old expiry dates. Expiry cannot disable files already downloaded by a buyer.

### Sellers and payouts

| Endpoint | Method | Body / result |
| --- | --- | --- |
| `/api/admin/sellers` / `/api/admin/seller-finance` | GET | Seller profiles, ownership, policy, ledger, allocations and payout states |
| `/api/admin/sellers/:id/connect` | POST | `{ accountId, productConfigId }` |
| `/api/admin/sellers/:id/hold` | POST | `{ reason }`; empty removes only the manual hold |
| `/api/admin/seller-finance/policy` | POST | `{ commissionPercent, anchorLocal, timezone, enabled }` |
| `/api/admin/seller-finance/run` | POST | `{}`, run/reconcile due work |
| `/api/admin/seller-finance/payouts/:id/cancel` | POST | `{}`, cancel an unsent queued reservation only |
| `/api/admin/seller-finance/payouts/:id/reconcile` | POST | `{ providerTransferId }`, attach a matching tagged transfer |

All Sellers is an account/ownership/earnings directory, separate from the KYC review queue. An authenticated seller profile or a KYC submission creates the directory entry. Admin KYC approval and provider activation remain separate checks.

Commission and cycle anchor start unconfigured. Seller orders require a saved commission policy before checkout. The supported policy is a percentage of the gross design price, rounded to nearest paise; it makes no seller deductions for gateway fees/taxes. The UI states this explicitly. Every sale stores its rule; refunds reverse that rule. Future policy changes do not rewrite old earnings.

Route onboarding/merchant approval happens with Razorpay. Connect an activated Linked Account/product configuration using the admin. The backend fetches provider state and matches seller email and the full bank destination against approved encrypted KYC, preserving leading zeroes. Only provider-verified references and KYC versions are stored in commerce records; full bank details are not returned. A KYC/bank version change blocks future payouts. Each release rechecks provider activation, destination, KYC, manual/refund holds and available balance.

All sellers share the owner's anchor and IANA timezone, every **15 calendar days**, with adjacent half-open cutoffs. Missed cycles are caught up after restart. Financial transitions use SQLite transactions or PostgreSQL transaction/advisory locks; unique allocations prevent concurrent workers from reserving the same earning twice. Funds are transferred through the documented idempotent Route direct-transfer operation using a saved payout identity/destination. An unknown response keeps its reservation; no new identity is invented. Provider failure/full reversal releases allocations once. Partial reversals remain held for review. A processed transfer is not labelled settled until provider settlement confirmation.

Run the server worker with:

```sh
npm run backend:worker
```

Deploy it through an always-on scheduler, for example once per minute in the project directory, using the same database, secrets and persistent storage. It processes a bounded batch and exits; it is not a browser timer. Saved refunds are reconciled even when seller scheduling is paused. `PAYOUTS_ENABLED=1` is a separate explicit server activation switch, and the saved policy must also be enabled. Both are currently off/unconfigured locally. Configure/approve the merchant's Route direct-transfer use case before enabling live release. Chargeback/dispute adjudication and tax withholding are not automated; use a manual seller hold pending reconciliation.

### Private files

| Endpoint | Method | Body / result |
| --- | --- | --- |
| `/api/admin/products/:id/uploads` | GET | Private file metadata |
| `/api/admin/products/:id/uploads` | POST | Raw PNG/JPEG/PDF/ZIP, MIME Content-Type, URL-encoded `X-File-Name` |
| `/api/admin/uploads/:id` | GET | Authorized attachment download |
| `/api/admin/uploads/:id/rescan` | POST | `{}`, scan a quarantined file |

Maximum 25 MB; extension/signature/type are checked, paths are server-generated, files are private, permissions are restricted, and downloads check size/SHA-256. Archives are stored as attachments and never extracted. `UPLOAD_SCANNER_PATH` must point to an installed ClamAV `clamscan` executable. Without a scanner, uploads are quarantined and unavailable to customers; admin/owner downloads remain protected attachments. A successful scan releases the file. The local scanner is not installed/tested yet.

`UPLOAD_STORAGE_PATH` is required in production and must be a persistent private volume outside `public` and `.next`. KYC keeps its separate encrypted storage and `SELLER_STORAGE_PATH`. This deployment uses a persistent Node server/volume; object-store and ephemeral/serverless file delivery adapters are not implemented.

### Buyer/seller integration

These endpoints use this backend's verified session boundary:

- `GET /api/commerce/account`: own customer, orders, masked licences and eligible scanned file metadata; records real authenticated activity.
- `POST /api/commerce/orders`: `{ productId, requestId }`, customer derived from session.
- `POST /api/commerce/orders/:id/checkout`: own order only.
- `POST /api/commerce/licenses/verify`: `{ key, productId }`, customer derived from session.
- `POST /api/commerce/licenses/reveal`: `{ id }`, own licence only.
- `GET /api/commerce/uploads/:id`: verified eligible buyer download.
- `POST /api/seller/profile`: `{ storeName }`, seller derived from session.
- `GET /api/seller/earnings`: only the current seller's ledger/payouts.
- `POST /api/seller/products/:id/uploads`: only the current seller's assigned product.
- Existing `/api/seller/kyc` and admin review/document routes remain in [SELLER-KYC.md](SELLER-KYC.md).

The existing Designhub website has not been edited or connected. Its old JWT/session must not be accepted implicitly. Integrate the fresh storefront with this backend's verified identity/session and trusted-origin boundary (or a deliberately implemented server-to-server identity bridge). Customer email verification delivery and storefront checkout UI are integration work, not provided by the current admin signup page. Pending/admin registration does not grant admin access to buyers/sellers.

### Analytics

`GET /api/admin/analytics?period=week|month|quarter|year` aggregates actual captures, processed refunds, net collections, paid/pending orders, customers, authenticated activity and top designs. Buckets use UTC. Dashboard/CRM analytics refresh every 30 seconds and export the actual timeline. It does not invent sessions, ad performance, forecasts or visitor counts for the disconnected website.

## Deployment and verification

1. Provision this project's own PostgreSQL database (or durable single-server SQLite), authentication and KYC configuration.
2. Set independent encryption keys and persistent private storage paths; back them up.
3. Run auth/KYC/backend migrations before serving traffic.
4. Configure isolated Razorpay **test** credentials and webhook secret. Point the public HTTPS webhook URL at `/api/webhooks/razorpay`; subscribe to payment authorized/captured/failed and refund created/processed/failed notifications. Localhost alone is not a public webhook target.
5. Complete merchant/Route onboarding and provider bank verification. Save commission, cycle anchor and timezone; run duplicate/retry/refund/settlement checks in test mode.
6. Install/test the malware scanner; rescan quarantined deliverables. Deploy the worker scheduler.
7. Use a separate live database/storage/key configuration for production. The first provider operation binds a database to its Razorpay key ID; changing test/live account keys on those records is rejected. Activate live funds only after explicit owner authorization.

`npm test`, `npm run check`, `npm run build` cover the implementation. Isolated SQLite/provider-mock tests exercise persistence, authoritative integer money, signatures, replay/concurrency, refunds, package/renewal idempotency, ownership, files, bank/KYC version holds, calendar boundaries, payout retries/reversals and analytics. Local authenticated HTTP checks exercise real Next routes and private upload/download. No real gateway payment/refund/transfer has been sent. A deployed PostgreSQL service, actual merchant webhooks, scanner execution and browser interaction still require environment verification.

Admin snapshots currently load all catalogue/customer/order/licence records; add server-side pagination before 5,000 records. JSON imports stay bounded to 500 products. Configure database/file backups, access restrictions and retention for your deployment.

Provider contracts checked against [orders](https://razorpay.com/docs/api/orders/create), [capture](https://razorpay.com/docs/api/payments/capture), [refunds](https://razorpay.com/docs/api/refunds/create-normal), [idempotent direct transfers](https://razorpay.com/docs/api/payments/route/direct-transfers-idempotent-request), [Route configuration](https://razorpay.com/docs/api/payments/route/fetch-product-config) and [webhook validation](https://razorpay.com/docs/webhooks/validate-test).
