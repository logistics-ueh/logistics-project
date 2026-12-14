-- Record immutable content fingerprints for versioned D1 and D2 records.
-- Legacy rows cannot be reconstructed from their normalized columns alone.
-- Mark them unverified so callers must submit a new source version before reuse.
ALTER TABLE ho_so ADD COLUMN noi_dung_hash text;
UPDATE ho_so SET noi_dung_hash = 'legacy-unverified:' || ma_ban_hs WHERE noi_dung_hash IS NULL;
ALTER TABLE ho_so ALTER COLUMN noi_dung_hash SET NOT NULL;

ALTER TABLE tap_ung_vien ADD COLUMN noi_dung_hash text;
UPDATE tap_ung_vien SET noi_dung_hash = 'legacy-unverified:' || ma_ban_tap WHERE noi_dung_hash IS NULL;
ALTER TABLE tap_ung_vien ALTER COLUMN noi_dung_hash SET NOT NULL;
