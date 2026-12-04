# Success Plus role redesign acceptance checklist

Run write tests with disposable records in an isolated fixture or test database. Do not generate or undo real invoices, change stock, or edit existing work orders as a smoke test.

## Technician
- Sign in and land on Work Orders as before. A fresh day requires an assigned destination store and a starting odometer reading. Start Day opens the first job.
- End Work Order with an ending reading. At the next start, select a destination store and verify the prior ending reading appears without re-entry. End Day. Starting a new day asks for a fresh odometer reading.
- Reopen the active job or keep its draft open. Change the store to another assigned location. Compare the original work order ID, start time, mileage, notes, and equipment checklist. An invalid location or a closed job must be rejected; separately linked requests, checkouts and charges must not be moved.
- Verify that checking each equipment area shows its task checklist and that notes and equipment still save through the existing workflow.
- Open My Jobs without starting a day. Review assigned, upcoming, and completed records; go back without changing the job status. View Inventory read-only. Verify no Checkout or Return shortcut appears on the Work Orders screens.

## Admin and other workspaces
- Admin can find all authorized tools and reporting, including Accounting. Check limited accounts see only allowed links and direct URLs cannot bypass a guard.
- Office opens existing Needs Ordering, Receiving, Order History, and Suppliers. Store Workspace opens maintenance request form/log and permitted compliance tools.
- At the designated Parts Station, run existing checkout and return using disposable parts. Verify the same linked ticket, stock, and pending invoice behavior. No change to device setup or checkout permissions is included.

## Accounting
- Find and open work orders with authorized Accounting credentials. Print one and a selected group using the same printing flow. Work order printing does not generate an invoice.
- Submit a test checkout. Confirm the same ticket appears in Pending Invoice Generation. Include a manual entry for coverage. Generate and reprint a test batch respecting existing dates, vendor, grouping and tax. Undo the last test generation. The test checkout returns to pending; manual lines stay linked and stock does not change from undo.
- Verify an account without the existing permissions cannot view or print work orders or generate invoices.

## Release
- Verify light, dark, and responsive rendering. Record real data vs fixture coverage.
- Verify schema, migrations, live deployment settings, default sign-in destinations, and invoice and checkout actions are unchanged.
