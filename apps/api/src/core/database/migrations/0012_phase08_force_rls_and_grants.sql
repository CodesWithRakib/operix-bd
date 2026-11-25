ALTER TABLE "chat_widget_configs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chat_widget_visitors" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "chat_widget_configs",
  "chat_widget_visitors"
TO operix_app;--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO operix_app;
