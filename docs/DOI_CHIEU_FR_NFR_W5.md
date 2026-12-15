# Đối chiếu 50 FR và 20 NFR theo W5

Ngày kiểm tra: 15/12/2026, trên nhánh backend. Bộ yêu cầu: FR-W5-01..50 và NFR-W5-01..20. Đây là kết quả tự kiểm tra trong lúc phát triển, chưa phải nghiệm thu của nhóm hoặc giảng viên.

| | Đạt | Một phần | Chưa có | Tổng |
|---|---|---|---|---|
| FR | 36 | 14 | 0 | 50 |
| NFR | 10 | 10 | 0 | 20 |

- **Đạt**: hành vi chính của yêu cầu đã có và đã thử bằng test tự động, ca lỗi hoặc thao tác trên web.
- **Một phần**: chạy được nhưng còn thiếu phần ghi ở cột bên phải.
- **Chưa có**: chưa có chức năng.

SUMO chỉ dùng để chuẩn bị dữ liệu ngoại tuyến, không nằm trong phần mềm. Dữ liệu mẫu là giả định.

## Yêu cầu chức năng

| Mã | Chức năng | Trạng thái | Ghi chú |
|---|---|---|---|
| FR-W5-01 | Tiếp nhận hồ sơ cấu trúc giao lộ | Một phần | Đọc nút, làn, hướng, nguồn và phiên bản. Cờ "có đèn" đọc từ hồ sơ mạng khi lọc ứng viên, nhưng hồ sơ tư vấn của một nút chưa có cờ này. |
| FR-W5-02 | Tiếp nhận chương trình pha và quy tắc tư vấn | Đạt | Đọc pha, giới hạn xanh, chuyển tiếp và chương trình dự phòng nếu có. |
| FR-W5-03 | Kiểm tra tính nhất quán của hồ sơ giao lộ | Đạt | Báo lỗi khi pha trỏ tới hướng lạ, min lớn hơn max, hoặc chuyển tiếp sai. |
| FR-W5-04 | Công bố phiên bản cấu hình hợp lệ | Đạt | Lưu D1 theo phiên bản. Gửi lại cùng phiên bản với nội dung khác thì bị từ chối. |
| FR-W5-05 | Xác định giao lộ đủ điều kiện làm ứng viên | Đạt | Lọc nút có đèn trong khu vực, ghi lý do cho từng nút. Khu vực không có nút có đèn thì trả tập rỗng hợp lệ. Thiếu khu vực, sai phiên bản hoặc thiếu cờ đèn thì bị chặn. |
| FR-W5-06 | Công bố tập ứng viên theo phiên bản | Đạt | Lưu D2 có mã, phiên bản, danh sách, phạm vi, hồ sơ mạng và lý do từng nút. Nội dung khác dưới cùng phiên bản bị từ chối, bản cũ giữ nguyên. |
| FR-W5-07 | Tiếp nhận số đếm hoặc hàng chờ | Một phần | Đọc hàng chờ kèm đơn vị, hướng, mốc, nguồn. Chưa nhận số đếm. |
| FR-W5-08 | Tiếp nhận trạng thái pha được báo cáo | Đạt | Đọc pha, thời gian đã chạy, mốc xác nhận và nguồn. |
| FR-W5-09 | Đối chiếu bản tin với cấu hình giao lộ | Đạt | Đối chiếu mã nút, hướng, pha, phiên bản, đơn vị và giờ có độ lệch UTC. |
| FR-W5-10 | Phân loại giá trị quan sát theo hướng | Đạt | Phân biệt số 0 đã đo, thiếu và sai theo từng hướng. |
| FR-W5-11 | Lưu bộ quan sát có thể truy vết | Một phần | Lưu D3 cả bộ hợp lệ lẫn bộ thiếu hoặc sai số đo. Bộ không khớp hồ sơ hoặc thiếu nguồn chỉ còn trong bản chụp yêu cầu. |
| FR-W5-12 | Ghép hướng quan sát vào nhóm pha | Đạt | Ghép theo hướng phục vụ của pha trong đúng phiên bản hồ sơ. |
| FR-W5-13 | Tổng hợp hàng chờ theo nhóm pha | Một phần | Cộng mỗi hướng một lần. Khi thiếu hướng, hệ thống nêu hướng thiếu nhưng không trả phần tổng đã quan sát. |
| FR-W5-14 | Đánh giá chất lượng và độ mới của bản ghi | Đạt | Tính tuổi bản tin, báo quá hạn hoặc hai bản tin lệch mốc. |
| FR-W5-15 | Chuẩn bị bộ đầu vào tư vấn có nhãn | Đạt | Kết quả mang theo nguồn, chất lượng hoặc lý do thiếu. |
| FR-W5-16 | Xác định điều kiện tư vấn theo pha hiện tại | Đạt | Kiểm tra pha hiện tại, thời gian đã chạy và chuyển tiếp cho phép. |
| FR-W5-17 | Đề xuất giữ pha hoặc chuyển pha | Đạt | So hàng chờ theo pha, hòa điểm thì giữ pha hiện tại. Không xác định được hành động thì dừng ở 4.2, báo E1 phần cần bổ sung và không xét dự phòng. |
| FR-W5-18 | Xác định thời lượng xanh đề xuất | Đạt | Trả tổng xanh, phần còn lại và vàng chuyển tiếp. Thiếu căn cứ thời lượng thì bị chặn, không xét dự phòng. |
| FR-W5-19 | Kiểm tra tính hợp lệ của phương án đèn | Đạt | Kiểm tra lại pha đích, min/max và chuyển tiếp trước khi hiển thị. |
| FR-W5-20 | Đề xuất phương án dự phòng theo cấu hình | Đạt | Khi hàng chờ không dùng được hoặc phương án thường bị bác ở 4.3, xét chương trình dự phòng trong hồ sơ đúng một lần rồi kiểm tra như phương án thường. Pha hiện tại không đáng tin thì không xét. |
| FR-W5-21 | Trả trạng thái không đủ điều kiện khuyến nghị | Đạt | Trả trạng thái bị chặn, lý do và dữ liệu cần bổ sung. |
| FR-W5-22 | Ghi nhật ký tư vấn theo yêu cầu | Một phần | Khuyến nghị được ghi vào D4. Ca bị chặn mới ghi ở báo cáo và thông báo. |
| FR-W5-23 | Trả khuyến nghị vận hành có căn cứ | Đạt | Hiển thị hành động, thời lượng, lý do, nguồn và nhãn khuyến nghị. |
| FR-W5-24 | Nạp hồ sơ đối chứng từ thử nghiệm offline | Một phần | Đọc JSON đối chứng. Chỉ cặp đạt kiểm tra mới vào D5, chưa có trạng thái chờ kiểm tra. |
| FR-W5-25 | Kiểm tra tính tương thích của hai lần chạy | Đạt | So mạng, cấu hình, nhu cầu, seed, thời gian, tập xe, chỉ số, nút và gói. |
| FR-W5-26 | Kiểm tra đầy đủ tập xe và trạng thái lần chạy | Đạt | Chặn khi còn xe đang chạy, chưa vào, teleport, bị loại hoặc có cờ lỗi. |
| FR-W5-27 | Công bố kết luận thẩm định đối chứng | Một phần | Kết luận đạt được lưu vào D5. Cặp không đạt mới lưu ở thông báo. |
| FR-W5-28 | Tính lợi ích riêng từng giao lộ | Đạt | Tính mốc trừ biến thể theo giây-xe, giữ dấu âm. |
| FR-W5-29 | Trình bày chỉ số riêng của nhóm xe hàng | Một phần | Tính riêng nhóm xe hàng khi có dữ liệu. Chưa hiện số lượng xe hàng và bộ mẫu chưa có số liệu này. |
| FR-W5-30 | Ghi mức sẵn sàng của mọi ứng viên | Một phần | Lưu D6 khi đủ dữ liệu. Nếu một nút thiếu thì cả yêu cầu bị chặn, chưa ghi dòng thiếu cho nút đó. |
| FR-W5-31 | Kiểm tra giá trọn gói nâng cấp | Đạt | Nhận giá nguyên từ 0 VND kèm nguồn, đúng nút và gói. |
| FR-W5-32 | Kiểm tra ngân sách được khai báo | Đạt | Chặn ngân sách trống, âm hoặc không nguyên. |
| FR-W5-33 | Kiểm tra phạm vi và ràng buộc lựa chọn | Đạt | Chặn nút vừa bắt buộc vừa cấm và nút ngoài tập. |
| FR-W5-34 | Lưu phiên bản điều kiện đầu tư | Một phần | Lưu D7 khi lập được phương án. Bộ điều kiện lỗi mới nằm trong bản chụp yêu cầu. |
| FR-W5-35 | Kiểm tra đủ dữ liệu trên tập được yêu cầu | Đạt | Nêu rõ nút còn thiếu lợi ích hoặc giá, không bỏ ngầm. |
| FR-W5-36 | Đối chiếu bối cảnh và gói của bộ đầu tư | Đạt | Chặn khi giá khác gói hoặc lần chạy khác bối cảnh. |
| FR-W5-37 | Lập bài toán lựa chọn trong ngân sách | Đạt | Biến chọn nhị phân, tổng lợi ích, ràng buộc ngân sách, bắt buộc và cấm. |
| FR-W5-38 | Tìm danh mục và ghi trạng thái giải | Đạt | Giải chính xác tối đa 16 nút, trả phương án, danh mục rỗng hoặc vô nghiệm. |
| FR-W5-39 | Kiểm tra nghiệm và tính lại chi phí | Đạt | Tính lại chi phí, phần còn lại, lợi ích và ràng buộc. |
| FR-W5-40 | Đối chiếu độc lập kết quả trên bộ thử nhỏ | Đạt | Với tối đa 3 nút, duyệt riêng mọi tập con rồi so kết quả. Trên 3 nút ghi không áp dụng. |
| FR-W5-41 | Đóng gói kết quả đầu tư cùng giới hạn kết luận | Đạt | Kèm độ phủ, nguồn và giả định cộng lợi ích riêng. |
| FR-W5-42 | Lưu và bàn giao phiên bản kết quả đầu tư | Đạt | Lưu D8 và mở lại được qua mã báo cáo. |
| FR-W5-43 | Tra cứu và xem kết quả tư vấn vận hành | Một phần | Mở lại từ lịch sử. Nội dung đang hiện dạng JSON, chưa tìm theo mã quan sát hoặc mã tư vấn. |
| FR-W5-44 | Tra cứu và xem phương án đầu tư | Một phần | Mở lại từ lịch sử. Nội dung đang hiện dạng JSON, chưa tìm theo mã và phiên bản. |
| FR-W5-45 | Xác định tính hiện hành của phương án đầu tư | Đạt | Khi mở hoặc xuất, so với dữ liệu mới nhất về cấu hình, tập ứng viên, lần chạy, lợi ích, giá, ngân sách và ràng buộc. Gắn nhãn hiện hành, cần tính lại hoặc chưa xác minh được. |
| FR-W5-46 | Tổng hợp nguồn và giới hạn của kết quả | Đạt | Có bảng nguồn, điều kiện chạy, giả định và độ phủ. |
| FR-W5-47 | Trả thông báo kiểm tra theo vai trò | Một phần | Lỗi hiện theo vai trò, kèm trường và cách xử lý. Màn hình chưa hiện mã yêu cầu. |
| FR-W5-48 | Lưu dấu vết phiên xử lý và sự kiện xuất | Đạt | Ghi yêu cầu, báo cáo, sự kiện và lần xuất vào D9. |
| FR-W5-49 | Chuẩn bị bảng báo cáo có bối cảnh | Một phần | Bảng có nguồn, đơn vị, phiên bản và nhãn hiệu lực. Chưa có bảng riêng cho quan sát và đối chứng. |
| FR-W5-50 | Xuất tệp CSV và trả trạng thái xuất | Đạt | CSV UTF-8 đúng vai trò, có mã xuất, mã băm và dấu vết. |

## Yêu cầu phi chức năng

NFR-W5-01 đến 05 ghi "Một phần" vì đã đo được nhưng nhóm chưa chốt ngưỡng.

| Mã | Yêu cầu | Trạng thái | Ghi chú |
|---|---|---|---|
| NFR-W5-01 | Đo thời gian kiểm tra đầu vào | Một phần | Trung vị 12,7 ms (hồ sơ E1) và 12,1 ms (đối chứng E2). |
| NFR-W5-02 | Đo thời gian tư vấn | Một phần | Đo lại: trung vị 15,1 ms (ca thường), 10,8 ms (thiếu dữ liệu), 10,9 ms (dự phòng). Chưa có ngưỡng được chốt. |
| NFR-W5-03 | Đo thời gian đánh giá lợi ích | Một phần | Trung vị 12,5 ms với 1 nút. Chưa đo tập lớn hơn. |
| NFR-W5-04 | Đo quá trình chọn theo quy mô | Một phần | Trung vị 14,3 ms với 1 nút qua HTTP. Riêng bộ giải 16 nút mất khoảng 4 đến 7 ms. |
| NFR-W5-05 | Đo thời gian mở và xuất | Một phần | Đo lại: trung vị 6,5 ms khi mở báo cáo và 10,8 ms khi xuất CSV, đã gồm bước so tính hiện hành. Chưa có ngưỡng được chốt. |
| NFR-W5-06 | Định danh hồ sơ và phiên bản | Một phần | D1 và D2 từ chối nội dung khác dưới cùng phiên bản. Các kho còn lại tạo mã mới theo yêu cầu, chưa báo trùng. |
| NFR-W5-07 | Kiểm tra đầy đủ tham chiếu | Đạt | Đã thử hướng lạ, pha của nút khác, nút ngoài tập và giá của gói khác. |
| NFR-W5-08 | Giữ nghĩa của dữ liệu bằng không và thiếu | Đạt | Đã thử số đo 0, số đo thiếu, giá 0, giá thiếu và lợi ích âm. |
| NFR-W5-09 | Giữ nguồn và phiên bản có thể truy được | Một phần | Truy được nguồn của kết quả hợp lệ và ca E1 thiếu số đo. Ca E2 bị chặn chưa có bản ghi ở từng kho. |
| NFR-W5-10 | Đồng nhất cơ sở thời gian khi đánh giá độ mới | Một phần | Mọi mốc phải có độ lệch UTC. Chưa hỗ trợ đồng hồ mô phỏng. |
| NFR-W5-11 | Kiểm tra cả khuyến nghị thường và dự phòng | Đạt | Phương án thường và dự phòng dùng chung một bước kiểm tra min/max và chuyển tiếp. Ca dừng ở FR 17, 18 ghi 0 lượt xét dự phòng và có thử gửi lại sau khi bổ sung. |
| NFR-W5-12 | Giới hạn đường dự phòng | Đạt | Dự phòng được xét tối đa một lần, bị loại thì chặn. Quy tắc 4.2 hiện chỉ đưa ra phương án trong giới hạn, nên ca phương án thường bị bác ở 4.3 phải thử bằng một quy tắc giả trong test. |
| NFR-W5-13 | Xác minh khả năng so sánh và mức đầy đủ | Đạt | Đã thử khác seed, khác mạng, chỉ có xe đã tới và lượt chạy lỗi. |
| NFR-W5-14 | Đối chiếu phép tính thời gian và tiền | Đạt | Khớp bộ tính tay: 120 trừ 90 bằng 30 giây-xe, 100 trừ 80 bằng 20 triệu. |
| NFR-W5-15 | Giữ căn cứ cho trạng thái nghiệm | Đạt | Đã thử danh mục rỗng, đồng điểm, vô nghiệm và đối chiếu độc lập. |
| NFR-W5-16 | Thông báo chỉ rõ vấn đề và cách xử lý | Một phần | Lỗi nêu trường, lý do và cách sửa. Màn hình chưa hiện mã yêu cầu. |
| NFR-W5-17 | Giữ đúng nội dung theo vai trò | Đạt | Server chặn sai vai trò, Admin chỉ xem, mỗi người chỉ mở được báo cáo của mình. |
| NFR-W5-18 | Bảo toàn dữ liệu khi lỗi lưu hoặc xuất | Một phần | Lỗi ghi nhiều bảng được hoàn tác và sao lưu cục bộ đã thử. Chưa gây lỗi riêng ở D3, D6, D8, D9 và tạo CSV. |
| NFR-W5-19 | Đối chiếu thay đổi trên cả đường xem và xuất | Đạt | Đã đổi từng thành phần trong test, nhãn đúng ở cả lúc mở và lúc xuất. Báo cáo gốc không bị sửa. |
| NFR-W5-20 | Đọc lại tệp báo cáo UTF-8 | Đạt | CSV có BOM UTF-8, đọc đúng tiếng Việt, có nguồn, đơn vị và nhãn hiệu lực. |

Cách đo thời gian: mỗi thao tác chạy 20 lần (các dòng ghi "đo lại" là 30 lần) qua HTTP và ghi PGlite trên cùng một máy (Intel Core i5-11400H, RAM 16 GB, Node.js 24.21.0), với bộ mẫu 1 nút. Số liệu không gồm vẽ giao diện và sẽ khác khi chạy qua Supabase.
