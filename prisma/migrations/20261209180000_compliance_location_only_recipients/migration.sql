-- Explicit per-location recipients can override old category-wide defaults.
-- Existing combined assignments keep their previous routing until edited.
ALTER TABLE "NotificationReminderLocation"
  ADD COLUMN "locationRecipientsOnly" BOOLEAN NOT NULL DEFAULT false;
