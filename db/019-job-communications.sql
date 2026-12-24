-- Browser sessions are never persisted. A grant is issued by the pinned host to a single account.
create table studio_grants (
 space text not null references spaces, id uuid not null default gen_random_uuid(),
 issuer text not null, member text not null, author text not null, mode text not null check(mode in ('session','cloud_tenant')),
 origin text not null, host_commit text not null, key_id uuid not null, sealed text,
 expires_at timestamptz not null, revoked_at timestamptz, remote_revoked boolean not null default false,
 created_at timestamptz not null default clock_timestamp(), primary key(space,id),
 check((sealed is null)=(revoked_at is not null))
);
create unique index studio_grant_owner on studio_grants(space,issuer,member,author) where revoked_at is null;
alter table studio_jobs add column grant_id uuid;
alter table studio_jobs add foreign key(space,grant_id) references studio_grants(space,id);
create table studio_subscriptions (
 space text not null references spaces, issuer text not null, member text not null, author text not null,
 version integer not null default 1, events text[] not null default '{}', channels uuid[] not null default '{}',
 direct boolean not null default false, recipient text, recipient_hash text unique,
 challenge text unique, deadline timestamptz, changed_at timestamptz not null default clock_timestamp(),
 primary key(space,issuer,member,author), check(not direct or recipient is not null)
);
create table studio_deliveries (
 space text not null, id uuid not null default gen_random_uuid(), job uuid not null, seq bigint not null references studio_job_events(seq),
 event text not null check(event in ('progress','question','failure','completion')),
 version integer not null, channel uuid, status text not null default 'queued' check(status in ('queued','sending','sent','failed','canceled')),
 attempts integer not null default 0, due_at timestamptz not null default clock_timestamp(), claim uuid, receipt text,
 thread text unique, reply text unique, replied_at timestamptz, created_at timestamptz not null default clock_timestamp(),
 primary key(space,id), foreign key(space,job) references studio_jobs, foreign key(space,channel) references notice_channels,
 unique nulls not distinct (space,seq,channel)
);
create index studio_delivery_due on studio_deliveries(due_at) where status in ('queued','sending');
create index studio_delivery_history on studio_deliveries(space,job,seq desc);
