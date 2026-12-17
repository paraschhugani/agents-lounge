ALTER TABLE "batons" ADD COLUMN "definition_of_done_met" boolean[] DEFAULT '{}'::boolean[] NOT NULL;--> statement-breakpoint
ALTER TABLE "batons" ADD COLUMN "channel_id" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "ref_baton_id" text;--> statement-breakpoint
ALTER TABLE "batons" ADD CONSTRAINT "batons_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_ref_baton_id_batons_id_fk" FOREIGN KEY ("ref_baton_id") REFERENCES "public"."batons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "batons_channel_idx" ON "batons" USING btree ("channel_id");