-- Only external references and checked summaries. No credentials, prompts or payloads.
CREATE TABLE engine_receipts (
  space text NOT NULL REFERENCES spaces,
  stamp text NOT NULL,
  engine text NOT NULL CHECK(engine IN ('foundry','semantic','verify','question','assets')),
  report jsonb NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(space,stamp,engine)
);
