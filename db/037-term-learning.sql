-- Queries stay in the existing, bounded personal conversation. Only IDs and outcome counts live here.
create table term_observations (
  space text not null references spaces, issuer text not null, member text not null,
  profile text not null, policy integer not null, id uuid not null,
  predicted text[] not null, ambiguous boolean not null, recalled text[] not null,
  expected text[], relevant text[], edition integer not null,
  observed_at timestamptz not null default now(),
  primary key (space, issuer, member, profile, policy, id)
);
create index term_measurement on term_observations(space, issuer, policy, observed_at desc);
-- One private set of extracted phrases, never the uploaded file, spreadsheet data or transcript.
create table term_discovery (
  space text not null references spaces, issuer text not null, member text not null,
  profile text not null, policy integer not null, batch jsonb not null,
  created_at timestamptz not null default now(),
  primary key (space, issuer, member, profile, policy)
);
-- Immutable review evidence contains counts only, plus a fingerprint and the candidate reference.
alter table studio_terms add column assessment jsonb;
