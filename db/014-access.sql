-- Each workspace has its own version history and explicitly mapped members.
create table access_versions (
 space text references spaces, version integer not null, issuer text not null,
 policy jsonb not null, author text not null, reason text not null, created_at timestamptz not null default now(),
 primary key(space,version)
);
create index access_issuer on access_versions(issuer,space,version desc);
create table access_events (
 seq bigint generated always as identity primary key, space text not null references spaces,
 principal text not null, profile text not null, event text not null, at timestamptz not null default now()
);
create index access_recent on access_events(space,seq desc);
