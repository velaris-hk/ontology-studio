CREATE TABLE spaces(
 id text PRIMARY KEY, title text NOT NULL, model_rev int NOT NULL DEFAULT 0,
 draft jsonb NOT NULL DEFAULT '{"types":[],"links":[]}', edit_seq integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE releases(
 space text REFERENCES spaces, rev int CHECK(rev>0), definition jsonb NOT NULL,
 actor text NOT NULL, note text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(space,rev)
);
CREATE TABLE objects(
 space text NOT NULL REFERENCES spaces, id uuid NOT NULL DEFAULT gen_random_uuid(), kind text NOT NULL,
 namespace text NOT NULL, code text NOT NULL, title text NOT NULL, rev int NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(space,id), UNIQUE(space,kind,namespace,code), FOREIGN KEY(space,rev) REFERENCES releases
);
CREATE TABLE links(
 space text NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), from_id uuid NOT NULL, to_id uuid NOT NULL,
 relation text NOT NULL, basis text NOT NULL, actor text NOT NULL, rev int NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(space,id), UNIQUE(space,from_id,to_id,relation),
 FOREIGN KEY(space,from_id) REFERENCES objects, FOREIGN KEY(space,to_id) REFERENCES objects,
 FOREIGN KEY(space,rev) REFERENCES releases, CHECK(from_id<>to_id)
);
CREATE TABLE sources(
 space text NOT NULL REFERENCES spaces, id uuid NOT NULL DEFAULT gen_random_uuid(), ref text NOT NULL,
 title text NOT NULL, content_rev int NOT NULL CHECK(content_rev>0), policy_rev int NOT NULL CHECK(policy_rev>0),
 state text NOT NULL CHECK(state IN ('pending','published','rejected','revoked')), submitted_by text NOT NULL,
 audience text NOT NULL CHECK(audience IN ('business','finance')), valid_until timestamptz,
 reviewer text, reason text, created_at timestamptz NOT NULL DEFAULT now(), changed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(space,id), UNIQUE(space,ref,content_rev),
 CHECK(state<>'published' OR (reviewer IS NOT NULL AND reviewer<>submitted_by))
);
CREATE TABLE facts(
 space text NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), object_id uuid NOT NULL,
 property text NOT NULL, val jsonb NOT NULL, rev int NOT NULL, superseded_by uuid,
 PRIMARY KEY(space,id), FOREIGN KEY(space,object_id) REFERENCES objects,
 FOREIGN KEY(space,rev) REFERENCES releases, FOREIGN KEY(space,superseded_by) REFERENCES facts
);
CREATE INDEX active_fact_lookup ON facts(space,object_id,property) WHERE superseded_by IS NULL;
CREATE TABLE evidence(
 space text NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), source_id uuid NOT NULL,
 fact_id uuid NOT NULL, locator text NOT NULL, excerpt text NOT NULL, PRIMARY KEY(space,id),
 FOREIGN KEY(space,source_id) REFERENCES sources, FOREIGN KEY(space,fact_id) REFERENCES facts,
 UNIQUE(space,fact_id,source_id)
);
CREATE INDEX by_source ON evidence(space,source_id);
CREATE TABLE bindings(
 space text NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), snapshot uuid NOT NULL DEFAULT gen_random_uuid(),
 actor text NOT NULL, consumer text NOT NULL, purpose text NOT NULL, object_id uuid NOT NULL,
 paths text[] NOT NULL, rev int NOT NULL, valid_until timestamptz NOT NULL,
 PRIMARY KEY(space,id), FOREIGN KEY(space,object_id) REFERENCES objects, FOREIGN KEY(space,rev) REFERENCES releases
);
CREATE TABLE bound_evidence(
 space text NOT NULL, binding_id uuid NOT NULL, evidence_id uuid NOT NULL, policy_rev int NOT NULL,
 PRIMARY KEY(space,binding_id,evidence_id), FOREIGN KEY(space,binding_id) REFERENCES bindings,
 FOREIGN KEY(space,evidence_id) REFERENCES evidence
);
CREATE INDEX used_evidence ON bound_evidence(space,evidence_id);
CREATE TABLE audit(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, space text NOT NULL REFERENCES spaces,
 actor text NOT NULL, operation text NOT NULL, subject text NOT NULL, info jsonb NOT NULL,
 at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX space_timeline ON audit(space,seq DESC);
CREATE TABLE inbox(
 space text NOT NULL, actor text NOT NULL, idem text NOT NULL, body jsonb NOT NULL, source_id uuid NOT NULL,
 PRIMARY KEY(space,actor,idem), FOREIGN KEY(space,source_id) REFERENCES sources
);
CREATE TABLE scenarios(
 space text NOT NULL REFERENCES spaces, code text NOT NULL, label text NOT NULL, object_ids jsonb NOT NULL,
 PRIMARY KEY(space,code)
);
CREATE TABLE runs(
 space text NOT NULL, id uuid DEFAULT gen_random_uuid(), scenario text NOT NULL, actor text NOT NULL,
 company uuid NOT NULL, version text NOT NULL, request_key uuid NOT NULL, case_id uuid,
 state text NOT NULL CHECK(state IN ('running','accepted','manual','need','blocked','error')),
 current_step text, external_rev int, handoff jsonb, error text, summary jsonb, created_at timestamptz NOT NULL DEFAULT now(),
 changed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(space,id), UNIQUE(space,case_id), UNIQUE(space,request_key),
 FOREIGN KEY(space,scenario) REFERENCES scenarios
);
CREATE UNIQUE INDEX one_active_case ON runs(space,scenario) WHERE state='running';
CREATE TABLE run_steps(
 space text NOT NULL, run_id uuid NOT NULL, ordinal int NOT NULL, step text NOT NULL, role text NOT NULL,
 action text NOT NULL, decision text, binding_id uuid, state text NOT NULL, remote_rev int NOT NULL,
 next_step text, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(space,run_id,ordinal), FOREIGN KEY(space,run_id) REFERENCES runs,
 FOREIGN KEY(space,binding_id) REFERENCES bindings
);