# Seller onboarding, KYC and scheduled payouts

Status: the fresh commerce backend now implements design ownership, commission snapshots, an append-only earnings/refund ledger, verified Route destination binding, common calendar cycles, unique payout allocations, idempotent direct transfers and a server worker. See [BACKEND.md](BACKEND.md) for actual endpoint contracts and deployment boundaries. This document records the intended operating requirements; merchant activation, website identity integration, tax/dispute handling and live deployment still require configuration/verification.

## Confirmed decisions

- Sellers register through the marketplace website and sell their own designs.
- Payment provider: Razorpay.
- Settlement policy: one common, fixed cycle every 15 calendar days for all sellers.
- This is not a rolling 15-day wait for each individual sale, and is not a twice-per-calendar-month schedule.
- The platform keeps its commission; the remaining eligible seller earnings are paid to the seller's verified bank account.
- The commission rate/amount has not been decided. Store it as unconfigured and keep automatic payouts disabled until the owner saves a complete policy.

## Problem and goals

The admin has customer payments and demo licences, plus a KYC storage/review workflow. Website seller identity and design ownership, website form integration, provider bank verification, an earnings ledger and live payout integration are still needed. Sellers need to submit their details once, see what they have earned, and receive their eligible earnings in the agreed cycle. The owner needs to review sellers and monitor deductions, holds and settlements centrally.

Goals:

1. Link every seller and sold design to an authenticated marketplace identity.
2. Require approved onboarding, completed provider verification and a verified bank destination before releasing any settlement.
3. Calculate each seller's payable amount from confirmed transactions and an auditable ledger.
4. Release eligible earnings on the common 15-day cycle without duplicate allocations or payments.
5. Give sellers and authorized administrators matching earnings and settlement records.

## Where the owner manages it

| Admin location | Capabilities |
| --- | --- |
| Sellers → All Sellers | Seller profile, owned designs, account status and earnings summary |
| Sellers → KYC & Bank Verification | Submission queue, required corrections, approval/rejection reasons and provider verification status |
| Payments → Seller Earnings | Sales, platform commission, adjustments, held funds, available funds and paid funds per seller |
| Payments → Seller Payouts | Upcoming cycles, payout breakdowns, holds, processing, settled/failed/reversed outcomes and provider references |
| Payments → Payout Settings | Commission policy, first cycle date/time, timezone and the confirmed 15-day frequency |

Seller website account: profile/onboarding, required KYC and bank details, verification feedback, designs, earnings, next scheduled cycle and payout history. Seller registration does not grant access to the admin workspace.

## P0 requirements and acceptance criteria

### Identity, onboarding and KYC

- Derive seller identity from the website's authenticated server session, never a client-supplied seller/user ID. A seller can access only their own records and designs.
- Capture legal name, seller/business type, contact information and address; request PAN/business identifiers and documents according to Razorpay's current requirements for that entity and country.
- Capture bank beneficiary name, account number and IFSC through a protected onboarding flow. Treat account numbers as strings so leading zeroes are preserved.
- Collect an explicit acknowledgement of the data purpose and seller terms, with the accepted version and timestamp. Final document requirements, seller countries and retention policy must be confirmed before production.
- Track admin review separately from Razorpay activation/KYC/bank verification. An admin approval alone must never mark a provider check as successful.
- Show submitted, needs-information, approved and rejected review states with reasons. Preserve provider status and requirements rather than inventing verification results.
- Reverify a changed bank destination and hold future payouts until the new version is verified. Existing in-flight transfers retain their original destination reference.

Acceptance: pending/rejected verification blocks settlement; another seller cannot read or update the profile; bank changes cannot silently redirect an approved payout.

### Data storage and access

- Use the persistent server database for seller records, verification state, policy versions, ledger entries, settlement cycles and audit events. The current browser localStorage is unsuitable for these records.
- Prefer Razorpay-held bank details and verification documents. Store the linked-account/product/verification references plus beneficiary name, bank metadata and masked account last four digits in the application database.
- If the application must retain a full bank number or PAN, encrypt it on the server using an independently managed encryption key; keep decrypted values out of normal API responses, logs, exports and browser storage.
- Store required document files privately, with validated type/size, malware scanning and short-lived authorized access. Avoid duplicate document storage when the provider already retains it.
- Restrict KYC/bank access to authorized reviewers; audit review decisions, destination changes and payout holds. Return masked account numbers to the normal admin and seller screens.
- Set and enforce a retention/deletion policy that accounts for applicable financial record obligations; do not hard-delete a seller's posted financial history.

Acceptance: no bank/KYC values in localStorage or public files; requests without the required role fail; routine lists and CSVs contain only masked bank details; privileged actions produce an audit record.

### Seller earnings and commission

- Attribute order lines to immutable seller/design IDs from the website's authoritative catalogue. Split multi-seller orders by line; never allocate the entire order amount to each seller.
- Recognize earnings only after verified payment capture, using integer paise. Save the commission rule and calculated amounts with the transaction so later settings changes cannot rewrite old earnings.
- Define the commission base, discount handling, gateway fee allocation, rounding and any applicable tax deductions before enabling live settlements. No commission default is assumed.
- Calculate eligible earnings from captured seller sales less the recorded platform commission, applicable seller deductions, refunds, chargebacks and holds; exclude amounts already reserved or settled.
- Display this as seller earnings/payable balance rather than claiming to calculate the seller's business profit.
- Use append-only credits, deductions and reversals. Refunds after a payout create a visible adjustment/hold for later cycles; they do not silently erase a settled payout or trigger an unapproved bank debit.

Acceptance: allocations reconcile to captured amounts and deductions; commission changes preserve historical entries; refunds and multi-seller orders reconcile without double counting.

### Common 15-day cycle

- Require an owner-configured first cycle date/time and IANA timezone. Frequency is confirmed; the initial date/time is still pending. Do not silently choose an anchor date.
- Derive cycle boundaries from that anchor in 15-calendar-day increments, preserving the configured local time and recording UTC instants. Define the exact cutoff once, with adjacent half-open intervals so a sale cannot appear in two cycles.
- At each cutoff, reserve only verified, eligible and unallocated earnings. Recheck seller approval, destination version, holds and provider readiness before release.
- Run through an always-on server scheduler/worker or provider-supported settlement scheduling. Processing must continue when the owner closes the browser.
- Maintain upcoming, on-hold, processing, settled, failed and reversed outcomes with a per-seller breakdown and reason. Use provider-confirmed settlement as the paid state.
- Present the cycle time as the requested settlement/release time; provider settlement windows, availability and bank processing determine the actual credit time.

Acceptance: all sellers share the same boundaries; month/year crossings work; rejected sellers are held; restarting the server catches up each missed cycle once; overdue processing does not recreate a successful transfer.

### Razorpay integration and reconciliation

- Verify that the merchant account is approved for the applicable Razorpay marketplace product and use case. Standard payment-gateway activation must not be treated as proof of Route eligibility.
- Create/configure seller Linked Accounts using the currently supported Route onboarding flow, retain their references and follow returned clarification/activation requirements.
- Allocate captured payment shares promptly and defer/release eligible bank settlements through provider-supported controls compatible with the fixed cycle. Confirm the merchant's permitted schedule/hold duration and available transfer methods before selecting the exact API flow.
- Keep credentials and webhook secrets on the server. Test mode must use isolated identities, configuration and financial records.
- Verify webhook signatures against the original request body, deduplicate events, check amounts/currency/account references and reconcile out-of-order events with provider state.
- Reserve ledger allocations transactionally, using unique cycle/seller/allocation identities to prevent concurrent workers from paying the same earnings twice.
- For any ambiguous request timeout, reconcile provider state before a retry. Use endpoint-supported idempotency and a persistent request/attempt record; never assume a timeout means that no money moved.
- Save provider transfer/settlement references and available bank references. Failed and reversed transfers must restore or adjust reserved earnings exactly once.

Acceptance: duplicate webhooks and concurrent jobs do not duplicate money movement; invalid signatures change nothing; an unknown transfer outcome is reconciled rather than resent blindly; provider totals and the ledger reconcile.

## Success checks

- Zero duplicate seller allocations or settlements in retry/concurrency tests.
- Every settled entry has a confirmed provider reference and a matching ledger allocation.
- Every payout destination was verified and approved at release time.
- Seller and administrator views reconcile to the same server ledger.

## Implementation sequence and dependencies

1. Connect the existing website's seller authentication, catalogue ownership and captured order source. Its backend is not present in this workspace.
2. Add persistent seller/KYC reference storage, protected onboarding and the admin review screens.
3. Add the commission policy and earnings ledger, then read-only earnings/payout previews.
4. Integrate approved Razorpay seller onboarding, verification, transfers, holds and webhooks in test mode.
5. Configure the first fixed cycle and complete refund, reversal, duplicate-event and worker-restart tests.
6. Enable production scheduling only after configuration is complete and the owner has explicitly authorized live payout operation.

No UI-only mock should accept real KYC/bank information or represent a simulated payout as money sent. This specification does not activate a gateway, collect documents or transfer funds.

## Remaining decisions

- Owner: commission percentage or fixed amount and calculation base.
- Owner: first cycle date/time and timezone; fee/refund-hold/minimum-payout policy if required.
- Owner/provider: seller countries, supported business types, required KYC fields and merchant product approval.
- Engineering: website repository/backend access, authenticated seller contract, production database, private storage and scheduler deployment.
- Finance/legal: applicable deduction, seller agreement, privacy notice and retention requirements.

## Provider references

Checked 2026-11-27. Recheck account-specific availability and requirements before implementation.

- [Razorpay Route and eligibility](https://razorpay.com/docs/payments/route)
- [Route integration and KYC requirements](https://razorpay.com/docs/payments/route/integration-guide)
- [Linked Accounts and bank validation](https://razorpay.com/docs/payments/route/linked-account)
- [Settlement schedules and holds](https://razorpay.com/docs/payments/route/schedule-settlement)
- [Route API reference](https://razorpay.com/docs/api/payments/route)
