# Anaira POS Order Page UX & Performance Fix — 2026-11-27

## Scope
Updated `app/order/page.js` in the supplied `anaira_pos_cloud_performance_fixed_2026-11-27.zip`.
The uploaded screenshots showed a narrow offer selector inside the cart, constrained product grid, hidden products behind a View More overlay, and a crowded cart/billing column.

## Changes
1. Moved offer discovery and selection into a dedicated horizontal Offers section below the menu toolbar.
   - Active offers remain visible even before an eligible item is added.
   - Offers without a qualifying cart item show `Add eligible items to unlock` and cannot be applied.
   - Eligible offers show the calculated saving and an Apply/Applied state.
   - Applied offer and manual discount remain summarized in the cart.
2. Product grid now shows 15 items initially and uses incremental `Load More Items` batches of 15. Category/search changes reset the visible batch.
   - Avoids hiding products behind a modal.
   - Avoids rendering the entire menu at once, preserving responsiveness for large menus.
3. Product cards have larger, responsive image and typography sizing with a denser adaptive grid.
4. Broken product images now degrade to an explicit image-unavailable placeholder rather than leaving an unexplained blank.
5. Cart list scrolls independently; billing summary remains visible at the bottom of the cart column.
6. `offer_products` is queried only for offers whose `target_type` is `products`, instead of querying product links for every active offer.
7. Preserved existing order creation, quantity updates, modifier/variant selection, KOT, payment, tax, manual discount, offer calculation, and Customer Display OFF behavior.

## Verification
- ZIP integrity: PASS
- P0 static checks: 11/11 PASS
- Phase 1 reliability static checks: PASS
- P6 integration static checks: 12/12 PASS
- Updated `app/order/page.js` JSX parse/transpile: PASS (TypeScript compiler API)
- Production build, full ESLint, TypeScript project typecheck, browser E2E, and real device performance trace: NOT RUN / NOT CERTIFIED because project dependencies are not installed in this environment.

## Database / migration
No database changes or migrations were made for this Order Page UI update. Existing dashboard performance migration is separate and was previously applied.
