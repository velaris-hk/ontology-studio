-- Keep the read-only host directory separate from local routing and restrictions.
create table org_directory (
 space text primary key references spaces, source text not null check(source in ('demo','zhimai')),
 company text not null, revision int not null, snapshot jsonb not null, synced_at timestamptz not null default now(),
 minutes int not null default 0 check(minutes in (0,15,60,360,1440)),next_at timestamptz,
 last_error text, unique(space,company)
);
create table org_sync_log (
 space text not null references spaces,id bigint generated always as identity primary key,
 actor text not null,success boolean not null,note text not null,created_at timestamptz not null default now()
);
create index org_sync_history on org_sync_log(space,id desc);
create table org_versions (
 space text not null,version int not null,company text not null,directory_rev int not null,
 config jsonb not null,author text not null,reason text not null,created_at timestamptz not null default now(),
 primary key(space,version),foreign key(space) references org_directory(space)
);
alter table runs add column org_version int, add foreign key(space,org_version) references org_versions;
alter table incident_tickets add column org_version int, add column escalated boolean not null default false, add column blocked_reason text, add foreign key(space,org_version) references org_versions;
