-- One row lock per issuer/workspace serializes capacity reservations across worker processes.
create table runtime_lanes (
 space text references spaces(id), issuer text, last_served timestamptz, primary key(space,issuer)
);
insert into runtime_lanes(space,issuer) select distinct space,issuer from flow_tasks;
create table runtime_policies (
 space text references spaces(id), issuer text, revision int, policy int not null, actor text not null,
 author text not null, reviewer text, reason text, rules jsonb not null,
 state text not null check(state in ('pending','approved','rejected','withdrawn')),
 created_at timestamptz not null default now(), decided_at timestamptz, primary key(space,issuer,revision),
 check(state not in ('approved','rejected') or (reviewer is not null and author<>reviewer))
);
create unique index runtime_pending on runtime_policies(space,issuer) where state='pending';
create table runtime_workers (
 id uuid primary key, scope text, slots int not null, busy int not null, capacity int not null,
 sandbox text not null, heartbeat timestamptz not null default clock_timestamp(), draining boolean not null default false
);
alter table flow_tasks add column trace_id uuid not null default gen_random_uuid(),
 add column attempt_id uuid, add column worker_id uuid, add column queued_at timestamptz not null default now();
update flow_tasks set queued_at=changed_at;
create index runtime_queue on flow_tasks(space,issuer,queued_at) where state in ('queued','running');
create table runtime_spans (
 space text references spaces(id), issuer text, trace_id uuid not null, id uuid, parent uuid,
 kind text not null, label text not null, state text not null check(state in ('running','ok','failed','lost','question','cancelled')),
 revision int not null, started timestamptz not null default clock_timestamp(), ms int, wait_ms int, worker uuid,
 tokens int, micros bigint, evidence text, primary key(space,issuer,id)
);
create index runtime_history on runtime_spans(space,issuer,started desc);
create index runtime_trace on runtime_spans(space,issuer,trace_id,started);
create index runtime_expired on runtime_spans(started) where state='running';
