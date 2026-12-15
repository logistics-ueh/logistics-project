-- Finds the newest E2 data of one evaluation context when a saved plan is opened or exported (FR-W5-45).
CREATE INDEX IF NOT EXISTS ix_request_payload_context
  ON eupor_request_payloads ((payload->'input'->>'contextId'), (payload->'input'->>'candidateSetId'));
