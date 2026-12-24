-- Credentials are sealed on the server. Rules and tickets retain the identities of the destinations they use.
create table notice_channels (
 space text not null references spaces, id uuid not null default gen_random_uuid(),
 title text not null, kind text not null check(kind in ('feishu','email','webhook')),
 demo boolean not null, sealed text, enabled boolean not null default true, author text not null,
 created_at timestamptz not null default now(), primary key(space,id), unique(space,title),
 check(demo=(sealed is null))
);
create table notice_policies (
 space text not null references spaces, id uuid not null default gen_random_uuid(),
 scope text not null, entry text not null, version int not null check(version>0),
 config jsonb not null, author text not null, published_at timestamptz not null default now(),
 primary key(space,id), unique(space,scope,entry,version)
);
create table incident_tickets (
 space text not null, id uuid not null default gen_random_uuid(), number bigint generated always as identity,
 alert uuid not null, policy uuid not null, entry text not null check(entry in ('native','agent','local')),
 handler text not null, severity text not null, tier int not null default 0, revision int not null default 1,
 status text not null default 'open' check(status in ('open','working','closed')),
 claimed_by text, claimed_at timestamptz, recovered_at timestamptz, verified_at timestamptz, closed_at timestamptz,
 reminders int not null default 0, remind_at timestamptz, escalate_at timestamptz,
 created_at timestamptz not null default now(), changed_at timestamptz not null default now(),
 primary key(space,id), unique(space,alert,entry), unique(number), foreign key(space,policy) references notice_policies,
 foreign key(space,alert) references proof_alerts,
 check((status='closed')=(closed_at is not null)), check(status<>'closed' or verified_at is not null)
);
create index ticket_due on incident_tickets(remind_at,escalate_at) where closed_at is null;
create index ticket_queue on incident_tickets(space,handler,changed_at desc);
create table ticket_events (
 space text not null, id uuid not null default gen_random_uuid(), ticket uuid not null, kind text not null,
 actor text not null, handler text not null, severity text not null, note text not null, heartbeat uuid,
 created_at timestamptz not null default clock_timestamp(),
 primary key(space,id), foreign key(space,ticket) references incident_tickets
);
create index ticket_sequence on ticket_events(space,ticket,created_at);
create table notice_queue (
 space text not null, id uuid not null default gen_random_uuid(), channel uuid not null,
 event uuid, payload jsonb not null, status text not null default 'queued'
 check(status in ('queued','sending','sent','failed','canceled')), attempts int not null default 0,
 cycle int not null default 0, claim uuid, due_at timestamptz default now(), last_error text,
 receipt text, created_at timestamptz not null default clock_timestamp(), sent_at timestamptz,
 primary key(space,id), foreign key(space,channel) references notice_channels, foreign key(space,event) references ticket_events,
 unique(space,event,channel)
);
create index notice_due on notice_queue(due_at) where due_at is not null;
create index notice_log on notice_queue(space,created_at desc);
create table notice_attempts(
 space text not null, notice uuid not null, attempt int not null, state text not null, message text not null,
 created_at timestamptz not null default clock_timestamp(), primary key(space,notice,attempt),
 foreign key(space,notice) references notice_queue
);
