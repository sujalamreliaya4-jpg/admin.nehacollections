# Neha Admin

A single-store Next.js + React + TypeScript admin for Neha Collection physical products, INR prices, locally hosted Geist fonts and the existing dashboard design pattern. The fresh backend uses PostgreSQL in production or SQLite for local/single-server use; the Designhub repository is not reused.

Typography uses 14px/21px body and controls, 18px/28px headings, 20px/28px summary values, and 12px/16px table headers, badges and chart axes. Light/dark preferences, keyboard navigation and responsive layouts are retained.

## Run locally

Requires Node.js 24.15 or newer.

```sh
npm ci
npm run auth:setup -- --local
npm run kyc:setup -- --local
npm run backend:setup
npm run dev
```

Optional local sample data: run `npm run demo:seed` to add 12 DEMO products, 20 synthetic customers and 45 physical orders across fulfillment states. This command is blocked in production/PostgreSQL/non-localhost environments, preserves existing owner records, and does not duplicate samples on rerun. Sample pickup details, receipts and AWBs are fictional; replace them before real use. A private pre-seed SQLite backup is kept in `.openai/local/before-retail-demo.sqlite`.

Open the printed local URL. The random local admin credentials are in the Git-ignored `.openai/local/admin-login.txt`. There is no hardcoded production account. Pages are bookmarkable with fragments such as `#products`, `#orders`, `#seller-earnings` and `#seller-payouts`.

**Products → Collections** (`#collections`) manages website product sections with a name, title/subtitle, image/alt text, description, unique slug, block identifier, link, Draft/Published status, rank and selected products. Collections save to the database separately from product categories; a product can belong to several collections. Lower ranks appear first. Run `npm run backend:setup` once when upgrading to create the collection table. The public website still needs to be connected to use these sections; publishing here saves their intended status without changing an external website.

## Included

- Physical products with photo gallery/thumbnail/alt text, descriptions/specifications, MRP, size/color variants, editable size chart, parcel defaults, low-stock warnings and reversible archive.
- Product SKU and inventory, available/sold-out state, versioned edits and CSV stock import.
- Private customer carts, multiple-item orders, server-calculated delivery charges and immutable delivery addresses.
- Single-store All Orders, parcel/courier/AWB entry, manual tracking/status and bulk printable dispatch slips.
- Product/catalogue, cart and order APIs are ready for a separately designed website. The earlier basic `/shop` test screen is retained; no new customer website/product page is included.

Legacy backend services retained separately:

- Database catalogue, categories, versioned product editing and atomic CSV imports (500 products / 1 MB).
- Product/category SEO titles, descriptions, unique URL slugs, main-image alt text and a live search appearance preview. Open a product editor or **Products → Category SEO**; public website integration is separate.
- Persistent customers and notes, pending orders with server-owned prices and idempotent creation.
- Razorpay order/capture/full-refund APIs, signed webhooks, durable reconciliation and integer-paise accounting.
- Server-issued hashed/encrypted licence keys, packages, renew/revoke/verify/reveal APIs and protected downloads.
- Separate seller directory/KYC queue, encrypted KYC/proofs and existing review workflow.
- Design ownership, append-only seller earnings/refund ledger, commission versions, common 15-calendar-day payout cycles and a persistent server worker.
- Private design uploads, scanner quarantine/release and purchase/licence checks on customer downloads.
- Database analytics for captures, refunds, orders, customers and authenticated activity, refreshing every 30 seconds.

The original dashboard card/chart layout is retained and now includes physical orders and recorded receipts. Its top cards show average order value, items per paid order, average revenue and total saved customers. The admin uses persisted physical catalogue, customer orders and inventory. The optional local demo seed adds identifiable sample records for development; see the demo section below. Open `/shop` for the included customer catalogue, server-saved cart, quantities, delivery address checkout and private order history. Customer signup/sign-in links preserve the store destination. Seller registration routes are disabled; legacy seller/licence data remains preserved separately.

Configure **Orders → Shipping settings** first: pickup/return name, mobile, full address, PIN, flat delivery charge and an optional free-delivery threshold. Add categories/products with a unique SKU and available stock, or use the six-column CSV template (`name,category,price,status,sku,stock`). Old four-column imports still work; omitted SKU is generated and omitted stock starts at 0 (sold out).

Customer checkout creates a multi-item order, calculates current prices and configured shipping on the server, and reserves stock transactionally. Cart changes alone do not reserve stock. Cancellation before dispatch releases stock once; product/order versions prevent stale edits. Submitted unpaid orders keep their reservation until the owner confirms/cancels them; automatic payment-window expiry is not implemented.

**All Orders** shows customer items/quantities, address, totals, payment and fulfillment separately. Progress through New → Confirmed → Packed → Ready to ship → Shipped → Out for delivery → Delivered. Enter the actual externally booked courier/AWB and parcel weight/dimensions. Print single/bulk eligible **manual dispatch slips** using browser Print/Save PDF. These slips do not contain a courier-generated barcode, book a pickup or mark parcels shipped. An optional HTTPS official-label/tracking link can be saved per order. Courier tracking/status updates are manual until a provider is selected and integrated.

Online payment collection for these physical orders is not connected. Checkout clearly states that payment is arranged separately with the store. The owner can record a previously received offline payment with its reference; this does not collect money. Paid orders cannot be cancelled through this screen until their payment is reconciled/refunded outside the app. Existing Razorpay/digital-commerce services remain separate and are not presented as integrated physical checkout payments.

Payments/Invoices also show physical orders as offline records, with quantities and delivery charges. Pending orders are marked unpaid; capture/refund buttons are unavailable for offline records. **View tracking** in an order opens `/orders/{id}/tracking`: administrators may view all orders, while customers may view only their own. The page displays the current saved status, courier/AWB and dated history; refresh retrieves the latest store update. No automatic courier polling or webhook feed is connected.

See [BACKEND.md](BACKEND.md) for endpoint contracts, deployment, provider setup and current boundaries, [AUTHENTICATION.md](AUTHENTICATION.md) for administrator access/recovery, and [SELLER-KYC.md](SELLER-KYC.md) for KYC storage/review.

## Checks and deployment

```sh
npm test
npm run check
npm run build
npm run backend:worker
```

Deploy with `npm start` on a Node server with its own persistent database and private storage. The worker is a bounded server job; schedule it independently of the browser. Static Sites/out-folder hosting cannot run this backend.

Razorpay keys/webhooks, approved Route accounts, commission/cycle settings, ClamAV and the production scheduler still need deployment configuration. Funds remain disabled until configured/explicitly activated. The existing website's authentication/checkout is not connected. Test and live environments must use separate databases/storage; no real money has been moved during development.

See [product features usage](artifacts/product-features-usage.md) for photos, variants, size charts, archive, low-stock alerts and migration limits.
