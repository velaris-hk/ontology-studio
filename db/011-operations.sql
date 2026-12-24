-- A single unresolved incident owns all retries for a connection. Recovery and case clearance are separate.
create table proof_alerts (
 space text not null, id uuid not null default gen_random_uuid(), feed uuid not null,
 kind text not null check(kind in ('failure','expired','changed','timeout')),
 message text not null, attempts int not null default 0, rev int not null default 1,
 opened_at timestamptz not null default clock_timestamp(), last_at timestamptz not null default clock_timestamp(),
 acknowledged_at timestamptz, acknowledged_by text, recovered_at timestamptz, closed_at timestamptz,
 primary key(space,id), foreign key(space,feed) references proof_feeds,
 check(closed_at is null or recovered_at is not null)
);
create unique index one_open_alert on proof_alerts(space,feed) where closed_at is null;
create index proof_alert_timeline on proof_alerts(space,last_at desc);
alter table proof_sync_log add column trigger_kind text not null default 'manual',
 add column elapsed_ms int, add column retry_no int, add column retry_at timestamptz,
 add column note text, add column alert uuid, add foreign key(space,alert) references proof_alerts;
update proof_sync_log set trigger_kind='scheduled' where actor='定时同步';
create index proof_sync_recent on proof_sync_log(space,created_at desc);
create table proof_replays (
 space text not null, id uuid not null, alert uuid not null, feed uuid not null, batch uuid not null,
 author text not null, reason text not null, selection jsonb not null, results jsonb not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(space,id), foreign key(space,alert) references proof_alerts,
 foreign key(space,feed,batch) references proof_feed_batches
);
create index replay_alert on proof_replays(space,alert,created_at desc);
create table proof_impacts (
 space text not null, alert uuid not null, run_id uuid not null,
 state text not null default 'queued' check(state in ('queued','blocked','verified')),
 replay uuid, detail jsonb, changed_at timestamptz not null default clock_timestamp(),
 primary key(space,alert,run_id), foreign key(space,alert) references proof_alerts,
 foreign key(space,run_id) references runs, foreign key(space,replay) references proof_replays
);
create index impact_run on proof_impacts(space,run_id);
create index supplement_source on receipt_supplements(space, (plan#>>'{policy,source}'), run_id) where state<>'rejected';
