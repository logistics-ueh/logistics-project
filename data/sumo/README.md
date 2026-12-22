# Dữ liệu mô phỏng SUMO

`cac_lan_chay.csv`: 360 lần chạy mô phỏng bằng SUMO 1.29.0 (20 seed, từ 43 đến 62; mỗi seed 18 phương án).

**Đây là số mô phỏng, không phải số đo ngoài đường.** Mạng đường 6 nút và lượng xe là giả định. SUMO chạy riêng bên ngoài, không nằm trong web EUPOR.

| Cột | Ý nghĩa |
|---|---|
| `seed` | Số khởi tạo ngẫu nhiên. Cùng seed thì mọi phương án có cùng danh sách xe |
| `nang_cap` | Các nút dùng đèn theo hàng chờ, ví dụ `AD` là nút A và D. Để trống là không nâng cấp nút nào |
| `kieu` | Cách chia đèn ở các nút còn lại: `25 giay` là cố định 25/25 giây; `chia theo luong xe` là cố định, chia theo lượng xe hai trục |
| `so_xe` | Số xe trong lần chạy |
| `da_toi` | Số xe đã tới nơi |
| `con_lai` | Số xe chưa tới nơi khi kết thúc |
| `mat_s` | Tổng thời gian mất của mọi xe (giây-xe) |
| `cho_vao_s` | Tổng thời gian xe chờ để được vào mạng đường (giây) |
| `xe_hang` | Số xe hàng |
| `mat_hang_s` | Tổng thời gian mất của riêng xe hàng (giây-xe) |
| `ket_thuc_s` | Giây mô phỏng khi lần chạy kết thúc |

Tệp dùng mã UTF-8, mở được bằng Excel.
