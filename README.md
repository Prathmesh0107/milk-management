# Milk Delivery Management System (demo MVP)

Mobile-first web app for a local milk-delivery business (India). React + TypeScript + Vite + Tailwind, Supabase (PostgreSQL + Auth), Recharts, i18next (English / हिन्दी / मराठी). Hosting target: Render Static Site. **Demo only — not approved for real customer data until the security audit is done.**

## Project history
| Stage | What it added |
|---|---|
| 1 | Database schema with RLS (`001`), pure business logic (`src/lib/logic.ts`), logic tests |
| 2 | React app: login/register/forgot password, business onboarding (`create_business` RPC), role-aware navigation, Today's Deliveries, manual WhatsApp tracking, i18n, Render config |
| 3 | Customers (CRUD + product plans), Products (CRUD), daily Stock |
| 3.5 | Config fixes (Vitest config, Tailwind layers, auth listener, `test:logic` script) |
| 4 | Dashboard + charts, demo-data loader/remover (`002` migration), dashboard calculations |
| 4.1 | i18n initialisation-order fix, `lucide-react` pinned to 0.468.0, stronger demo-removal safeguards, this README |
| 4.2 | Customer register redesign: compact customer list, individual customer account, month-wise delivery ledger and product-wise consumption summary |
| 5 | Monthly Reports (customer-wise milk consumption), customer monthly account (calendar + every-date ledger), monthly bills (actual / fixed fee), frozen invoices, Khata (partial payments, reversals), manual WhatsApp bill message; migrations `003` + `004` |

## Screens
- **Home** (owner/admin, simplified in the redesign): business name, greeting, 4 key numbers, per-product stock (loaded / delivered / remaining; litres and packets never mixed), pending work, 4 quick actions, today's collection and outstanding balances, record-payment form. Demo data controls moved to More → Demo data (owner only). Navigation: bottom bar (Home, Deliveries, Customers, Stock, More) on phones, grouped sidebar on desktop. *(The older analytics description below no longer applies to the home screen; the chart code was removed and `recharts` is no longer imported — run `npm uninstall recharts`.)*
- **(Old analytics dashboard, removed)** day selector; cards for customers (active/monthly/daily), milk loaded/delivered/remaining/wastage (litres and packets always shown separately), completed/pending/absent/skipped deliveries, pending WhatsApp, collections, outstanding balances, month revenue; delivery progress bar; quick actions; record-payment form; chart filters (Today, 7 days, 30 days, This month, Custom range); six charts (litres loaded/delivered/remaining, packets loaded/delivered/remaining, delivery completion, daily sales, product-wise sales, collections vs outstanding) with empty states.
- **Today's Deliveries**: generate list from active customers with an active product plan, mark Delivered / Absent / Skip with editable per-product quantities, search, status filter, day navigation. Delivered creates a Pending WhatsApp message.
- **Customers**: compact digital register list; open an individual customer account to see contact/address details, milk plans, current balance, month navigation, actual date-wise delivery history and product-wise milk received. The ledger reads saved delivery records only; it does not invent missing dates. **Products**, **Stock**, **WhatsApp Messages** (Pending → Opened → Sent; opening WhatsApp never marks Sent).
- Workers see only Deliveries and WhatsApp in the UI (UI convenience only; real enforcement is RLS).

## Setup
1. Node 22.18+ (needed to run the TypeScript tests with plain Node).
2. Create a Supabase project. In **SQL Editor**, run in this order:
   1. `supabase/migrations/001_schema_and_rls.sql`
   2. `supabase/migrations/002_demo_batches.sql`
   3. `supabase/migrations/003_monthly_billing.sql`
   4. `supabase/migrations/004_stage5_hardening.sql` (fixes found by executing 003: bills could not be voided, current month could be frozen, demo removal failed after a reversal, fee edits overwrote history)
   If `002` was applied before Stage 4.1, re-run only its `create or replace function public.remove_demo_data …` block (safe to repeat).
3. Copy `.env.example` to `.env`: `VITE_SUPABASE_URL=` and `VITE_SUPABASE_ANON_KEY=` (anon/publishable key only — never the service-role key). Never commit `.env`.
4. `npm install` (first time; creates `package-lock.json` — commit it), then `npm ci` thereafter. `npm run dev` to run.
5. Sign up, complete onboarding (creates your business and makes you owner). New worker accounts must be created in Supabase Auth and then added to `business_members` manually; the schema has no invitation flow.

## Demo data (owner only, bottom of Dashboard)
- **Load demo data** calls `load_demo_data` (owner-only, business-scoped RPC): 25 customers (15 monthly, 10 daily; fictional names, test numbers `+91 99999000NN`), 5 products (marked `Demo:`), multi-product plans, 7 days of deliveries (delivered/absent/skip/not visited/paused/pending), matching stock, current-month bills (actual and fixed) and partial payments. WhatsApp rows (pending/opened/sent) are added by the app with the real message builder. Only existing members of your business are used as workers. Re-running is a no-op (one active batch per business).
- Every demo row carries `demo_batch_id`; the UI shows a **DEMO** badge on customers/products.
- **Remove demo data** calls `remove_demo_data` after a confirmation. It first refuses — deleting nothing — if any non-demo record references a demo record (e.g. real deliveries, payments, bill items or stock for demo customers/products). Otherwise it deletes only rows tagged with that batch, children before parents, in one transaction. No truncation. WhatsApp logs are deleted only when tagged with the batch (logs the app creates for demo deliveries inherit the batch).

## Testing
- `npm run test:logic` — Node test runner: business logic, dashboard calculations, i18n registration, customer-register summaries and static checks (102 tests in the current workspace).
- `npm test` — Vitest (jsdom) component tests: login form, i18n bootstrap.
- `npx tsc --noEmit` and `npm run build` — type-check and production build.

## Deploy to Render
New → Blueprint from this repo (`render.yaml`): static site, build `npm ci && npm run build`, publish `dist`, SPA rewrite included, `NODE_VERSION=22`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the Render dashboard. Supabase is the only database.

## Remaining limitations
- SQL migrations and all database workflows (RLS, RPCs, demo load/remove) are **unverified against a live Supabase project**.
- Not built yet: monthly invoice/calendar billing screens, customer-specific bill/payment ledger and monthly bill WhatsApp workflow, reports and CSV export, staff management page, settings (editable templates), Paused / Not Visited controls and delivery editing after marking. The customer profile currently includes a month-wise delivery register and consumption summary, but does not yet generate invoices.
- Stock does not carry over between days; `stock_entries` uniqueness is weak when worker is empty (matched in code).
- Dashboard "outstanding" loads all delivered items of daily customers (slow at large scale).
- Demo WhatsApp rows are written by the browser. Security audit (RLS, cross-business checks, worker permissions) is still to do.

## Stage 5 — Monthly reports, billing and khata
- **Reports** (More → Reports, owner/admin): pick a month; every customer with a valid plan period or any delivery record that month is listed, including zero-consumption customers. Milk figures come only from DELIVERED records (one delivered day per date even with several products). A bill, if it exists, is shown beside the milk figures and never changes them.
- **Customer account** (tap a customer in Reports, or "Monthly account & bill" in the customer profile): month calendar, a ledger row for every date (planned vs actual, status, time, worker, note), bill preview, Khata.
- **Billing**: *actual* = delivered quantity x the rate stored on each delivery (historical, never today's price); *fixed* = the agreed fee from `customer_subscriptions` (effective-dated, append-only; editing the fee on the customer record appends history). Money = integer paise, loose milk = integer ml. Bills are produced only by `generate_monthly_bill()`; the **current month is an estimate** and cannot be generated until it has ended and no deliveries are still Pending. One ACTIVE bill per customer per month (partial unique index + row lock + unique_violation backstop). Generated bills are frozen (only ACTIVE -> VOID); a void needs a reason and no un-reversed payments.
- **Payments**: bill payments go only through `record_payment()` (manager role, idempotency key, no overpayment, no future date). Payments are append-only; mistakes are corrected with `reverse_payment()` (reason required). Daily-customer payments on Home are unchanged. Outstanding on Home ignores voided bills and reversed payments.
- **WhatsApp bill message**: built from the saved bill + saved payments in the customer's language; opening WhatsApp records OPENED, "Mark as sent" is a separate tap. Bill messages are kept out of the delivery WhatsApp inbox.
- **Decisions to know**: monthly bills exist for *monthly* customers only (daily customers pay as they go and stay on the existing balance flow); the billing method on the customer applies to ungenerated months (it is not effective-dated, only the fee is); a fee change takes effect for the whole month it is made in.

## Verification (see the report for the exact run)
- `npm run test:sql` runs migrations 001-004 and 61 behavioural SQL checks against a **local PostgreSQL 16 with a Supabase shim** (Linux, needs `postgresql` installed and root). This is real PostgreSQL, but **not** a live Supabase project: real Auth/JWT and PostgREST/RLS-through-API behaviour are still unverified.
