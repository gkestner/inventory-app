# Success Plus: v0.1.27 reliability check

This release candidate keeps the live v0.1.26 unchanged. It does not backfill, renumber, migrate, or delete existing records. Use a separate staging database with synthetic records for the checks below. Do not judge production stock accuracy from fixture results.

## Walk through it on the devices staff use

1. **Technician, Work Orders:** Create a work order, write a multiline note, reload, and complete with ending mileage. Test End Day separately. Let two browser windows edit the same note and verify the second never silently replaces the first. Open Older work orders, check an item beyond row 25, and edit one work order that was saved at a now-unassigned store. Verify it stays attached to its original store unless the user explicitly selects a different valid assignment.
2. **View-only account:** From the top navigation, use Current Inventory to search for a part and refresh on-hand stock. Open Parts Checkout and confirm it only offers Inventory and Checkout History. Try an ordinary checkout with a technician account that has checkout permission. No role should gain permissions because its menu changed.
3. **Stock transactions, independent sessions:** Start with a known on-hand count. Submit a checkout and a receipt for the same item from different browsers. Verify the final count equals both committed movements and that both source records remain. Try two returns against the same linked remaining unit; there must be at most one accepted return. Simulate a failed stock write and confirm the source record was not falsely marked complete.
4. **Receiving:** Try two simultaneous full receipts on the same arrived order. Check one update, one audit record and no duplicate stock. Repeat for a partial quantity and verify the remainder stays visible. Try with the history filter on and check that older arrived receipts remain accessible.
5. **Office:** Export or record pre-test totals by store, date, item and status. Compare after testing: on-hand/used/on-order; work-order count and mileage; notes, location, equipment checklist and photos; pending/received quantities; and order flags. Test with one technician and one office account before any production release.

## Still to validate

- PostgreSQL concurrency with two independent database sessions; unit/browser fixtures do not reproduce production operating conditions.
- Interrupted or deliberately repeated *new* checkout submissions, durable recovery of draft input, and clear authorization for checking out on another user's behalf.
- A single work-order completion flow from the detail and history screens, plus other screens not changed in this pass (scanner counts, reports, approvals, reminders and administrative settings).
- Future rollout: stage one narrow batch, confirm a recoverable backup, preserve the current production release for rollback, and release only with approval.
