CREATE TABLE rule_versions (
 space text NOT NULL REFERENCES spaces, rev integer NOT NULL CHECK (rev>0),
 model_rev integer NOT NULL, parent_rev integer, author text NOT NULL,
 state text NOT NULL CHECK (state IN ('draft','failed','simulated','pending','approved','rejected','published')),
 program jsonb NOT NULL, report jsonb NOT NULL, engine text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 submit_note text, reviewer text, review_note text, reviewed_at timestamptz,
 publisher text, publish_note text, published_at timestamptz,
 PRIMARY KEY(space,rev), FOREIGN KEY(space,model_rev) REFERENCES releases,
 FOREIGN KEY(space,parent_rev) REFERENCES rule_versions,
 CHECK (reviewer IS NULL OR reviewer<>author),
 CHECK (state NOT IN ('approved','rejected','published') OR (reviewer IS NOT NULL AND review_note IS NOT NULL)),
 CHECK ((state='published')=(publisher IS NOT NULL AND published_at IS NOT NULL)),
 CHECK (publisher IS NULL OR publisher<>reviewer)
);
ALTER TABLE runs ADD COLUMN rule_rev integer;
ALTER TABLE runs ADD CONSTRAINT runs_rule_fk FOREIGN KEY(space,rule_rev) REFERENCES rule_versions;
ALTER TABLE runs ADD UNIQUE(space,id,rule_rev);
CREATE TABLE rule_calls (
 space text NOT NULL, run_id uuid NOT NULL, rule_rev integer NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(), step text NOT NULL,
 actor_ref text NOT NULL, role text NOT NULL, heartbeat_id uuid, binding_id uuid NOT NULL,
 label text NOT NULL, paths jsonb NOT NULL, result jsonb NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('pass','block','manual','need','amount')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(space,id), UNIQUE(space,run_id,step),
 FOREIGN KEY(space,run_id,rule_rev) REFERENCES runs(space,id,rule_rev),
 FOREIGN KEY(space,binding_id) REFERENCES bindings
);
