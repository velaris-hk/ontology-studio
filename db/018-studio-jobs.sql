-- The plan is the checkpoint for completed external work. A job may exist before its plan.
create table studio_jobs (
  space text not null references spaces,
  id uuid not null,
  issuer text not null,
  member text not null,
  author text not null,
  kind text not null check(kind in ('describe','converse','validate')),
  engines boolean not null,
  plan uuid,
  revision integer,
  input jsonb,
  result jsonb,
  title text not null,
  phase text not null,
  state text not null check(state in ('queued','running','retrying','waiting','failed','done','superseded')),
  question jsonb,
  attempt integer not null default 0,
  retries integer not null default 0,
  error text,
  due_at timestamptz not null default clock_timestamp(),
  lease uuid,
  expires_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  changed_at timestamptz not null default clock_timestamp(),
  primary key(space,id),
  foreign key(space,plan) references configuration_plans(space,id),
  check ((plan is null)=(revision is null)),
  check ((state='running')=(lease is not null)),
  check ((lease is null)=(expires_at is null)),
  check ((state='waiting')=(question is not null))
);
create index studio_jobs_queue on studio_jobs(due_at,expires_at) where state in ('queued','running','retrying');
create index studio_jobs_inbox on studio_jobs(space,issuer,member,changed_at desc);
create unique index studio_jobs_active_plan on studio_jobs(space,plan) where state in ('queued','running','waiting','retrying');
create table studio_job_events (
  seq bigserial primary key,
  space text not null,
  job uuid not null,
  state text not null,
  phase text not null,
  message text not null,
  notice boolean not null,
  seen_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  foreign key(space,job) references studio_jobs(space,id)
);
create index studio_job_timeline on studio_job_events(space,job,seq desc);
