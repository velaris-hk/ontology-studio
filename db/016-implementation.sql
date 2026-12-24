-- Local implementation inputs are immutable. Historical cells never enter model messages.
create table implementation_inputs (
 space text references spaces,
 id uuid not null,
 author text not null,
 snapshot jsonb not null,
 samples jsonb not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key (space,id)
);
create index implementation_by_author on implementation_inputs(space,author,created_at desc);
