# Success Plus v0.1.28 usability pass

This cloud-only candidate retains the v0.1.27 reliability fixes. It changes navigation and presentation, not the rules that write work orders, stock, receipts, permissions, or customer records. No production data or schema is required to run the layout fixtures.

## What changed

- Navigation stays familiar on desktop. Small screens get expandable link groups and a collapsed office sidebar, plus visible keyboard focus and a skip-to-content link.
- Maintenance Hub, Work Orders, Parts Checkout and Current Inventory put common actions first and use clearer labels and touch-sized controls. Work order history is compact on a phone without adding another writable copy of the edit form.
- Office Dashboard groups common tasks. Receiving keeps the same transaction and presents stock, status, supplier and actions without requiring sideways scrolling on a phone. Full and partial receipt instructions are explicit.
- Items, Inventory Orders and Account Settings use clearer page headings, roomier filters or links, and layout adjustments at narrow widths.

## Verify before rollout

Run the three layout fixture scripts, the history and note-completion browser scripts, the read-only inventory browser script, and the inventory and checkout/receiving transaction tests. Use synthetic user and stock data only. A passing layout fixture checks rendered browser behavior and permissions with test data; it does not replace the PostgreSQL staging sign-off or a hands-on technician test.

The shared layout affects other pages, but every report, editor, print layout and device integration has not been individually validated. Priority follow-ups: long reports/exports, compliance calendars, room diagrams and quick count, scanner workflow, and actual label/receipt printing.
