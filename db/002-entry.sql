ALTER TABLE runs ADD COLUMN entry text NOT NULL DEFAULT 'board' CHECK(entry IN ('board','agent','native'));
ALTER TABLE runs ADD COLUMN source_mode text NOT NULL DEFAULT 'synthetic' CHECK(source_mode='synthetic');
ALTER TABLE run_steps ADD COLUMN actor_ref text;
ALTER TABLE run_steps ADD COLUMN heartbeat_id uuid;
ALTER TABLE run_steps ADD COLUMN grant_checked_at timestamptz;
CREATE TABLE native_tickets(
  space text NOT NULL, scenario text NOT NULL, token uuid NOT NULL DEFAULT gen_random_uuid(),actor text NOT NULL,
  company uuid NOT NULL, version text NOT NULL, created_at timestamptz DEFAULT now() NOT NULL,
  valid_until timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
  run_id uuid,
  PRIMARY KEY(space,token), UNIQUE(space,run_id),FOREIGN KEY(space,scenario) REFERENCES scenarios, FOREIGN KEY(space,run_id) REFERENCES runs
);
CREATE INDEX runs_by_time ON runs(space,created_at DESC);
CREATE INDEX by_ticket ON native_tickets(space,scenario,valid_until);