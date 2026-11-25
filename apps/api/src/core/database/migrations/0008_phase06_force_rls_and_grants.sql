ALTER TABLE "channel_connections" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "conversations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "conversation_assignments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "conversation_tags" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "messages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "message_attachments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "internal_notes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "saved_replies" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "channel_connections",
  "conversations",
  "conversation_assignments",
  "conversation_tags",
  "messages",
  "message_attachments",
  "internal_notes",
  "saved_replies"
TO operix_app;--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO operix_app;
