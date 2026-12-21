# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Cashiers (4 to 6 working at once, at a counter, with a barcode scanner and a fast pace) and the administrator (products, inventory, registers, reports, catalog import). One branch for now, with shared inventory across registers.

## Product Purpose

Point of sale and inventory system for Importadora Cabana, a wholesale toy importer in Cochabamba, Bolivia. Success: every sale is recorded once, with server-calculated prices, correct stock and a clean cash-register close, at counter speed.

## Positioning

Built for one importer's real rules: public price for 1 to 2 units of a SKU, wholesale from 3 units, SKUs kept as exact text, sale units of unit, dozen or box, stock deducted in units.

## Operating Context

Desktop at the counter first; tablet and phone must also be usable. Keyboard and scanner driven. Cash today; QR payments (Banco Economico) and thermal ticket printing are built behind guards and not yet enabled. Reports use America/La_Paz business days. Money is integer centavos.

## Capabilities and Constraints

Session login with roles admin and cashier; branches and registers; SKU search and quotes; cash sales with idempotency and pending-sale recovery; cash session open, movements and close; inventory with controlled, unlimited and unconfigured modes; product admin with bulk entry; sales, cash and inventory reports; catalog import review (confirmation blocked). Behavior, API contract and tests must be preserved.

## Brand Commitments

Official mark: docs/branding/cabana-icon.svg (blue circle, white Cabana wordmark, yellow smile). Brand blue #2C87C8, brand yellow #F9ED30, white. Interaction blue #007EBA stays for AA text. Flat UI, no gradients. Spanish, direct and warm tone. The illustrated hat and Cristo de la Concordia piece is discarded.

## Evidence on Hand

Logo SVG and PNG in docs/branding. Instagram @cabanaimportadora (wholesale partner in Bolivia, best market prices, fast shipping nationwide). No website or brand guide exists.

## Product Principles

1. Speed and keyboard first.
2. Never lose a sale and never charge twice.
3. State is always legible: unlimited, unconfigured, out of stock, pending, review.
4. Brand lives in precise details, not decoration.
5. Same product on desktop, tablet and phone, not a shrunken copy.

## Accessibility & Inclusion

Text contrast AA (4.5:1) for interactive text. Touch targets at least 44px on tablet and phone. Full keyboard operation on desktop.
