-- Server-only outbox. Queued before the Slack root is posted, so no FK to an as-yet absent thread.
create table if not exists public."PlacementSlackConsultation" (
 "id" text primary key,
 "sequence" integer not null default 0,
 "threadId" text not null,
 "text" text not null,
 "state" text not null default 'pending',
 "slackTs" text,
 "error" text,
 "createdAt" timestamp(3) not null default CURRENT_TIMESTAMP,
 "updatedAt" timestamp(3) not null
);
create index if not exists "PlacementSlackConsultation_state_createdAt_idx" on public."PlacementSlackConsultation"("state","createdAt");
alter table public."PlacementSlackConsultation" enable row level security;
revoke all on public."PlacementSlackConsultation" from anon, authenticated;
