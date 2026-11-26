ALTER TABLE "courier_accounts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "courier_pickup_stores" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shipments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shipment_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "courier_settlements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "return_requests" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "return_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "return_evidences" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "return_approvals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "refunds" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "exchange_orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT ON TABLE "courier_providers" TO operix_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "courier_accounts",
  "courier_pickup_stores",
  "shipments",
  "shipment_events",
  "courier_settlements",
  "return_requests",
  "return_items",
  "return_evidences",
  "return_approvals",
  "refunds",
  "exchange_orders"
TO operix_app;--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE
  "shipment_events",
  "courier_settlements",
  "return_approvals"
FROM operix_app;