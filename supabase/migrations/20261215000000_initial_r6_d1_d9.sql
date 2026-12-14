-- EUPOR R6 logical model: 36 tables mapped to data stores D1-D9.
-- R6 specifies logical attributes and keys. PostgreSQL physical types/indexes
-- are implementation choices. Source/sample JSON remains in its own fixtures.

CREATE TABLE IF NOT EXISTS eupor_data_store_catalog (
  store_code text PRIMARY KEY CHECK (store_code IN ('D1','D2','D3','D4','D5','D6','D7','D8','D9')),
  description text NOT NULL,
  table_names text[] NOT NULL
);

INSERT INTO eupor_data_store_catalog(store_code, description, table_names) VALUES
('D1','Phiên bản hồ sơ mạng, nút, làn, hướng, pha và chuyển tiếp',ARRAY['ho_so','nut_giao','cau_hinh_nut','huong','lan','lan_huong','pha','pha_huong','chuyen_pha']),
('D2','Phiên bản tập ứng viên và kết quả xét nút',ARRAY['tap_ung_vien','nut_trong_tap']),
('D3','Pha được báo cáo và các bộ quan sát đã phân loại',ARRAY['pha_bao_cao','bo_quan_sat','so_do_huong']),
('D4','Kết quả tư vấn và từng lượt xét pha',ARRAY['tu_van','lan_xet']),
('D5','Bối cảnh, gói nâng cấp, lần chạy, chỉ số nhóm xe và đối chứng',ARRAY['boi_canh','goi_nang_cap','lan_chay','chi_so_run','doi_chung']),
('D6','Phiên bản bộ lợi ích và lợi ích riêng từng nút',ARRAY['bo_loi_ich','loi_ich_nut','eupor_benefit_group_metrics']),
('D7','Điều kiện đầu tư, phạm vi ràng buộc và báo giá',ARRAY['dieu_kien_dt','pham_vi_dt','bao_gia']),
('D8','Phiên bản phương án, nút được chọn và kết quả đối chiếu nhỏ',ARRAY['phuong_an','nut_duoc_chon','doi_chieu_nho']),
('D9','Yêu cầu, báo cáo, lần xuất, sự kiện và thông báo',ARRAY['yeu_cau','bao_cao','muc_tu_van','muc_dau_tu','lan_xuat','su_kien','thong_bao','eupor_request_payloads'])
ON CONFLICT (store_code) DO UPDATE SET description=EXCLUDED.description, table_names=EXCLUDED.table_names;

-- D9: request identity is shared by the R6 business data stores.
CREATE TABLE IF NOT EXISTS yeu_cau (
  ma_yc text PRIMARY KEY,
  vai_tro text NOT NULL CHECK (vai_tro IN ('E1','E2')),
  loai_yc text NOT NULL,
  luc_nhan timestamptz NOT NULL DEFAULT now(),
  tham_chieu_goc text,
  pham_vi_tra text,
  moc_tra timestamptz,
  external_case_id text,
  created_by uuid
);
CREATE INDEX IF NOT EXISTS ix_yeu_cau_role_time ON yeu_cau(vai_tro, luc_nhan DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ux_yeu_cau_external_case ON yeu_cau(external_case_id) WHERE external_case_id IS NOT NULL;

-- D1: published network/configuration versions and their relational detail.
CREATE TABLE IF NOT EXISTS ho_so (
  ma_ban_hs text PRIMARY KEY,
  ma_yc text NOT NULL REFERENCES yeu_cau(ma_yc),
  ma_ho_so text NOT NULL,
  phien_ban integer NOT NULL CHECK (phien_ban > 0),
  khu_vuc text,
  ma_mang text,
  nguon jsonb NOT NULL DEFAULT '{}'::jsonb,
  trang_thai text NOT NULL DEFAULT 'draft',
  luc_cong_bo timestamptz,
  UNIQUE (ma_ho_so, phien_ban)
);
CREATE TABLE IF NOT EXISTS nut_giao (
  ma_nut text PRIMARY KEY,
  ten_nut text NOT NULL
);
CREATE TABLE IF NOT EXISTS cau_hinh_nut (
  ma_ban_hs text NOT NULL REFERENCES ho_so(ma_ban_hs),
  ma_nut text NOT NULL REFERENCES nut_giao(ma_nut),
  co_den boolean NOT NULL,
  nguon_den text,
  co_so_gio text NOT NULL,
  han_moi_s integer CHECK (han_moi_s IS NULL OR han_moi_s >= 0),
  quy_tac_tu_van text NOT NULL,
  quy_tac_thoi_luong text NOT NULL,
  ct_du_phong jsonb,
  PRIMARY KEY (ma_ban_hs, ma_nut)
);
CREATE TABLE IF NOT EXISTS huong (
  ma_huong text PRIMARY KEY,
  ma_ban_hs text NOT NULL,
  ma_nut text NOT NULL,
  ky_hieu text NOT NULL,
  mo_ta text,
  UNIQUE (ma_ban_hs, ma_nut, ma_huong),
  FOREIGN KEY (ma_ban_hs, ma_nut) REFERENCES cau_hinh_nut(ma_ban_hs, ma_nut)
);
CREATE TABLE IF NOT EXISTS lan (
  ma_lan text PRIMARY KEY,
  ma_ban_hs text NOT NULL,
  ma_nut text NOT NULL,
  ky_hieu text NOT NULL,
  mo_ta text,
  UNIQUE (ma_ban_hs, ma_nut, ma_lan),
  FOREIGN KEY (ma_ban_hs, ma_nut) REFERENCES cau_hinh_nut(ma_ban_hs, ma_nut)
);
CREATE TABLE IF NOT EXISTS lan_huong (
  ma_lan text NOT NULL REFERENCES lan(ma_lan),
  ma_huong text NOT NULL REFERENCES huong(ma_huong),
  PRIMARY KEY (ma_lan, ma_huong)
);
CREATE TABLE IF NOT EXISTS pha (
  ma_pha text PRIMARY KEY,
  ma_ban_hs text NOT NULL,
  ma_nut text NOT NULL,
  ky_hieu text NOT NULL,
  xanh_min_s integer NOT NULL CHECK (xanh_min_s >= 0),
  xanh_max_s integer NOT NULL CHECK (xanh_max_s >= xanh_min_s),
  UNIQUE (ma_ban_hs, ma_nut, ma_pha),
  FOREIGN KEY (ma_ban_hs, ma_nut) REFERENCES cau_hinh_nut(ma_ban_hs, ma_nut)
);
CREATE TABLE IF NOT EXISTS pha_huong (
  ma_pha text NOT NULL REFERENCES pha(ma_pha),
  ma_huong text NOT NULL REFERENCES huong(ma_huong),
  PRIMARY KEY (ma_pha, ma_huong)
);
CREATE TABLE IF NOT EXISTS chuyen_pha (
  pha_di text NOT NULL REFERENCES pha(ma_pha),
  pha_den text NOT NULL REFERENCES pha(ma_pha),
  quy_tac_dem text NOT NULL,
  dem_s integer NOT NULL CHECK (dem_s >= 0),
  PRIMARY KEY (pha_di, pha_den),
  CHECK (pha_di <> pha_den)
);
CREATE INDEX IF NOT EXISTS ix_ho_so_request ON ho_so(ma_yc);
CREATE INDEX IF NOT EXISTS ix_huong_config ON huong(ma_ban_hs, ma_nut);
CREATE INDEX IF NOT EXISTS ix_pha_config ON pha(ma_ban_hs, ma_nut);

-- D2: versioned candidate sets.
CREATE TABLE IF NOT EXISTS tap_ung_vien (
  ma_ban_tap text PRIMARY KEY,
  ma_ban_hs text NOT NULL REFERENCES ho_so(ma_ban_hs),
  ma_yc text NOT NULL REFERENCES yeu_cau(ma_yc),
  ma_tap text NOT NULL,
  phien_ban integer NOT NULL CHECK (phien_ban > 0),
  pham_vi text NOT NULL,
  tieu_chi text NOT NULL,
  luc_lap timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ma_tap, phien_ban)
);
CREATE TABLE IF NOT EXISTS nut_trong_tap (
  ma_ban_tap text NOT NULL REFERENCES tap_ung_vien(ma_ban_tap),
  ma_nut text NOT NULL REFERENCES nut_giao(ma_nut),
  ket_luan text NOT NULL,
  ly_do text,
  PRIMARY KEY (ma_ban_tap, ma_nut)
);
CREATE INDEX IF NOT EXISTS ix_candidate_set_request ON tap_ung_vien(ma_yc);

-- D3: immutable imported observation and reported phase versions.
CREATE SEQUENCE IF NOT EXISTS eupor_observation_version_seq;
CREATE TABLE IF NOT EXISTS pha_bao_cao (
  ma_anh_pha text PRIMARY KEY,
  ma_yc text NOT NULL REFERENCES yeu_cau(ma_yc),
  ma_pha text REFERENCES pha(ma_pha),
  ky_hieu_goc text,
  da_chay_s integer CHECK (da_chay_s IS NULL OR da_chay_s >= 0),
  luc_xac_nhan timestamptz,
  co_so_gio text NOT NULL,
  nguon jsonb NOT NULL DEFAULT '{}'::jsonb,
  chat_luong text NOT NULL
);
CREATE TABLE IF NOT EXISTS bo_quan_sat (
  ma_ban_qs text PRIMARY KEY,
  ma_yc text NOT NULL REFERENCES yeu_cau(ma_yc),
  ma_ban_hs text,
  ma_nut text,
  ma_anh_pha text REFERENCES pha_bao_cao(ma_anh_pha),
  ma_qs text NOT NULL,
  phien_ban integer NOT NULL CHECK (phien_ban > 0),
  luc_do timestamptz,
  luc_xet timestamptz,
  co_so_gio text NOT NULL,
  nguon jsonb NOT NULL DEFAULT '{}'::jsonb,
  chat_luong text NOT NULL,
  can_tu_van boolean NOT NULL DEFAULT true,
  UNIQUE (ma_qs, phien_ban),
  FOREIGN KEY (ma_ban_hs, ma_nut) REFERENCES cau_hinh_nut(ma_ban_hs, ma_nut)
);
CREATE TABLE IF NOT EXISTS so_do_huong (
  ma_ban_qs text NOT NULL REFERENCES bo_quan_sat(ma_ban_qs),
  dong integer NOT NULL CHECK (dong >= 0),
  ma_huong text REFERENCES huong(ma_huong),
  huong_goc text,
  loai_do text NOT NULL,
  gia_tri numeric(18,3),
  don_vi text NOT NULL,
  dinh_nghia text NOT NULL,
  tinh_trang text NOT NULL CHECK (tinh_trang IN ('measured','missing','invalid','stale','uncertain')),
  ly_do text,
  PRIMARY KEY (ma_ban_qs, dong),
  CHECK (tinh_trang <> 'measured' OR gia_tri IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ix_observation_request ON bo_quan_sat(ma_yc, luc_xet DESC);
CREATE INDEX IF NOT EXISTS ix_phase_report_request ON pha_bao_cao(ma_yc, luc_xac_nhan DESC);

-- D4: advice and each normal/fallback validation attempt.
CREATE TABLE IF NOT EXISTS tu_van (
  ma_tu_van text PRIMARY KEY,
  ma_yc text NOT NULL REFERENCES yeu_cau(ma_yc),
  ma_ban_qs text NOT NULL REFERENCES bo_quan_sat(ma_ban_qs),
  pha_dich text REFERENCES pha(ma_pha),
  trang_thai text NOT NULL,
  hanh_dong text,
  thoi_luong_s integer CHECK (thoi_luong_s IS NULL OR thoi_luong_s >= 0),
  nghia_thoi_luong text,
  ly_do text,
  can_bo_sung jsonb NOT NULL DEFAULT '[]'::jsonb,
  luc_lap timestamptz NOT NULL DEFAULT now(),
  da_ap_dung boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS lan_xet (
  ma_tu_van text NOT NULL REFERENCES tu_van(ma_tu_van),
  thu_tu integer NOT NULL CHECK (thu_tu > 0),
  pha_xet text REFERENCES pha(ma_pha),
  nhanh text NOT NULL CHECK (nhanh IN ('normal','fallback')),
  hanh_dong text,
  thoi_luong_s integer CHECK (thoi_luong_s IS NULL OR thoi_luong_s >= 0),
  ket_qua text NOT NULL,
  ly_do text,
  PRIMARY KEY (ma_tu_van, thu_tu),
  CHECK (nhanh <> 'fallback' OR thu_tu <= 2)
);
CREATE INDEX IF NOT EXISTS ix_advice_request ON tu_van(ma_yc, luc_lap DESC);

-- D5: offline simulation evidence, statistics by every available vehicle group.
CREATE TABLE IF NOT EXISTS boi_canh (
  ma_bc text PRIMARY KEY,
  ma_ban_tap text NOT NULL REFERENCES tap_ung_vien(ma_ban_tap),
  bam_cau_hinh text NOT NULL,
  bam_mang text NOT NULL,
  bam_nhu_cau text NOT NULL,
  hat_giong integer NOT NULL,
  bat_dau numeric(18,3) NOT NULL,
  ket_thuc numeric(18,3) NOT NULL,
  ban_quan_sat text NOT NULL,
  dinh_nghia_chi_so text NOT NULL,
  tap_xe text NOT NULL,
  quy_tac_gop text NOT NULL,
  CHECK (ket_thuc > bat_dau)
);
CREATE TABLE IF NOT EXISTS goi_nang_cap (
  ma_goi text PRIMARY KEY,
  ten_goi text NOT NULL,
  noi_dung text NOT NULL,
  nguon jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS lan_chay (
  ma_run text PRIMARY KEY,
  ma_yc text NOT NULL REFERENCES yeu_cau(ma_yc),
  nut_nang_cap text REFERENCES nut_giao(ma_nut),
  ma_goi text REFERENCES goi_nang_cap(ma_goi),
  vai_run text NOT NULL CHECK (vai_run IN ('baseline','variant')),
  bam_mang text NOT NULL,
  bam_cau_hinh text NOT NULL,
  bam_nhu_cau text NOT NULL,
  hat_giong integer NOT NULL,
  bat_dau numeric(18,3) NOT NULL,
  ket_thuc numeric(18,3) NOT NULL,
  ban_quan_sat text NOT NULL,
  ban_dieu_khien text NOT NULL,
  dinh_nghia_chi_so text NOT NULL,
  tap_xe text NOT NULL,
  tep_goc text NOT NULL,
  UNIQUE (ma_run, vai_run),
  CHECK (ket_thuc > bat_dau),
  CHECK ((vai_run = 'baseline' AND nut_nang_cap IS NULL AND ma_goi IS NULL)
      OR (vai_run = 'variant' AND nut_nang_cap IS NOT NULL AND ma_goi IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS chi_so_run (
  ma_run text NOT NULL REFERENCES lan_chay(ma_run),
  nhom_xe text NOT NULL CHECK (nhom_xe IN ('all_vehicles','freight')),
  n_du_kien integer CHECK (n_du_kien IS NULL OR n_du_kien >= 0),
  n_khoi_hanh integer CHECK (n_khoi_hanh IS NULL OR n_khoi_hanh >= 0),
  n_den integer CHECK (n_den IS NULL OR n_den >= 0),
  n_dang_chay integer CHECK (n_dang_chay IS NULL OR n_dang_chay >= 0),
  n_chua_vao integer CHECK (n_chua_vao IS NULL OR n_chua_vao >= 0),
  n_dich_chuyen integer CHECK (n_dich_chuyen IS NULL OR n_dich_chuyen >= 0),
  n_loai integer CHECK (n_loai IS NULL OR n_loai >= 0),
  co_loi boolean,
  tong_mat_s numeric(20,3) CHECK (tong_mat_s IS NULL OR tong_mat_s >= 0),
  tb_hanh_trinh_s numeric(20,3) CHECK (tb_hanh_trinh_s IS NULL OR tb_hanh_trinh_s >= 0),
  tb_cho_s numeric(20,3) CHECK (tb_cho_s IS NULL OR tb_cho_s >= 0),
  chat_luong text NOT NULL,
  PRIMARY KEY (ma_run, nhom_xe)
);
CREATE TABLE IF NOT EXISTS doi_chung (
  ma_ban_dc text PRIMARY KEY,
  ma_bc text NOT NULL REFERENCES boi_canh(ma_bc),
  run_moc text REFERENCES lan_chay(ma_run),
  run_thu text REFERENCES lan_chay(ma_run),
  ma_yc text NOT NULL REFERENCES yeu_cau(ma_yc),
  ma_ho_so_dc text NOT NULL,
  phien_ban integer NOT NULL CHECK (phien_ban > 0),
  nguon jsonb NOT NULL DEFAULT '{}'::jsonb,
  ket_qua_dieu_kien text NOT NULL,
  ket_qua_day_du text NOT NULL,
  trang_thai text NOT NULL,
  ly_do text,
  UNIQUE (ma_ho_so_dc, phien_ban),
  CHECK (run_moc IS NULL OR run_thu IS NULL OR run_moc <> run_thu)
);
CREATE INDEX IF NOT EXISTS ix_run_request ON lan_chay(ma_yc, vai_run);
CREATE INDEX IF NOT EXISTS ix_run_node_package ON lan_chay(nut_nang_cap, ma_goi);
CREATE INDEX IF NOT EXISTS ix_compare_context ON doi_chung(ma_bc, trang_thai);

-- D6: immutable benefit snapshots, retaining both all-vehicle and freight metrics.
CREATE TABLE IF NOT EXISTS bo_loi_ich (
  ma_ban_li text PRIMARY KEY,
  ma_bc text NOT NULL REFERENCES boi_canh(ma_bc),
  ma_yc text NOT NULL REFERENCES yeu_cau(ma_yc),
  ma_bo text NOT NULL,
  phien_ban integer NOT NULL CHECK (phien_ban > 0),
  luc_lap timestamptz NOT NULL DEFAULT now(),
  trang_thai text NOT NULL,
  UNIQUE (ma_bo, phien_ban)
);
CREATE TABLE IF NOT EXISTS loi_ich_nut (
  ma_ban_li text NOT NULL REFERENCES bo_loi_ich(ma_ban_li),
  ma_nut text NOT NULL REFERENCES nut_giao(ma_nut),
  ma_ban_dc text REFERENCES doi_chung(ma_ban_dc),
  ma_goi text REFERENCES goi_nang_cap(ma_goi),
  loi_ich_s numeric(20,3),
  san_sang text NOT NULL,
  ly_do text,
  PRIMARY KEY (ma_ban_li, ma_nut)
);

-- D7: versioned investment constraints and package prices.
CREATE TABLE IF NOT EXISTS dieu_kien_dt (
  ma_ban_dk text PRIMARY KEY,
  ma_bc text NOT NULL REFERENCES boi_canh(ma_bc),
  ma_yc text NOT NULL REFERENCES yeu_cau(ma_yc),
  ma_dieu_kien text NOT NULL,
  phien_ban integer NOT NULL CHECK (phien_ban > 0),
  ngan_sach_vnd bigint CHECK (ngan_sach_vnd IS NULL OR ngan_sach_vnd >= 0),
  nguon_ngan_sach jsonb NOT NULL DEFAULT '{}'::jsonb,
  che_do_tap text NOT NULL,
  trang_thai text NOT NULL,
  luc_lap timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ma_dieu_kien, phien_ban)
);
CREATE TABLE IF NOT EXISTS pham_vi_dt (
  ma_ban_dk text NOT NULL REFERENCES dieu_kien_dt(ma_ban_dk),
  ma_nut text NOT NULL REFERENCES nut_giao(ma_nut),
  duoc_yeu_cau boolean NOT NULL,
  bat_buoc boolean NOT NULL DEFAULT false,
  cam_chon boolean NOT NULL DEFAULT false,
  PRIMARY KEY (ma_ban_dk, ma_nut),
  CHECK (NOT (bat_buoc AND cam_chon))
);
CREATE TABLE IF NOT EXISTS bao_gia (
  ma_ban_dk text NOT NULL REFERENCES dieu_kien_dt(ma_ban_dk),
  ma_nut text NOT NULL REFERENCES nut_giao(ma_nut),
  ma_goi text NOT NULL REFERENCES goi_nang_cap(ma_goi),
  gia_vnd bigint CHECK (gia_vnd IS NULL OR gia_vnd >= 0),
  nguon jsonb NOT NULL DEFAULT '{}'::jsonb,
  chat_luong text NOT NULL,
  PRIMARY KEY (ma_ban_dk, ma_nut, ma_goi)
);

-- D8: versioned investment plans and independent small-instance comparison.
CREATE TABLE IF NOT EXISTS phuong_an (
  ma_ban_pa text PRIMARY KEY,
  ma_ban_dk text NOT NULL REFERENCES dieu_kien_dt(ma_ban_dk),
  ma_ban_li text REFERENCES bo_loi_ich(ma_ban_li),
  ma_yc text NOT NULL REFERENCES yeu_cau(ma_yc),
  ma_pa text NOT NULL,
  phien_ban integer NOT NULL CHECK (phien_ban > 0),
  phuong_phap text NOT NULL,
  quy_tac_hoa text NOT NULL,
  trang_thai text NOT NULL,
  can_cu_toi_uu text,
  tong_gia_vnd bigint CHECK (tong_gia_vnd IS NULL OR tong_gia_vnd >= 0),
  du_vnd bigint,
  tong_loi_ich_s numeric(20,3),
  nhan_uoc_tinh text,
  gia_dinh text,
  n_yeu_cau integer CHECK (n_yeu_cau IS NULL OR n_yeu_cau >= 0),
  n_du integer CHECK (n_du IS NULL OR n_du >= 0),
  luc_lap timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ma_pa, phien_ban)
);
CREATE TABLE IF NOT EXISTS nut_duoc_chon (
  ma_ban_pa text NOT NULL REFERENCES phuong_an(ma_ban_pa),
  ma_nut text NOT NULL REFERENCES nut_giao(ma_nut),
  PRIMARY KEY (ma_ban_pa, ma_nut)
);
CREATE TABLE IF NOT EXISTS doi_chieu_nho (
  ma_ban_pa text PRIMARY KEY REFERENCES phuong_an(ma_ban_pa),
  so_ung_vien integer NOT NULL CHECK (so_ung_vien >= 0),
  so_tap_da_xet integer NOT NULL CHECK (so_tap_da_xet >= 0),
  so_tap_hop_le integer NOT NULL CHECK (so_tap_hop_le >= 0),
  ket_qua text NOT NULL,
  can_cu text NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_plan_request ON phuong_an(ma_yc, luc_lap DESC);

-- D9: reports, immutable result references, export receipts, audit events, notices.
CREATE TABLE IF NOT EXISTS bao_cao (
  ma_b_cao text PRIMARY KEY,
  ma_yc text NOT NULL REFERENCES yeu_cau(ma_yc),
  loai_bao_cao text NOT NULL,
  moc_chot timestamptz NOT NULL,
  do_phu jsonb NOT NULL DEFAULT '{}'::jsonb,
  nhan_nguon jsonb NOT NULL DEFAULT '{}'::jsonb,
  nhan_hieu_luc text NOT NULL,
  can_cu_phien_ban jsonb NOT NULL DEFAULT '[]'::jsonb,
  ban_chup_bang jsonb NOT NULL DEFAULT '{}'::jsonb,
  trang_thai text NOT NULL
);
CREATE TABLE IF NOT EXISTS muc_tu_van (
  ma_b_cao text NOT NULL REFERENCES bao_cao(ma_b_cao),
  ma_tu_van text NOT NULL REFERENCES tu_van(ma_tu_van),
  PRIMARY KEY (ma_b_cao, ma_tu_van)
);
CREATE TABLE IF NOT EXISTS muc_dau_tu (
  ma_b_cao text NOT NULL REFERENCES bao_cao(ma_b_cao),
  ma_ban_pa text NOT NULL REFERENCES phuong_an(ma_ban_pa),
  PRIMARY KEY (ma_b_cao, ma_ban_pa)
);
CREATE TABLE IF NOT EXISTS lan_xuat (
  ma_xuat text PRIMARY KEY,
  ma_b_cao text NOT NULL REFERENCES bao_cao(ma_b_cao),
  luc_xuat timestamptz NOT NULL DEFAULT now(),
  ten_tep text NOT NULL,
  ma_hoa text,
  tham_chieu_tep text,
  trang_thai text NOT NULL,
  ly_do text,
  hieu_luc_luc_xuat text NOT NULL,
  can_cu_luc_xuat jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE TABLE IF NOT EXISTS su_kien (
  ma_sk text PRIMARY KEY,
  ma_yc text REFERENCES yeu_cau(ma_yc),
  cong_doan text NOT NULL,
  bat_dau timestamptz NOT NULL,
  ket_thuc timestamptz,
  co_so_gio text NOT NULL DEFAULT 'UTC',
  trang_thai text NOT NULL,
  tham_chieu_vao jsonb NOT NULL DEFAULT '{}'::jsonb,
  tham_chieu_ra jsonb NOT NULL DEFAULT '{}'::jsonb,
  moi_truong jsonb NOT NULL DEFAULT '{}'::jsonb,
  co_tai integer CHECK (co_tai IS NULL OR co_tai >= 0),
  don_vi_tai text,
  CHECK (ket_thuc IS NULL OR ket_thuc >= bat_dau)
);
CREATE TABLE IF NOT EXISTS thong_bao (
  ma_van_de text PRIMARY KEY,
  ma_yc text REFERENCES yeu_cau(ma_yc),
  doi_tuong text NOT NULL CHECK (doi_tuong IN ('E1','E2','Admin')),
  truong text,
  ma_loi text NOT NULL,
  noi_dung text NOT NULL,
  cach_xu_ly text NOT NULL,
  luc_ghi timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_audit_request_time ON su_kien(ma_yc, bat_dau DESC);
CREATE INDEX IF NOT EXISTS ix_audit_stage_time ON su_kien(cong_doan, bat_dau DESC);
CREATE INDEX IF NOT EXISTS ix_report_request_time ON bao_cao(ma_yc, moc_chot DESC);
CREATE INDEX IF NOT EXISTS ix_export_report_time ON lan_xuat(ma_b_cao, luc_xuat DESC);

-- Separate technical account/session tables. R6's 36 business tables remain unchanged.
CREATE TABLE IF NOT EXISTS eupor_auth_users (
  user_id uuid PRIMARY KEY,
  username text NOT NULL,
  role text NOT NULL CHECK (role IN ('E1','E2','Admin')),
  password_salt bytea NOT NULL,
  password_hash bytea NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_auth_users_username_ci ON eupor_auth_users(lower(username));
CREATE TABLE IF NOT EXISTS eupor_auth_sessions (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES eupor_auth_users(user_id) ON DELETE CASCADE,
  csrf_hash bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS ix_auth_sessions_user_expiry ON eupor_auth_sessions(user_id, expires_at);

CREATE TABLE IF NOT EXISTS eupor_request_payloads (
  ma_yc text PRIMARY KEY REFERENCES yeu_cau(ma_yc) ON DELETE CASCADE,
  payload jsonb NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS eupor_benefit_group_metrics (
  ma_ban_li text NOT NULL REFERENCES bo_loi_ich(ma_ban_li) ON DELETE CASCADE,
  ma_nut text NOT NULL REFERENCES nut_giao(ma_nut),
  nhom_xe text NOT NULL CHECK (nhom_xe IN ('all_vehicles','freight')),
  loi_ich_s numeric(20,3),
  trang_thai text NOT NULL CHECK (trang_thai IN ('available','not_reported')),
  PRIMARY KEY (ma_ban_li, ma_nut, nhom_xe),
  CHECK ((trang_thai = 'available' AND loi_ich_s IS NOT NULL)
      OR (trang_thai = 'not_reported' AND loi_ich_s IS NULL))
);
ALTER TABLE yeu_cau
  ADD CONSTRAINT fk_yeu_cau_created_by FOREIGN KEY(created_by) REFERENCES eupor_auth_users(user_id) ON DELETE SET NULL;

-- Exposed Supabase REST roles cannot read or mutate EUPOR business/auth tables directly.
-- Limit RLS changes to EUPOR tables so existing public-schema objects stay untouched.
DO $$
DECLARE eupor_table_names text[];
        table_name text;
BEGIN
  SELECT array_agg(DISTINCT eupor_tables.table_name) INTO eupor_table_names
  FROM (
      SELECT unnest(table_names) AS table_name FROM eupor_data_store_catalog
      UNION ALL SELECT 'eupor_data_store_catalog'
      UNION ALL SELECT 'eupor_auth_users'
      UNION ALL SELECT 'eupor_auth_sessions'
  ) eupor_tables;
  FOREACH table_name IN ARRAY eupor_table_names LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
  END LOOP;
END
$$;

