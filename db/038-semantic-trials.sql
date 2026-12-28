-- An approved experiment changes query interpretation only, never the underlying ontology.
create table semantic_trials (
  space text not null references spaces, issuer text not null, policy integer not null,
  id uuid not null, author text not null, seed uuid not null, percent int not null check(percent in (10,25,50)),
  state text not null check(state in ('pending','running','promoted','rolled_back','returned','withdrawn')),
  revision int not null default 1, plan jsonb not null, evidence jsonb not null,
  request_hash text not null, created_at timestamptz not null default now(), changed_at timestamptz not null default now(),
  primary key(space,issuer,id)
);
create unique index one_live_semantic_trial on semantic_trials(space,issuer,policy) where state in ('pending','running');
create index semantic_trial_recent on semantic_trials(space,issuer,policy,changed_at desc);
create table semantic_decisions (
  space text not null, issuer text not null, trial uuid not null, request uuid not null,
  reviewer text not null, decision text not null, note text not null, request_hash text not null,
  revision int not null, outcome jsonb not null, decided_at timestamptz not null default now(),
  primary key(space,issuer,request), unique(space,issuer,trial,revision),
  foreign key(space,issuer,trial) references semantic_trials(space,issuer,id)
);
create table semantic_assignments (
  space text not null, issuer text not null, trial uuid not null, member text not null,
  arm text not null check(arm in ('variant','control')),
  primary key(space,issuer,trial,member),
  foreign key(space,issuer,trial) references semantic_trials(space,issuer,id)
);
-- Keep the comparison on the same observation as the original result and later human labels.
alter table term_observations
 add column topic_hash text,
 add column followup boolean not null default false,
 add column searched boolean not null default false,
 add column trial uuid,
 add column arm text check(arm in ('variant','control')),
 add column alternative jsonb,
 add foreign key(space,issuer,trial) references semantic_trials(space,issuer,id),
 add check((trial is null)=(arm is null) and (trial is null)=(alternative is null));
create index semantic_exposures on term_observations(space,issuer,trial) where trial is not null;
create index semantic_repeats on term_observations(space,issuer,member,profile,policy,topic_hash,observed_at desc) where topic_hash is not null;
