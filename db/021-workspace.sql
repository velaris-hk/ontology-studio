-- Only personal questions and focus references live here. Recompute answers from current grants.
create table workspace_recall (
 space text not null references spaces, issuer text not null, member text not null,
 profile text not null, policy integer not null, revision integer not null default 1,
 turns jsonb not null, changed_at timestamptz not null default now(),
 primary key(space,issuer,member,profile,policy)
);
create table relationship_requests (
 space text not null references spaces, issuer text not null, id uuid not null,
 author text not null, profile text not null, revision integer not null default 1,
 stage text not null check(stage in ('proposed','pending','approved','returned','published')),
 from_id uuid not null, to_id uuid not null, relation text not null, basis text not null,
 model_rev integer not null, snapshot text not null, impact text not null,
 prepared_by text, reviewer text, note text not null default '', link_id uuid, published_by text,
 created_at timestamptz not null default now(), changed_at timestamptz not null default now(),
 primary key(space,issuer,id),
 foreign key(space,from_id) references objects, foreign key(space,to_id) references objects,
 foreign key(space,model_rev) references releases, foreign key(space,link_id) references links,
 check(from_id<>to_id),
 check(reviewer is null or (reviewer<>author and reviewer<>prepared_by)),
 check(stage not in ('pending','approved','published') or prepared_by is not null),
 check(stage not in ('approved','published') or reviewer is not null),
 check((stage='published')=(link_id is not null and published_by is not null))
);
create unique index one_relationship_request on relationship_requests(space,issuer,from_id,to_id,relation)
 where stage in ('proposed','pending','approved');
create index workspace_inbox on relationship_requests(space,issuer,stage,changed_at desc);
