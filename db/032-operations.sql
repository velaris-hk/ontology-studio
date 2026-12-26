-- Durable background work is scoped to both the identity issuer and the workspace.
create table flow_tasks (
 space text references spaces(id), issuer text, id uuid, author text not null, member text not null,
 policy int not null, grant_id uuid, request_hash text not null, revision int not null default 1,
 kind text not null check(kind in ('plan','run')),
 state text not null check(state in ('queued','running','question','manual','failed','ready','cancelled','approval')),
 flow uuid not null, edition int not null, trial uuid,
 input text, checkpoint text, summary text not null, note text not null default '',
 completed int not null default 0, total int not null default 0, attempts int not null default 0,
 lease uuid, expires_at timestamptz, created_at timestamptz not null default now(),
 changed_at timestamptz not null default now(), primary key(space,issuer,id),
 check ((state='running') = (lease is not null))
);
create index flow_claims on flow_tasks(changed_at) where state in ('queued','running');
create index flow_inbox on flow_tasks(space,issuer,author,member,changed_at desc);
alter table composition_versions add column optimization jsonb;

-- A certificate covers one exact release, route, test receipt and tenant policy.
create table partner_checks (
 space text references spaces(id), issuer text, id uuid,
 digest text not null, fingerprint text not null, policy integer not null,
 author text not null, actor text not null, reviewer text, reason text,
 report jsonb not null, state text not null check(state in ('pending','certified','rejected','withdrawn')),
 created_at timestamptz not null default now(), decided_at timestamptz,
 primary key(space,issuer,id),
 check(state not in ('certified','rejected') or reviewer is not null and reviewer<>author)
);
create unique index partner_review on partner_checks(space,issuer,digest) where state='pending';
create index partner_results on partner_checks(space,issuer,digest,created_at desc);
