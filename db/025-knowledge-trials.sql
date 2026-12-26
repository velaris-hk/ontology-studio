-- The signed launch belongs to the same review and edition as the forecast.
alter table lesson_changes add column rollout jsonb;
create table lesson_trials (
 space text not null, issuer text not null, lesson_id uuid not null, id uuid not null,
 seed uuid not null default gen_random_uuid(), original int not null, candidate int not null check(candidate=original+1),
 percent int not null check(percent between 1 and 99), phase int not null default 1,
 state text not null default 'running' check(state in ('running','promote','rollback','revise','withdrawn')),
 started_at timestamptz not null default now(), ended_at timestamptz,
 primary key(space,issuer,lesson_id,id),
 foreign key(space,issuer,id) references lesson_changes(space,issuer,id),
 foreign key(space,issuer,lesson_id,original) references lesson_editions(space,issuer,lesson_id,revision),
 foreign key(space,issuer,lesson_id,candidate) references lesson_editions(space,issuer,lesson_id,revision)
);
create unique index one_running_trial on lesson_trials(space,issuer,lesson_id) where state='running';
alter table run_lessons add column trial_id uuid,
 add column arm text check(arm in ('control','variant')), add column phase int,
 add constraint scoped_trial foreign key(space,issuer,lesson_id,trial_id) references lesson_trials,
 add constraint pinned_group check((trial_id is null and arm is null and phase is null) or
 (trial_id is not null and arm is not null and phase is not null and phase>0));
create index trial_allocations on run_lessons(space,issuer,lesson_id,trial_id,phase) where trial_id is not null;
create table trial_decisions (
 space text not null, issuer text not null, lesson_id uuid not null, trial_id uuid not null,
 id uuid not null, action text not null check(action in ('expand','promote','revise','rollback')),
 percent int check(percent between 1 and 99), phase int not null, snapshot text not null, comparison jsonb not null,
 author text not null, reason text not null, submitted_at timestamptz not null default now(),
 state text not null default 'pending' check(state in ('pending','approved','rejected','cancelled')),
 reviewer text, note text, decided_at timestamptz,
 primary key(space,issuer,id), foreign key(space,issuer,lesson_id,trial_id) references lesson_trials,
 check((action='expand')=(percent is not null)),
 check(state='pending' or (reviewer is not null and note is not null and decided_at is not null)),
 check(state<>'approved' or reviewer<>author)
);
create unique index one_pending_trial_decision on trial_decisions(space,issuer,lesson_id,trial_id) where state='pending';
