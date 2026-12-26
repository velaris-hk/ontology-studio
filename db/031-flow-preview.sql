-- Separate from the redacted trace. Only retained for an explicitly requested first installation.
create table composition_previews (
  space text, issuer text, flow uuid, version int, trial uuid,
  body jsonb not null, fingerprint text not null,
  created_at timestamptz not null default now(),
  primary key(space,issuer,flow,version),
  foreign key(space,issuer,flow,version,trial) references composition_runs(space,issuer,flow,version,id)
);
