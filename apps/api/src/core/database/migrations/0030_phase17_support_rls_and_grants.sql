ALTER TABLE "support_tickets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "support_messages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ticket_assignments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ticket_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE
  "support_tickets",
  "ticket_assignments"
TO operix_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE
  "support_messages",
  "ticket_events"
TO operix_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE
  "support_messages",
  "ticket_events"
FROM operix_app;--> statement-breakpoint
REVOKE DELETE ON TABLE
  "support_tickets",
  "ticket_assignments"
FROM operix_app;
