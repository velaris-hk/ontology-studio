-- One approved mandate, one scheduler lease. No credentials, model output or case payloads.
create table objectives (
 space text not null references spaces(id), issuer text not null, id uuid not null,
 member text not null, author text not null, submitted text not null, policy int not null,
 grant_id uuid, spec jsonb not null, baseline jsonb not null, basis text not null,
 stage text not null default 'pending' check(stage in ('pending','active','paused','blocked','returned','finished')),
 reviewer text, note text, revision int not null default 1, created_at timestamptz not null default now(),
 starts timestamptz, deadline timestamptz, next_at timestamptz, report_at timestamptz,
 lease uuid, lease_until timestamptz, failures int not null default 0, issue text,
 primary key(space,issuer,id), check(reviewer is null or reviewer<>submitted),
 check(stage<>'active' or (starts is not null and deadline is not null and next_at is not null and reviewer is not null and report_at is not null))
);
create unique index objectives_open on objectives(space,issuer,policy,(spec->>'metric'),(spec->>'scope'))
 where stage in ('pending','active','paused');
create index objectives_due on objectives(next_at) where stage='active';

create table objective_checks (
 space text not null, issuer text not null, objective uuid not null, seq int not null,
 observed_at timestamptz not null, result jsonb not null, recap jsonb,
 primary key(space,issuer,objective,seq),
 foreign key(space,issuer,objective) references objectives(space,issuer,id)
);
create table objective_plans (
 space text not null, issuer text not null, objective uuid not null, id uuid not null, seq int not null,
 segment text not null, proposal jsonb not null, basis text not null,
 stage text not null default 'pending' check(stage in ('pending','returned','working','measuring','superseded')),
 reviewer text, note text, completed jsonb not null default '[]', revision int not null default 1,
 changed_at timestamptz not null default now(),
 primary key(space,issuer,objective,id),
 unique(space,issuer,objective,segment,basis),
 foreign key(space,issuer,objective,seq) references objective_checks(space,issuer,objective,seq)
);
create unique index objective_one_open on objective_plans(space,issuer,objective,segment)
 where stage in ('pending','working');
