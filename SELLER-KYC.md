# Seller KYC

The app now has server-backed KYC storage, a seller form component and an admin review workflow. The intended seller entry is the existing website account after login; approval happens in this admin. It supports Indian individual designers and sole proprietors. Admin review does not change admin permissions or itself verify a provider bank destination. The commerce backend separately fetches activated Route account/product configuration and matches its bank details against the current approved KYC; see [BACKEND.md](BACKEND.md). Live merchant/Route setup remains unconfigured.

## Open the feature

- Admin: `/#seller-kyc` → **Sellers → Seller KYC**.
- Directory: `/#all-sellers` → **Sellers → All Sellers** shows authenticated seller profiles and KYC-derived entries with design ownership, earnings and settlement readiness. It is separate from the KYC submission queue; an account without KYC can appear after saving its seller profile. An empty database does not generate sample sellers.
- Seller entry: the website's existing login/account page. There is no separate seller signup/sign-in in this admin app.
- Seller form component and review status: `app/seller/kyc/kyc-form.tsx`; its staging route is `/seller/kyc`.

The admin screen only lists and reviews submissions; it does not create seller accounts or expose a seller signup/form button. The seller form must be mounted in the website account area and its APIs connected to that website's authenticated seller session. The website backend is not available in this workspace, so this login integration is pending. The current submission APIs enforce ownership using this app's session boundary for local testing; an email or seller ID from the browser must never replace server-verified website identity. The staging route sends anonymous visitors to the website and administrators back to the review screen.

## Setup

After the existing authentication setup:

```sh
npm run kyc:setup -- --local
npm run dev
```

Local setup creates a separate random `KYC_ENCRYPTION_KEY` and a `SELLER_STORAGE_PATH` pointing to `.data/sellers` in the Git-ignored `.env.local`, and adds KYC tables to the existing local database. It also synchronizes any existing seller records into private folders. It never prints the key or replaces an existing configured key. Restart an already-running server after initial setup.

For production, configure the existing persistent auth database, `KYC_ENCRYPTION_KEY` (32 random bytes encoded as 64 hexadecimal characters) and `SELLER_STORAGE_PATH` (a dedicated private persistent directory, for example `/var/lib/metusk-admin/sellers`). Production requires an explicit folder path. Run `npm run kyc:setup` before serving KYC requests. All instances must share the database, key and persistent seller storage volume; ephemeral serverless filesystems are unsuitable for this folder-based arrangement.

Back up the database, seller storage directory and encryption key, keeping the key separately. Losing or replacing the key makes existing encrypted submissions and proofs unreadable. Key rotation requires a planned decrypt/re-encrypt migration; changing the environment value is not a rotation procedure. Never put this key in a `NEXT_PUBLIC_` variable or a client bundle.

## One private folder per seller

The first successful KYC submission creates a folder named with the seller's stable KYC ID, not their name, email, PAN or bank number:

```text
SELLER_STORAGE_PATH/
  <seller-id>/
    seller-info.enc
    documents/
      pan-proof-<document-id>.enc
      bank-proof-<document-id>.enc
    versions/
      <revision-id>.enc
```

`seller-info.enc` is an encrypted snapshot containing seller identity, all submitted KYC/bank fields, consent, review status/notes, review/download history and the metadata of current and archived proofs. Each `.enc` document contains its encrypted original image bytes. Previous proof files remain in the same seller's document directory. Each submission, review and proof download updates the snapshot and retains a version. Website registration/login, product catalogue, sales and payouts are not connected yet and therefore cannot be included in these snapshots.

Directories use owner-only `0700` permissions and files use `0600`. Filenames use validated IDs, writes use temporary files plus atomic rename and filesystem synchronization, and symbolic-link/traversal destinations are rejected. Inside this app, only `.data` may be used; public folders and build/source directories are rejected.

The database retains the authoritative encrypted records for filtering, review and recovery. A durable synchronization record is committed with each KYC change. Only committed data is copied into folders. A failed filesystem write keeps the database submission intact and reports **Sync pending** in the admin. Reading that seller's detail retries the synchronization; `npm run kyc:setup` retries all sellers and backfills existing records. A missing folder can be reconstructed from the database's current information, audit history and stored proofs. Retained historical snapshot versions also need their own folder backup.

Files remain encrypted on disk. Use the protected admin/seller views and proof downloads for normal access; editing these files does not update the application database.

## Seller submission

The form captures store/legal names, seller type, signed-in account email, phone, postal address, PAN, bank name, account holder, account number and IFSC. Email and ownership come from the authenticated session. Account numbers remain strings, preserving leading zeroes.

The seller uploads a PAN photo and bank proof. Both must be actual JPG/PNG images of up to 2 MB each. File names are generated by the server. PDFs, SVGs and other document types are rejected.

The seller explicitly confirms accuracy and consents to storage/review. The current consent version and timestamp are saved, and each submission is audited. Production seller terms, privacy notice and retention policy still need the owner's approved content.

PAN and IFSC checks validate format only. The form makes no claim that a structurally valid number is verified.

## Admin review

- Pending review: a seller submitted or updated their KYC.
- Changes requested: the reviewer explains what must be corrected.
- Admin approved: the reviewer approved this submission; Razorpay verification remains **Not connected**.
- Rejected: the reviewer records the rejection reason.

Correction and rejection reasons require 10–1000 characters. A seller can correct and resubmit a record. Changes reset admin approval, clear the current review note and increment the record version. Changing PAN, account number, account holder or IFSC requires replacement proof for the changed details.

Decisions use version checks: an old admin screen cannot approve over a newer seller submission. An administrator cannot approve their own KYC. Review decisions do not promote a seller to an administrator.

## Storage and access

- Details, private folder snapshots and proof bytes are encrypted with AES-256-GCM and fresh nonces, with ciphertext bound to its seller/record/document context.
- PAN and bank account numbers are masked in ordinary seller/admin API responses and views.
- KYC data is not stored in browser localStorage or public upload folders.
- Proofs download through authenticated ownership/admin checks, with attachment, private/no-store, nosniff and sandbox headers. Download events are audited.
- Replaced proofs remain encrypted for historical retention, with only the current proof shown in the normal record. There is no automatic retention/deletion policy yet.
- The workflow stores only image proofs; a private PDF ingestion and malware-scanning pipeline has not been added.
- Mutation endpoints enforce the configured application origin. Body/file limits, persisted per-account submission throttling, database transactions and optimistic version checks protect submissions.

SQLite access is serialized per store connection. PostgreSQL uses transactions and conditional version updates. SQLite was exercised in local integration tests; a live PostgreSQL deployment has not been tested.

## Checks

`npm test` includes seller KYC checks for input validation, leading zeroes, encryption/masking, persistence, private proof access, authentication/roles/ownership, cross-origin rejection, stale updates, concurrent decisions, bank changes, throttling and encryption tampering. Folder checks cover separate seller directories, complete encrypted snapshots/proofs, private permissions, archived proofs, disk-failure recovery, restart reconstruction and path/symlink rejection.

Live Razorpay onboarding, bank verification, seller earnings and the fixed 15-day payout scheduler are separate integration work described in [SELLER-PAYOUTS.md](SELLER-PAYOUTS.md).
