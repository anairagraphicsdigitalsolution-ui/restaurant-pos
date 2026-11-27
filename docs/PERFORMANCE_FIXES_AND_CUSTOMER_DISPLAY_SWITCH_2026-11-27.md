# Anaira POS — Performance & Customer Display Fix Report

Date: 2026-11-27
Source: `next.config(1).zip` supplied in this conversation

## Important correction: customer display was not connected

The source contains a Customer Display route, but the user's stated operating setup has no customer display device connected. The old 1.5-second polling only ran if a browser actually opened `/display/[displayCode]`; the source alone does not prove that any display device was active. Therefore Customer Display should not be described as a current live load source for this installation.

## Changes made

### Customer Display controls

- Added a restaurant-level Customer Display master switch, default OFF when no saved enable flag exists.
- Added an independent ON/OFF switch for each registered screen.
- New display records are created with `status = inactive` (OFF).
- Master OFF disables all registered screens and clears the selected display code in the current POS browser.
- A screen can only be individually enabled after the master switch is ON.
- Public display reads/writes reject disabled screens and also verify the restaurant-level master flag.
- A display page opened while OFF shows a disabled screen and does not start polling. After enabling it in POS, reload the customer-screen URL.
- POS only selects/sends to a display after the server confirms it is enabled. If the server reports it disabled, POS clears the stale selection.
- Display heartbeat writes are throttled to at most one per minute per screen instead of updating the database on every poll.
- Active customer screens use a 5-second fallback refresh only while the page is visible; same-device BroadcastChannel updates remain supported.
- No database schema migration is required. The master flag is stored by merging `customer_display_enabled` into the existing `restaurant_plugins.config` JSON for `p2-customer-display`; other config keys are preserved.

### Other low-risk performance improvements

- Advanced KDS polling reduced from every 5 seconds to every 10 seconds, paused while the tab is hidden, and protected against overlapping reads.
- Public order tracking pauses its 8-second refresh while hidden and prevents overlapping requests.
- Tables, Kitchen and Enterprise Live Operations fallback refreshes now pause while their tabs are hidden and refresh when the tab becomes visible.
- Existing POS order and Delivery refresh intervals were preserved; those screens already had visibility-aware behavior or 30-second fallback intervals.
- Dashboard data semantics were not reduced or truncated. In particular, today's complete order set was not arbitrarily capped because that would make dashboard totals inaccurate.

### Package manifest

- `package.json` and `package-lock.json` root dependency declarations were synchronized.
- Removed `lucide-react` from `package.json` because no source import was found and the supplied lockfile had no corresponding package entry.
- Existing locked package versions were retained; no new dependency versions were guessed.

## Validation performed

- ZIP source inventory before changes: 1,573 files.
- Output source inventory: 1,573 files; no source files added or removed.
- TypeScript parser syntax checks on 13 modified JS/JSX files: PASS.
- Package manifest / lockfile root declarations and package entries: PASS.
- P0 foundation checks: 11/11 PASS.
- Phase 1 reliability checks: PASS.
- P6 integration static checks: 12/12 PASS.
- P7 certification: NOT CERTIFIED. Production build, typecheck and lint remain blocked because dependency installation did not complete in this environment (npm install attempt timed out). Windows Electron installer, Android Gradle, live Supabase/RLS and physical-device E2E also require their respective environments.

## Database and deployment safety

- No Supabase migration was created or applied.
- No live Supabase data was changed during this source-code work.
- The master switch writes to `restaurant_plugins.config` only when an authorized user changes the switch at runtime; the code preserves the other JSON config keys.
- Production build and runtime behavior must still be verified after a successful dependency install and against the deployed Supabase project.

## Changed files

- `app/api/customer-display/route.js`
- `app/api/public/customer-display/route.js`
- `app/dashboard/customer-display/page.js`
- `app/dashboard/enterprise-hq/page.js`
- `app/dashboard/kds-advanced/page.js`
- `app/dashboard/tables/page.js`
- `app/display/[displayCode]/page.js`
- `app/kitchen/page.js`
- `app/order/page.js`
- `app/track/[token]/page.jsx`
- `package.json`
- `package-lock.json`
- `plugins/p2-customer-display/implementation/app/api/customer-display/route.js`
- `plugins/p2-customer-display/implementation/app/dashboard/customer-display/page.js`
- `plugins/restaurant-core/implementation/app/order/page.js`
- Generated static-check reports under `docs/` were refreshed by the repository's own check scripts.
