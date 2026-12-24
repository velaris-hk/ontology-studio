-- Execution attempts are local to a run. Preserve old receipts and allow multiple rules per trigger.
ALTER TABLE rule_calls ADD COLUMN rule_key text;
UPDATE rule_calls SET rule_key=step;
ALTER TABLE rule_calls ALTER COLUMN rule_key SET NOT NULL;
ALTER TABLE rule_calls ADD COLUMN attempt int NOT NULL DEFAULT 0 CHECK(attempt>=0);
ALTER TABLE rule_calls ADD COLUMN field_map jsonb;
ALTER TABLE rule_calls ADD COLUMN effect text;
ALTER TABLE rule_calls DROP CONSTRAINT rule_calls_space_run_id_step_key;
ALTER TABLE rule_calls ADD UNIQUE(space,run_id,step,rule_key,attempt);

ALTER TABLE runs ADD COLUMN attempt int NOT NULL DEFAULT 0 CHECK(attempt>=0);
ALTER TABLE runs ADD COLUMN resumable boolean NOT NULL DEFAULT false;
ALTER TABLE run_steps ADD COLUMN attempt int NOT NULL DEFAULT 0 CHECK(attempt>=0);

CREATE TABLE receipt_supplements (
 space text NOT NULL, run_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
 request_key uuid NOT NULL, attempt int NOT NULL CHECK(attempt>0), case_rev int NOT NULL,
 original_binding uuid NOT NULL, payment text NOT NULL, refund text NOT NULL, voucher text NOT NULL,
 paid_back bigint NOT NULL CHECK(paid_back>=0 AND paid_back<1000000000000),
 payment_status text NOT NULL CHECK(payment_status IN ('已到账','处理中','失败')),
 evidence text NOT NULL, author text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL CHECK(state IN ('pending','approved','rejected')),
 reviewer text, review_note text, reviewed_at timestamptz,
 PRIMARY KEY(space,id), UNIQUE(space,request_key),
 FOREIGN KEY(space,run_id) REFERENCES runs,
 FOREIGN KEY(space,original_binding) REFERENCES bindings,
 CHECK (reviewer IS NULL OR reviewer<>author),
 CHECK ((state='pending')=(reviewer IS NULL)),
 CHECK (state='pending' OR (review_note IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE UNIQUE INDEX one_supplement ON receipt_supplements(space,run_id,attempt) WHERE state<>'rejected';
CREATE UNIQUE INDEX distinct_voucher ON receipt_supplements(space,run_id,voucher) WHERE state<>'rejected';
ALTER TABLE bindings ADD COLUMN supplement_id uuid;
ALTER TABLE bindings ADD COLUMN renewed_from uuid;
ALTER TABLE bindings ADD FOREIGN KEY(space,supplement_id) REFERENCES receipt_supplements;
ALTER TABLE bindings ADD FOREIGN KEY(space,renewed_from) REFERENCES bindings;
