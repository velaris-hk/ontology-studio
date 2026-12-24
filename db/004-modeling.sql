CREATE TABLE modeling_jobs(
  space text NOT NULL REFERENCES spaces, id uuid NOT NULL DEFAULT gen_random_uuid(),
  base_rev integer NOT NULL, base_seq integer NOT NULL,
  author text NOT NULL, fingerprint text NOT NULL, mode text NOT NULL CHECK(mode IN ('standard','deep')),
  files jsonb NOT NULL, state text NOT NULL CHECK(state IN ('running','pending','approved','rejected','published','failed','unchanged')),
  items jsonb NOT NULL DEFAULT '[]', stats jsonb, warnings jsonb NOT NULL DEFAULT '[]',
  decisions jsonb, reviewer text, review_note text, publish_note text, failure text,
  published_rev integer, created_at timestamptz NOT NULL DEFAULT now(),
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(space,id), FOREIGN KEY(space,published_rev) REFERENCES releases(space,rev),
  CHECK(reviewer IS NULL OR reviewer<>author),
  CHECK(state NOT IN ('approved','rejected','published') OR (decisions IS NOT NULL AND reviewer IS NOT NULL)),
  CHECK((state='published')=(published_rev IS NOT NULL))
);
CREATE UNIQUE INDEX modeling_active ON modeling_jobs(space) WHERE state='running';
CREATE UNIQUE INDEX modeling_source ON modeling_jobs(space,base_seq,fingerprint) WHERE state NOT IN ('failed','rejected');
CREATE INDEX modeling_chronological ON modeling_jobs(space,created_at DESC);
