-- A pending candidate stays off the normal publish path until the experiment is decided.
create table flow_rollouts (
 space text, issuer text, id uuid, flow uuid not null, baseline integer not null, candidate integer,
 policy integer not null, author text not null, member text not null, grant_id uuid,
 config jsonb not null, seal text not null, revision int not null default 1,
 state text not null check(state in ('pending','watch','canary','full','rolled','finished','rejected','blocked')),
 intent text check(intent in ('start','expand','promote','finish','rollback')),
 proposer text not null, subject text not null, percent int not null default 0 check(percent between 0 and 100),
 assigned int not null default 0, due timestamptz, lease uuid, expires_at timestamptz,
 note text not null default '', checked_at timestamptz, changed_at timestamptz not null default now(),
 primary key(space,issuer,id),
 foreign key(space,issuer,flow,baseline) references composition_versions,
 foreign key(space,issuer,flow,candidate) references composition_versions,
 check(candidate is null or candidate>baseline)
);
create unique index one_flow_experiment on flow_rollouts(space,issuer,flow)
 where state in ('pending','canary','full','blocked') and candidate is not null;
create unique index one_flow_watch on flow_rollouts(space,issuer,flow)
 where state in ('pending','watch') and candidate is null;
create index next_inspection on flow_rollouts(due) where due is not null;
alter table composition_runs add column rollout uuid;
alter table composition_runs add foreign key(space,issuer,rollout) references flow_rollouts;
create index traffic_claims on composition_runs(space,issuer,rollout) where state='running' and rollout is not null;

create table rollout_samples (
 space text, issuer text, rollout uuid, id uuid, edition int,
 source text not null check(source in ('probe','traffic')), percent int not null,
 failed boolean not null, warnings int not null, ms int not null, issue text not null,
 at timestamptz not null default clock_timestamp(),
 primary key(space,issuer,rollout,id,edition),
 foreign key(space,issuer,rollout) references flow_rollouts
);
create index rollout_timeline on rollout_samples(space,issuer,rollout,at desc);

-- Immutable policy revisions and short-lived, server-side execution reservations.
create table partner_policies (
 space text references spaces(id), issuer text, digest text, revision integer,
 policy integer not null, binding text not null, author text not null, actor text not null,
 rules jsonb not null, reviewer text, reason text, created_at timestamptz not null default now(),
 state text not null check(state in ('pending','approved','rejected','withdrawn')),
 primary key(space,issuer,digest,revision),
 check(state not in ('approved','rejected') or (reviewer is not null and reviewer<>author))
);
create unique index one_policy_change on partner_policies(space,issuer,digest) where state='pending';
create table partner_calls (
 space text references spaces(id), issuer text, digest text, id uuid,
 revision integer not null, origin text not null, bytes integer not null,
 state text not null check(state in ('running','done','failed','denied','expired')),
 note text not null, started timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null, ended timestamptz,
 primary key(space,issuer,digest,id)
);
create index partner_window on partner_calls(space,issuer,digest,started desc);
