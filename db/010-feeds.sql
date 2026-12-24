-- A feed definition is immutable. Operational state can pause or resume delivery.
create table proof_feeds (
  space text not null references spaces, id uuid not null default gen_random_uuid(), node text not null,
  title text not null, author text not null, config jsonb not null, sealed text,
  created_at timestamptz not null default now(), enabled boolean not null default true,
  current_batch uuid, last_success timestamptz, next_at timestamptz,
  failures integer not null default 0, fault text, claim uuid, lease_until timestamptz,
  primary key(space,id), unique(space,node,title)
);
create index proof_due on proof_feeds(next_at) where enabled;
create table proof_feed_batches (
  space text not null, feed uuid not null, id uuid not null default gen_random_uuid(),
  digest text not null, records jsonb not null, created_at timestamptz not null default now(),
  primary key(space,feed,id), foreign key(space,feed) references proof_feeds(space,id)
);
alter table proof_feeds add foreign key(space,id,current_batch) references proof_feed_batches(space,feed,id);
create table proof_sync_log (
  space text not null, feed uuid not null, id bigint generated always as identity primary key,
  actor text not null, result text not null, batch uuid, count integer, message text not null,
  created_at timestamptz not null default now(),
  foreign key(space,feed) references proof_feeds(space,id), foreign key(space,feed,batch) references proof_feed_batches(space,feed,id)
);
create index proof_history on proof_sync_log(space,feed,id desc);
-- Read-only adapter exercises use the isolated development database.
create table proof_demo_receipts (
 receipt_key text primary key, company text not null, payload jsonb not null
);
