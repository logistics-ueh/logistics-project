# Đối chiếu 50 FR và 20 NFR theo W5

Ngày kiểm tra: 15/12/2026, bổ sung 16/12/2026, 20/12/2026 và 22/12/2026, trên nhánh backend. Bộ yêu cầu: FR-W5-01..50 và NFR-W5-01..20. Đây là kết quả tự kiểm tra trong lúc phát triển, chưa phải nghiệm thu của nhóm hoặc giảng viên.

| | Đạt | Một phần | Chưa có | Tổng |
|---|---|---|---|---|
| FR | 50 | 0 | 0 | 50 |
| NFR | 20 | 0 | 0 | 20 |

- **Đạt**: hành vi chính của yêu cầu đã có và đã thử bằng test tự động, ca lỗi hoặc thao tác trên web.
- **Một phần**: chạy được nhưng còn thiếu phần ghi ở cột bên phải.
- **Chưa có**: chưa có chức năng.

SUMO chỉ dùng để chuẩn bị dữ liệu ngoại tuyến, không nằm trong phần mềm. Ca 4 nút dùng kết quả SUMO trên mạng đường, lượng xe và giá giả định. Các ca mẫu khác là số giả định.

Kiểm thử tự động: 44/44 bài đạt ngày 22/12/2026.

## Yêu cầu chức năng

| Mã | Chức năng | Trạng thái | Ghi chú |
|---|---|---|---|
| FR-W5-01 | Tiếp nhận hồ sơ cấu trúc giao lộ | Đạt | Đọc nút, làn, hướng, cờ có đèn, nguồn và phiên bản. Hồ sơ cũ không ghi cờ thì hiện "Suy ra từ chương trình pha". Cờ là không thì không tư vấn. |
| FR-W5-02 | Tiếp nhận chương trình pha và quy tắc tư vấn | Đạt | Đọc pha, giới hạn xanh, chuyển tiếp và chương trình dự phòng nếu có. |
| FR-W5-03 | Kiểm tra tính nhất quán của hồ sơ giao lộ | Đạt | Báo lỗi khi pha trỏ tới hướng lạ, min lớn hơn max, hoặc chuyển tiếp sai. |
| FR-W5-04 | Công bố phiên bản cấu hình hợp lệ | Đạt | Lưu D1 theo phiên bản. Gửi lại cùng phiên bản với nội dung khác thì bị từ chối. |
| FR-W5-05 | Xác định giao lộ đủ điều kiện làm ứng viên | Đạt | Lọc nút có đèn trong khu vực, ghi lý do cho từng nút. Khu vực không có nút có đèn thì trả tập rỗng hợp lệ. Thiếu khu vực, sai phiên bản hoặc thiếu cờ đèn thì bị chặn. |
| FR-W5-06 | Công bố tập ứng viên theo phiên bản | Đạt | Lưu D2 có mã, phiên bản, danh sách, phạm vi, hồ sơ mạng và lý do từng nút. Nội dung khác dưới cùng phiên bản bị từ chối, bản cũ giữ nguyên. |
| FR-W5-07 | Tiếp nhận số đếm hoặc hàng chờ | Đạt | Đọc hàng chờ hoặc số đếm kèm loại số đo, đơn vị, hướng, mốc, nguồn. Số đếm phải có khoảng đếm. Thử bằng ca `e1-so-dem`. |
| FR-W5-08 | Tiếp nhận trạng thái pha được báo cáo | Đạt | Đọc pha, thời gian đã chạy, mốc xác nhận và nguồn. |
| FR-W5-09 | Đối chiếu bản tin với cấu hình giao lộ | Đạt | Đối chiếu mã nút, hướng, pha, phiên bản, đơn vị và giờ có độ lệch UTC. |
| FR-W5-10 | Phân loại giá trị quan sát theo hướng | Đạt | Phân biệt số 0 đã đo, thiếu và sai theo từng hướng. |
| FR-W5-11 | Lưu bộ quan sát có thể truy vết | Đạt | Lưu D3 mọi bộ quan sát có mã, kể cả bộ thiếu, sai, khác hồ sơ hoặc thiếu nguồn. Bộ khác hồ sơ không bị gắn nhầm vào hồ sơ đang xét. |
| FR-W5-12 | Ghép hướng quan sát vào nhóm pha | Đạt | Ghép theo hướng phục vụ của pha trong đúng phiên bản hồ sơ. |
| FR-W5-13 | Tổng hợp hàng chờ theo nhóm pha | Đạt | Cộng mỗi hướng một lần. Khi thiếu hướng hoặc chỉ có số đếm, trả phần tổng đã đo và tên hướng thiếu. |
| FR-W5-14 | Đánh giá chất lượng và độ mới của bản ghi | Đạt | Tính tuổi bản tin, báo quá hạn hoặc hai bản tin lệch mốc. |
| FR-W5-15 | Chuẩn bị bộ đầu vào tư vấn có nhãn | Đạt | Kết quả mang theo nguồn, chất lượng hoặc lý do thiếu. |
| FR-W5-16 | Xác định điều kiện tư vấn theo pha hiện tại | Đạt | Kiểm tra pha hiện tại, thời gian đã chạy và chuyển tiếp cho phép. |
| FR-W5-17 | Đề xuất giữ pha hoặc chuyển pha | Đạt | So hàng chờ theo pha, hòa điểm thì giữ pha hiện tại. Không xác định được hành động thì dừng ở 4.2, báo E1 phần cần bổ sung và không xét dự phòng. |
| FR-W5-18 | Xác định thời lượng xanh đề xuất | Đạt | Trả tổng xanh, phần còn lại và vàng chuyển tiếp. Hồ sơ khai một trong hai cách: tổng xanh cố định, hoặc theo hàng chờ của làn đông nhất; cả hai đều giữ trong min/max. Thử bằng ca `e1-hop-le` và `e1-theo-hang-cho`. Thiếu căn cứ thời lượng thì bị chặn, không xét dự phòng. |
| FR-W5-19 | Kiểm tra tính hợp lệ của phương án đèn | Đạt | Kiểm tra lại pha đích, min/max và chuyển tiếp trước khi hiển thị. |
| FR-W5-20 | Đề xuất phương án dự phòng theo cấu hình | Đạt | Khi hàng chờ không dùng được hoặc phương án thường bị bác ở 4.3, xét chương trình dự phòng trong hồ sơ đúng một lần rồi kiểm tra như phương án thường. Pha hiện tại không đáng tin thì không xét. |
| FR-W5-21 | Trả trạng thái không đủ điều kiện khuyến nghị | Đạt | Trả trạng thái bị chặn, lý do và dữ liệu cần bổ sung. |
| FR-W5-22 | Ghi nhật ký tư vấn theo yêu cầu | Đạt | Khuyến nghị và ca bị chặn đều ghi vào D4, kèm lý do, căn cứ và phần cần bổ sung. |
| FR-W5-23 | Trả khuyến nghị vận hành có căn cứ | Đạt | Hiển thị hành động, thời lượng, lý do, nguồn và nhãn khuyến nghị. |
| FR-W5-24 | Nạp hồ sơ đối chứng từ thử nghiệm offline | Đạt | Mỗi cặp định danh được vào D5 với trạng thái chờ kiểm tra, sau đó có bản kết luận riêng. Hồ sơ không đủ định danh chỉ còn trong bản chụp yêu cầu. |
| FR-W5-25 | Kiểm tra tính tương thích của hai lần chạy | Đạt | So mạng, cấu hình, nhu cầu, seed, thời gian, tập xe, chỉ số, nút và gói. |
| FR-W5-26 | Kiểm tra đầy đủ tập xe và trạng thái lần chạy | Đạt | Chặn khi còn xe đang chạy, chưa vào, teleport, bị loại hoặc có cờ lỗi. |
| FR-W5-27 | Công bố kết luận thẩm định đối chứng | Đạt | Lưu kết luận đạt hoặc không đạt của từng cặp vào D5 kèm lý do, đồng thời báo cho E2. |
| FR-W5-28 | Tính lợi ích riêng từng giao lộ | Đạt | Tính mốc trừ biến thể theo giây-xe, giữ dấu âm. Hồ sơ gộp nhiều seed thì lấy trung bình một seed và hiện khoảng tin cậy nếu có. |
| FR-W5-29 | Trình bày chỉ số riêng của nhóm xe hàng | Đạt | Tách nhóm xe hàng kèm số xe và giây-xe, đặt cạnh chỉ số toàn mạng. Hồ sơ có nhóm này nhưng thiếu chỉ số thì báo thiếu. Ca `e2-nhieu-nut` dùng kết quả mô phỏng SUMO trên mạng đường, lượng xe và giá giả định. |
| FR-W5-30 | Ghi mức sẵn sàng của mọi ứng viên | Đạt | Lưu D6 một dòng cho mỗi nút trong tập: lợi ích hoặc lý do thiếu, kèm độ phủ. Thử bằng ca `e2-thieu-doi-chung`. |
| FR-W5-31 | Kiểm tra giá trọn gói nâng cấp | Đạt | Nhận giá nguyên từ 0 VND kèm nguồn, đúng nút và gói. Giá khai bằng đơn vị tiền khác bị chặn. |
| FR-W5-32 | Kiểm tra ngân sách được khai báo | Đạt | Chặn ngân sách trống, âm, không nguyên hoặc khai bằng đơn vị tiền khác VND. |
| FR-W5-33 | Kiểm tra phạm vi và ràng buộc lựa chọn | Đạt | Chặn nút vừa bắt buộc vừa cấm và nút ngoài tập. |
| FR-W5-34 | Lưu phiên bản điều kiện đầu tư | Đạt | Lưu D7 cả khi giá, ngân sách hoặc ràng buộc còn lỗi, miễn là bối cảnh định danh được. Chi tiết lỗi nằm ở thông báo cùng mã yêu cầu. |
| FR-W5-35 | Kiểm tra đủ dữ liệu trên tập được yêu cầu | Đạt | Nêu rõ nút còn thiếu lợi ích hoặc giá, không bỏ ngầm. |
| FR-W5-36 | Đối chiếu bối cảnh và gói của bộ đầu tư | Đạt | Chặn khi giá khác gói hoặc lần chạy khác bối cảnh. |
| FR-W5-37 | Lập bài toán lựa chọn trong ngân sách | Đạt | Biến chọn nhị phân, tổng lợi ích, ràng buộc ngân sách, bắt buộc và cấm. Làm thêm ngoài yêu cầu: hồ sơ có lần chạy cả nhóm thì dùng lợi ích của nhóm thay cho phép cộng riêng. |
| FR-W5-38 | Tìm danh mục và ghi trạng thái giải | Đạt | Giải chính xác tối đa 16 nút, trả phương án, danh mục rỗng hoặc vô nghiệm. Thiếu lần chạy của một nhóm vừa ngân sách thì chặn và nêu tên nhóm. |
| FR-W5-39 | Kiểm tra nghiệm và tính lại chi phí | Đạt | Tính lại chi phí, phần còn lại, lợi ích và ràng buộc. |
| FR-W5-40 | Đối chiếu độc lập kết quả trên bộ thử nhỏ | Đạt | Với tối đa 3 nút, duyệt riêng mọi tập con rồi so kết quả. Trên 3 nút ghi không áp dụng. Kết luận hiện trên màn hình, trong báo cáo đã lưu và CSV. |
| FR-W5-41 | Đóng gói kết quả đầu tư cùng giới hạn kết luận | Đạt | Kèm độ phủ, nguồn và giả định cộng lợi ích riêng. Có lần chạy cả nhóm thì hiện so sánh với cách cộng riêng. |
| FR-W5-42 | Lưu và bàn giao phiên bản kết quả đầu tư | Đạt | Lưu D8 cả phương án chọn được lẫn kết quả bị chặn hoặc vô nghiệm, khi điều kiện đầu tư định danh được. Mở lại qua mã báo cáo hoặc mã phương án. |
| FR-W5-43 | Tra cứu và xem kết quả tư vấn vận hành | Đạt | Tìm theo mã quan sát, tư vấn, yêu cầu hoặc báo cáo. Hiển thị số đo, chất lượng, mốc, đề xuất và lý do dạng bảng. |
| FR-W5-44 | Tra cứu và xem phương án đầu tư | Đạt | Tìm theo mã phương án kèm phiên bản, bối cảnh hoặc tập. Hiển thị nút, giá từng gói, tổng chi, ngân sách và trạng thái dạng bảng. |
| FR-W5-45 | Xác định tính hiện hành của phương án đầu tư | Đạt | Khi mở hoặc xuất, so với dữ liệu mới nhất về cấu hình, tập ứng viên, lần chạy, lợi ích, giá, ngân sách và ràng buộc. Gắn nhãn hiện hành, cần tính lại hoặc chưa xác minh được. |
| FR-W5-46 | Tổng hợp nguồn và giới hạn của kết quả | Đạt | Có bảng nguồn, điều kiện chạy, giả định và độ phủ. |
| FR-W5-47 | Trả thông báo kiểm tra theo vai trò | Đạt | Lỗi, cảnh báo và tình trạng dùng được hiện theo vai trò, kèm trường, cách xử lý và mã yêu cầu. |
| FR-W5-48 | Lưu dấu vết phiên xử lý và sự kiện xuất | Đạt | Ghi yêu cầu, báo cáo, sự kiện và lần xuất vào D9. |
| FR-W5-49 | Chuẩn bị bảng báo cáo có bối cảnh | Đạt | Có bảng kết quả, bảng quan sát và bảng đối chứng, đều có nguồn, đơn vị, phiên bản và nhãn hiệu lực lúc xuất. |
| FR-W5-50 | Xuất tệp CSV và trả trạng thái xuất | Đạt | CSV UTF-8 đúng vai trò, có mã xuất, mã băm và dấu vết. Tạo được tệp nhưng ghi D9 lỗi thì vẫn giao tệp kèm mã xuất và báo lỗi nhật ký. |

## Yêu cầu phi chức năng

NFR-W5-01 đến 05: nhóm chốt ngưỡng ngày 15/12/2026, mỗi lần chạy phải xử lý xong ở máy chủ **dưới 1 giây (1000 ms)**. Con số dưới đây là trung vị của 30 lần chạy.

| Mã | Yêu cầu | Trạng thái | Ghi chú |
|---|---|---|---|
| NFR-W5-01 | Đo thời gian kiểm tra đầu vào | Đạt | Hồ sơ E1: 8,2 ms. Đối chứng E2: 10,2 ms (1 nút), 21,5 ms (4 nút), 64,9 ms (16 nút). Điều kiện đầu tư có ngân sách sai, 16 nút: 92,9 ms. Chậm nhất 114,0 ms. Kiểm tra quan sát nằm trong thời gian tư vấn ở NFR-W5-02. |
| NFR-W5-02 | Đo thời gian tư vấn | Đạt | 10,7 ms (ca thường), 9,8 ms (thiếu dữ liệu, bị chặn), 10,2 ms (dự phòng), quy mô 2 hướng và 2 pha. Chậm nhất 36,5 ms. |
| NFR-W5-03 | Đo thời gian đánh giá lợi ích | Đạt | 19,5 ms (1 nút), 41,9 ms (4 nút), 128,6 ms (16 nút), đều có nhóm xe hàng. Chậm nhất 180,8 ms. |
| NFR-W5-04 | Đo quá trình chọn theo quy mô | Đạt | 26,1 ms (1 nút), 46,9 ms (3 nút, có đối chiếu độc lập), 71,1 ms (4 nút), 188,7 ms (16 nút). Ca nặng nhất là 16 nút, đủ tiền cho mọi nút: 223,8 ms, chậm nhất 253,2 ms. Có đo riêng bước kiểm tra, tính lợi ích, tìm, kiểm tra lại và đối chiếu; bước tìm với 16 nút mất 6,8 ms. |
| NFR-W5-05 | Đo thời gian mở và xuất | Đạt | Mở báo cáo: 1,9 ms (E1), 35,3 ms (E2, 16 nút). Xuất CSV: 4,4 ms (E1), 35,5 ms (E2, 16 nút), 34,3 ms khi không ghi được tệp. Chậm nhất 47,7 ms. |
| NFR-W5-06 | Định danh hồ sơ và phiên bản | Đạt | D1 và D2 từ chối nội dung khác dưới cùng phiên bản. Quan sát, bản tin pha, lần chạy và ngân sách thì giữ bản đầu, lưu bản mới riêng theo yêu cầu và báo rõ trên màn hình. |
| NFR-W5-07 | Kiểm tra đầy đủ tham chiếu | Đạt | Đã thử hướng lạ, pha của nút khác, nút ngoài tập và giá của gói khác. |
| NFR-W5-08 | Giữ nghĩa của dữ liệu bằng không và thiếu | Đạt | Đã thử số đo 0, số đo thiếu, giá 0, giá thiếu và lợi ích âm. |
| NFR-W5-09 | Giữ nguồn và phiên bản có thể truy được | Đạt | Đã lần ngược từ D3 đến D8 về yêu cầu gốc cho cả ca hợp lệ và ca bị chặn. Phần thiếu nguồn được nêu trong thông báo. |
| NFR-W5-10 | Đồng nhất cơ sở thời gian khi đánh giá độ mới | Đạt | Hỗ trợ giờ UTC và đồng hồ mô phỏng có mã. Hai bản tin khác đồng hồ thì không trừ mốc, báo lỗi thời gian. |
| NFR-W5-11 | Kiểm tra cả khuyến nghị thường và dự phòng | Đạt | Phương án thường và dự phòng dùng chung một bước kiểm tra min/max và chuyển tiếp. Ca dừng ở FR 17, 18 ghi 0 lượt xét dự phòng và có thử gửi lại sau khi bổ sung. |
| NFR-W5-12 | Giới hạn đường dự phòng | Đạt | Dự phòng được xét tối đa một lần, bị loại thì chặn. Quy tắc 4.2 hiện chỉ đưa ra phương án trong giới hạn, nên ca phương án thường bị bác ở 4.3 phải thử bằng một quy tắc giả trong test. |
| NFR-W5-13 | Xác minh khả năng so sánh và mức đầy đủ | Đạt | Đã thử khác seed, khác mạng, chỉ có xe đã tới và lượt chạy lỗi. |
| NFR-W5-14 | Đối chiếu phép tính thời gian và tiền | Đạt | Khớp bộ tính tay: 120 trừ 90 bằng 30 giây-xe, 100 trừ 80 bằng 20 triệu. |
| NFR-W5-15 | Giữ căn cứ cho trạng thái nghiệm | Đạt | Đã thử danh mục rỗng, đồng điểm, vô nghiệm và đối chiếu độc lập. |
| NFR-W5-16 | Thông báo chỉ rõ vấn đề và cách xử lý | Đạt | Lỗi nêu trường, lý do, cách sửa và mã yêu cầu trên màn hình. Mã lỗi nội bộ của database không còn lộ ra ngoài. |
| NFR-W5-17 | Giữ đúng nội dung theo vai trò | Đạt | Server chặn sai vai trò, Admin chỉ xem, mỗi người chỉ mở được báo cáo của mình. |
| NFR-W5-18 | Bảo toàn dữ liệu khi lỗi lưu hoặc xuất | Đạt | Đã gây lỗi ghi ở D3, D6, D8, D9 và lỗi tạo CSV. Không còn dòng ghi dở, báo cáo cũ giữ nguyên, gửi lại thành công. |
| NFR-W5-19 | Đối chiếu thay đổi trên cả đường xem và xuất | Đạt | Đã đổi từng thành phần trong test, nhãn đúng ở cả lúc mở và lúc xuất. Báo cáo gốc không bị sửa. |
| NFR-W5-20 | Đọc lại tệp báo cáo UTF-8 | Đạt | CSV có BOM UTF-8, đọc đúng tiếng Việt, có nguồn, đơn vị và nhãn hiệu lực. |

Cách đo thời gian: chạy `npm run bench:http`, 21 thao tác, mỗi thao tác 30 lần qua HTTP, gồm kiểm tra và ghi PGlite trong bộ nhớ, trên cùng một máy (Intel Core i5-11400H, RAM 16 GB, Node.js 24.21.0). Lệnh in kích thước dữ liệu, mức 95%, lần chậm nhất và kết luận đạt hay không; chỉ cần một lần chạy từ 1000 ms trở lên là báo không đạt. Số trong bảng là đợt đo mới nhất ngày 20/12/2026, lần chậm nhất 253,2 ms. Ba đợt trước cũng đạt: 254,0 ms (15/12), 227,4 ms (16/12) và 238,4 ms (20/12, trước lần sửa cuối).

Giới hạn: số liệu không gồm vẽ giao diện, đường mạng và thời gian web miễn phí trên Render thức dậy sau khi ngủ. Trên bản Render, ngày 16/12/2026 có đo từng thao tác một lần khi diễn thử: 0,16–0,54 giây, tính cả đường mạng; chưa đo lặp và chưa thử nhiều người dùng cùng lúc.
