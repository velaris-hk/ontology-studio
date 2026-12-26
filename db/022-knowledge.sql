-- Private usage counters contain neither question text nor record values.
create table workspace_patterns (
 space text not null references spaces, issuer text not null, member text not null,
 profile text not null, policy integer not null, activity text not null,
 frequency integer not null default 1, last_seen timestamptz not null default now(),
 primary key(space,issuer,member,profile,policy,activity)
);

-- A proposal is immutable apart from its review and withdrawal. A correction is a new proposal.
create table enterprise_lessons (
 space text not null references spaces, issuer text not null, id uuid not null,
 category text not null check(category in ('definition','decision','exception','habit')),
 title text not null, guidance text not null, audience text[] not null check(cardinality(audience)>0),
 origin jsonb not null, evidence text not null, slot text not null, scenario text,
 policy integer not null, author text not null, reviewer text, reviewed_at timestamptz,
 state text not null default 'pending' check(state in ('pending','published','rejected','withdrawn')),
 revision integer not null default 1, note text not null default '', lifetime integer not null check(lifetime between 1 and 365),
 created_at timestamptz not null default now(), valid_until timestamptz,
 primary key(space,issuer,id),
 foreign key(space,scenario) references scenarios(space,code),
 check(author <> reviewer),
 check(state not in ('published','rejected') or (reviewer is not null and reviewed_at is not null)),
 check(state<>'published' or valid_until is not null)
);
create unique index lesson_pending on enterprise_lessons(space,issuer,slot) where state='pending';
create index lesson_lookup on enterprise_lessons(space,issuer,state,scenario);
create table run_lessons (
 space text not null, issuer text not null, run_id uuid not null, lesson_id uuid not null,
 revision integer not null, applied_at timestamptz not null default now(),
 primary key(space,issuer,run_id,lesson_id),
 foreign key(space,run_id) references runs(space,id),
 foreign key(space,issuer,lesson_id) references enterprise_lessons(space,issuer,id)
);
