# Customer Register UI update

This update changes the Customers module into a digital register / khata-style experience.

## Changed files
- `src/pages/Customers.tsx`: compact register list, individual customer profile, month selector, date-wise delivery ledger, product-wise actual consumption summary, contact and current balance information.
- `src/lib/customerRegister.ts`: pure monthly register aggregation and month-boundary helpers.
- `src/lib/i18n-ui.ts`: English, Hindi and Marathi labels for the register/profile/ledger.
- `src/lib/i18n.ts`: uses `initImmediate: false` rather than the unsupported `initAsync` option in the pinned i18next typings.
- `tests/customer-register.test.ts`: tests for unique delivered-day counts, status exclusions, per-product quantity aggregation, packet separation, amount calculation and month boundaries.
- `README.md`: documents the customer register feature and updated test count.

## Data behavior
- Monthly history reads saved `delivery_records` and nested `delivery_items` for the selected customer and month.
- The page does not invent missing delivery records or dates.
- Only `DELIVERED` items contribute to product consumption.
- Absent, skipped, pending and not-visited records do not contribute to actual quantity.
- Multiple products delivered on one date count as one delivered day.
- Loose milk is displayed in ml/L; packets remain packet counts.
- The balance shown in the customer profile is the existing current customer balance from `loadOutstanding()`, not a new monthly invoice calculation.

## Verification performed in this environment
- Node logic/static tests: 80/80 passed using `node --experimental-strip-types --test tests/*.test.ts`.
- Strict TypeScript check of `src/lib/customerRegister.ts`: passed.
- Syntax-only TypeScript/TSX parse: 33 files, zero syntax errors.
- Full React type-check, Vitest run, Vite production build and live Supabase query test were not run because project dependencies were not installed in this environment.

Run on the development machine:
1. `npm ci`
2. `npm test`
3. `npm run test:logic`
4. `npx tsc --noEmit`
5. `npm run build`

Then test a customer with existing delivery history in Supabase.
