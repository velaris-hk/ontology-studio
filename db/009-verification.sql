-- Each import is immutable. Published policies pin the source id, never "latest".
CREATE TABLE proof_ledgers (
 space text NOT NULL REFERENCES spaces, id uuid NOT NULL DEFAULT gen_random_uuid(),
 node text NOT NULL, title text NOT NULL, author text NOT NULL, digest text NOT NULL,
 headers jsonb NOT NULL, records jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(space,id), UNIQUE(space,node,digest), UNIQUE(space,node,title)
);
CREATE TABLE proof_templates (
 space text NOT NULL REFERENCES spaces, id uuid NOT NULL DEFAULT gen_random_uuid(),
 node text NOT NULL, title text NOT NULL, author text NOT NULL, plan jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(space,id), UNIQUE(space,node,title)
);
CREATE TABLE proof_trials (
 space text NOT NULL REFERENCES spaces, id uuid NOT NULL DEFAULT gen_random_uuid(),
 node text NOT NULL, author text NOT NULL, model_rev integer NOT NULL, plan jsonb NOT NULL,
 scenario text NOT NULL, entry text NOT NULL, summary jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(space,id)
);
CREATE INDEX proof_trial_lookup ON proof_trials(space,node,model_rev,created_at DESC);
CREATE TABLE proof_issues (
 space text NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), run_id uuid NOT NULL,
 node text NOT NULL, attempt integer NOT NULL, case_rev integer NOT NULL, review_post text NOT NULL,
 category text NOT NULL, action text NOT NULL CHECK(action IN ('hold','track')), message text NOT NULL,
 digest text NOT NULL, author text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 resolved_at timestamptz, resolver text, decision text,
 PRIMARY KEY(space,id), FOREIGN KEY(space,run_id) REFERENCES runs(space,id)
);
CREATE UNIQUE INDEX proof_one_hold ON proof_issues(space,run_id) WHERE action='hold' AND resolved_at IS NULL;
CREATE INDEX proof_issue_case ON proof_issues(space,run_id,created_at);

