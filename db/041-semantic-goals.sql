-- One approved scorecard and one shared patrol per workspace, issuer and policy.
create table semantic_goals (
 space text not null references spaces, issuer text not null, policy integer not null, id uuid not null,
 submitted text not null, member text not null, author text not null, grant_id uuid,
 spec jsonb not null, baseline jsonb not null, stage text not null
   check(stage in ('pending','active','returned','withdrawn','stopped','finished')),
 revision integer not null default 1, submitted_at timestamptz not null default now(),
 started_at timestamptz, deadline timestamptz, next_report timestamptz, report_requested boolean not null default false,
 changed_at timestamptz not null default now(), primary key(space,issuer,policy,id)
);
create unique index semantic_goal_open on semantic_goals(space,issuer,policy) where stage in ('pending','active');
create table semantic_goal_events (
 space text not null, issuer text not null, policy integer not null, goal uuid not null, request uuid not null,
 principal text not null, action text not null, note text not null, hash text not null, at timestamptz not null default now(),
 primary key(space,issuer,policy,request), foreign key(space,issuer,policy,goal) references semantic_goals
);
create table semantic_goal_samples (
 space text not null, issuer text not null, policy integer not null, goal uuid not null, inspection uuid not null,
 observed_at timestamptz not null default now(), snapshot jsonb not null, report text
 check(report in ('opening','scheduled','requested','final')),
 primary key(space,issuer,policy,goal,inspection), foreign key(space,issuer,policy,goal) references semantic_goals
);
create index semantic_goal_history on semantic_goal_samples(space,issuer,policy,goal,observed_at desc);
alter table semantic_patrols add column managed_goal uuid,
 add foreign key(space,issuer,policy,managed_goal) references semantic_goals;
alter table semantic_trials add column goal_id uuid, add column goal_metrics text[] not null default '{}',
 add foreign key(space,issuer,policy,goal_id) references semantic_goals;
