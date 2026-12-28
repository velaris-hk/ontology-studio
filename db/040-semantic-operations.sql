-- A patrol can enqueue reviewed proposals. A single live experiment retains the
-- previous assignment guarantee even with more than one pending proposal.
drop index one_live_semantic_trial;
create unique index one_running_semantic_trial on semantic_trials(space,issuer,policy) where state='running';
alter table semantic_trials add column patrol_key text, add column origin text not null default 'manual';
create unique index semantic_patrol_once on semantic_trials(space,issuer,policy,patrol_key) where patrol_key is not null;

create table semantic_patrols (
 space text not null references spaces, issuer text not null, policy integer not null,
 last_request uuid not null, request_hash text not null, revision integer not null, member text not null, author text not null, submitted text not null,
 grant_id uuid, stage text not null check(stage in ('active','paused','blocked')),
 hours int not null check(hours in (1,6,24)), personal boolean not null,
 due timestamptz not null default now(), lease uuid, lease_until timestamptz, failures int not null default 0,
 primary key(space,issuer,policy), check((lease is null)=(lease_until is null))
);
create index semantic_next on semantic_patrols(due) where stage='active';
create table semantic_checks (
 space text not null, issuer text not null, policy integer not null, id uuid not null,
 checked_at timestamptz not null default now(), snapshot jsonb not null,
 primary key(space,issuer,policy,id),
 foreign key(space,issuer,policy) references semantic_patrols
);
create index semantic_recent_checks on semantic_checks(space,issuer,policy,checked_at desc);

-- A member opts in before the relevant write. A query and a business event
-- can each be used at most once. Clearing history removes the association.
alter table term_observations add column language text check(language in ('zh','en','other')),
 add column follow_kind text check(follow_kind in ('run','link')), add column follow_scenario text,
 add column follow_until timestamptz, add column follow_version int,
 add column run_id uuid, add column change_id uuid,
 add foreign key(space,run_id) references runs(space,id),
 add foreign key(space,issuer,change_id) references relationship_requests(space,issuer,id),
 add check((run_id is null or follow_kind='run') and (change_id is null or follow_kind='link')
    and (follow_kind is null or (trial is not null and follow_until is not null and follow_version is not null)));
create unique index semantic_run_once on term_observations(space,run_id) where run_id is not null;
create unique index semantic_change_once on term_observations(space,issuer,change_id) where change_id is not null;
create unique index semantic_one_follow on term_observations(space,issuer,policy,member,profile)
 where follow_kind is not null and run_id is null and change_id is null;
