# Admin UI restoration

The backend integration replaced the sales Dashboard and CRM Dashboard with the same generic analytics component. It also hid live-data summary sparklines, replaced the seller summary layout, and placed the gateway notice above page headings. These were presentation regressions.

## Restored

| Page | Checked/restored pattern |
| --- | --- |
| Dashboard / Analytics | Original four metric cards; Revenue & Orders, category donut/table, Average Order Value, Customer Segmentation, Traffic Analysis, campaign table; original grid, greeting, comparison switch and period selector |
| CRM Dashboard | Existing two-column main/side layout, Pipeline Funnel, Revenue Performance, Geographic Distribution, Actions List, Lead velocity, At-Risk Deals and Win Rate; Configure drawer restored |
| Product List | Existing three summary columns, icons, separators and blue sparklines, with preview product creation mini charts |
| Customers | Original four summary labels/icons and mini charts; flat zero series render without invalid SVG coordinates |
| Orders | Right-aligned action group restored; original New Order / Edit Order navigation retained |
| All Sellers | Original four statistic cards with tinted icons, plus database seller records |
| Seller Settings | Original navigation/page name restored; functional commission/payout configuration kept |
| Payments | Existing dashboard/list/filter/invoice components retained; gateway notice moved inside the payment workspace after its heading |
| Licence Keys / Packages | Existing cards, tables, drawers and action forms retained; existing demo actions restored; server implementations preserved |
| Seller KYC | Existing review summary, queue, private-document drawer, equal spacing and status icon colors retained |
| Customer Details | Existing sidebar, tabs, notes and engagement-meter shape retained; unavailable engagement values remain marked unavailable |
| New/Edit Product, Bulk Products, Settings | Existing form/table/theme layouts retained; private upload/owner controls are hidden for demo products |
| Sign-in / Sign-up / Pending access | Existing auth components/styles retained |

The original main dashboard source was recovered from this project's local creation history; its existing CSS rules and the retained CRM component supply the presentation pattern. No design source from the separate website repository was used.

## Data and validation

The owner subsequently requested that the original fake/demo data remain visible even though the backend has been added. Admin demo mode now restores the existing catalogue, customer, order, payment, licence, sales-chart, traffic and campaign fixtures. Valid older browser preview records are restored and kept separate from backend records. Demo captures/refunds and catalogue/customer/note/licence changes are browser-local; exports identify demo data. CRM uses its original demo revenue, pipeline and team model. New real orders, checkout, private uploads and seller-finance writes are unavailable in this preview. Authentication and Seller KYC keep their existing backend flows, and no fake seller/KYC or bank records are created. Backend APIs and the real analytics adapter remain available and no database records were seeded or removed.

The category donut now uses a 1500 ms CSS ease sweep through an SVG mask. A change to category sales restarts the reveal; hover/focus highlights and category tooltips are restored. Reduced-motion preferences skip the reveal. Slice colors keep their table association even when another category has zero sales.

Quarter/year average charts aggregate into weekly/monthly buckets to avoid horizontal overflow. Existing desktop/tablet/mobile breakpoints and reduced-motion rules remain in use. New style rules are scoped to the restored widgets.

Regression checks cover original dashboard widget presence/navigation, CRM loading geometry, all four customer summary charts, payment/licence/KYC markup, finite zero-data SVG paths, accurate live grouping, and weighted chart averages. The full backend tests/typecheck/production build are also run.

## Eyris reference alignment · 30 November 2026

Compared the public Eyris sales dashboard source/styles and its desktop Chrome view with the local dashboard. The existing card layout, Metusk branding, navigation, INR values, demo persistence, exports and backend flows remain in place.

Sales line and average-order charts now use the already installed Recharts components, with linear revenue/customer lines, 1500 ms ease animations on initial load and data changes, responsive sizing, keyboard interaction and reduced-motion support. The average-order preview uses its existing actual/estimate fixtures as stacked bars; live comparison values remain separate previous-period bars. Traffic uses the existing session fixture as green daily bars instead of the horizontal source strip, and remains unavailable for unconnected live traffic. The category donut has the reference orientation, rounded separated slices and empty center, while retaining category navigation and tooltips. Existing local campaign brand images replace text placeholders. Dark colors use the reference neutral palette and the sidebar transition uses its 200 ms timing.

Desktop screenshots verified the card spacing, charts, donut and lower dashboard widgets. Regression tests cover all four periods with comparison on/off, unavailable live traffic, and zero/tiny/single-category rings. Backend, data, authentication entry and dependency files were compared against their pre-change SHA-256 hashes and are unchanged. Mobile rendering and dark-mode appearance still need a manual visual check; automated markup checks do not replace that verification.
