# AuctionTheVali — Trùm đấu giá vali (multiplayer)

Game đấu giá nhiều người chơi trên nền **PHP + HTML + Bootstrap 5**, lấy cảm hứng từ sự kiện “Trùm đấu giá” trong *Zenless Zone Zero*: cùng soi một chiếc vali 10×12 ô, mua gợi ý, đấu giá gợi ý và chốt giá để giành chiếc vali trị giá bí ẩn.

- Không cần tài khoản, chỉ nhập tên.
- Tối đa **4 người chơi** / phòng (chơi thử 1 người vẫn được).
- Tạo phòng → nhận **mã 6 ký tự** + link mời `http://.../?room=MA PHONG`.
- **5 cấp độ sảnh**, vali càng giá trị thì phí vào sảnh, giá gợi ý, bước giá càng cao.
- **4 vòng × 3 giai đoạn**, mỗi giai đoạn **15 giây**, máy chủ làm trọng tài thời gian.

---

## 1. Chạy nhanh

Yêu cầu: **PHP 8.1+** (đã kiểm thử với PHP 8.4.29 CLI), không cần cơ sở dữ liệu hay Composer. Thư mục `storage/` cần quyền ghi.

### Cách A — dùng `router.php` (khuyến nghị)

```bat
serve.bat            :: cổng mặc định 8000
serve.bat 8080       :: đổi cổng
```

hoặc chạy trực tiếp:

```bash
php -S 127.0.0.1:8000 router.php
```

Mở trình duyệt tại `http://127.0.0.1:8000/`.

`router.php` chặn truy cập trực tiếp vào `storage/` (file JSON của phòng) và `lib/`; các file tĩnh trong `assets/` và `index.php`, `api.php` được phục vụ bình thường.

> Nếu dùng PHP portable không nằm trong `PATH` (ví dụ `...\php\php.exe`), hãy gọi đầy đủ đường dẫn tới `php.exe` với tham số `-S 127.0.0.1:8000 router.php`.

### Cách B — XAMPP / Laragon / hosting Apache

Chép cả thư mục dự án vào `htdocs` (hoặc document root) rồi mở `http://localhost/AuctionTheVali/`.
`storage/.htaccess` đã chặn truy cập trực tiếp vào dữ liệu phòng trên Apache 2.4. Với **Nginx**, cần tự thêm rule chặn `/storage/` và `/lib/`.

### Chơi nhiều người

- Người chơi khác mở **link mời** hoặc nhập **mã phòng** trên trang chủ → nhập tên → “Vào phòng”.
- Cùng máy tính: mỗi người nên dùng **một trình duyệt khác nhau** hoặc **cửa sổ ẩn danh** (vì danh tính người chơi lưu trong `localStorage` dùng chung của cùng profile trình duyệt).
- Cùng mạng LAN: chạy `php -S 0.0.0.0:8000 router.php` rồi mời nhau qua `http://<IP-máy-chủ>:8000/`.

---

## 2. Luật chơi & thông số

### Vali và món đồ

- Vali **10×12 = 120 ô**, chứa các món đồ có kích thước 2D (1×1, 2×1, 1×2, 2×2, 3×2, …), tổng **35 loại món** với giá cố định, chia **5 chủng loại**:
  - Thực phẩm, Hàng tiêu dùng, Quần áo, Đồ công nghệ, Thiết bị điện tử.
- **5 phẩm chất** (từ thấp đến cao): Xanh lá → Xanh dương → Tím → Vàng → Đỏ.
- Mỗi món có thể được hé lộ dần qua gợi ý. Mỗi người chơi có sổ gợi ý riêng và bảng **Định giá tự động** cập nhật theo thông tin mình biết:
  - **Đường nét:** chỉ hiện khung kích thước (w×h) của món — **không** lộ icon hay tên món.
  - **Chủng loại:** hiện khung kích thước kèm icon chủng loại (không lộ món cụ thể).
  - **Phẩm chất:** chọn ngẫu nhiên 1 ô mà món chiếm dụng và hiện ô 1×1 viền đứt mang màu phẩm chất (không lộ kích thước hay chủng loại).
  - **Đầy đủ thông tin:** lộ đúng món, icon và giá chính xác — của 1–3 món bất kỳ, hoặc của tất cả món thuộc một chủng loại.
- **Bảng danh mục & giá cố định:** nút *Danh mục & giá* (trang chủ, phòng chờ, màn chơi, kết quả) mở bảng tra 35 món kèm icon, chủng loại, phẩm chất, kích thước và giá cố định theo cấp sảnh đang xem.
- **Định giá tự động:** phần đã biết được tính bằng tổng giá nhỏ nhất / lớn nhất của các loại món **khác nhau** trong danh mục còn khớp mọi thông tin đã biết (kích thước, chủng loại, phẩm chất, món đầy đủ). Ví dụ biết 3 món thuộc một chủng loại → tổng 3 món rẻ nhất và 3 món đắt nhất của chủng loại đó còn phù hợp với kích thước / phẩm chất đã biết. Khi cận dưới bằng cận trên, giao diện chỉ hiện **một số** thay vì lặp lại hai lần. Phần chưa biết được ước lượng theo sức chứa các ô còn trống và luôn kẹp trong khoảng giá công bố của sảnh.
- Các món / ô vừa được hé lộ bởi **gợi ý mới nhất** sẽ nhấp nháy nhẹ trên bàn vali và trong danh sách món đã biết.

### Cấp độ sảnh

| Sảnh | Giá trị vali | Phí vào sảnh | Giá gợi ý | Gợi ý đấu giá (mở/step) | Giá sàn vali / bước giá | Phí đấu giá sớm (V2/V3/V4) |
|---|---|---|---|---|---|---|
| Đồng | 10Tr – 15Tr | 5.000.000₫ | 1.000.000₫ | 1.000.000₫ / 500.000₫ | 4.000.000₫ / 500.000₫ | 4Tr / 3Tr / 1,5Tr |
| Bạc | 25Tr – 38Tr | 12.000.000₫ | 2.000.000₫ | 2.000.000₫ / 1.000.000₫ | 10.000.000₫ / 1.000.000₫ | 8Tr / 6Tr / 3Tr |
| Vàng | 56Tr – 88Tr | 25.000.000₫ | 3.500.000₫ | 4.000.000₫ / 2.000.000₫ | 22.000.000₫ / 2.000.000₫ | 14Tr / 10Tr / 5Tr |
| Bạch Kim | 140Tr – 210Tr | 45.000.000₫ | 6.000.000₫ | 8.000.000₫ / 4.000.000₫ | 50.000.000₫ / 4.000.000₫ | 24Tr / 17Tr / 9Tr |
| Kim Cương | 310Tr – 450Tr | 70.000.000₫ | 10.000.000₫ | 12.000.000₫ / 4.000.000₫ | 105.000.000₫ / 8.000.000₫ | 36Tr / 24Tr / 12Tr |

Mỗi người chơi bắt đầu mỗi ván với **600.000.000₫ tín dụng**; phí vào sảnh bị trừ ngay khi chủ phòng bắt đầu.

### Cấu trúc một ván (4 vòng)

Mỗi vòng gồm 3 giai đoạn, mỗi giai đoạn đếm ngược **15 giây** (bấm “Tiếp tục” để rút ngắn khi mọi người đều sẵn sàng):

1. **Mua gợi ý** — mỗi người được đề xuất 3 gợi ý ngẫu nhiên, cùng giá theo sảnh; được mua tối đa **1 gợi ý / vòng**.
2. **Gợi ý chung** — cả phòng nhận chung 1 gợi ý ngẫu nhiên.
3. **Đấu giá gợi ý** — 3 “lot” gợi ý được đấu giá công khai. Giá khởi điểm và bước giá cố định theo sảnh; người đang giữ giá cao nhất bị **tạm giữ (escrow)** đúng số tiền đó, bị vượt giá thì được **hoàn lại ngay**. Hết giai đoạn, người dẫn đầu mỗi lot trả tiền và nhận gợi ý riêng; không ai trả giá thì lot bị bỏ. Có người trả giá trong **3 giây cuối** thì giai đoạn được **cộng thêm 5 giây** (tối đa 3 lần / giai đoạn).

Gợi ý chia 5 hạng sao (Cơ bản → Khá → Tốt → Cao cấp → Tuyệt mật):

| Hạng | Nội dung gợi ý |
|---|---|
| ★ Cơ bản | 1 món bất kỳ + 1 thuộc tính (chủng loại / đường nét / phẩm chất) |
| ★★ Khá | 2 món bất kỳ + 1 thuộc tính |
| ★★★ Tốt | 2–4 món bất kỳ + 2 thuộc tính; hoặc cả nhóm chủng loại / nhóm phẩm chất (2–4 món) kèm thuộc tính |
| ★★★★ Cao cấp | **Hiển thị đầy đủ thông tin của 1–2 món đồ**; hoặc 3–4 món bất kỳ / nhóm chủng loại / nhóm phẩm chất kèm thuộc tính |
| ★★★★★ Tuyệt mật | **Hiển thị đầy đủ thông tin của 2–3 món đồ**; hoặc **thông tin đầy đủ của tất cả món đồ thuộc một chủng loại**; hoặc toàn bộ vali với 3 thuộc tính (chủng loại + đường nét + phẩm chất) |

Gợi ý “đầy đủ thông tin” lộ chính xác món đó (icon, tên, chủng loại, phẩm chất, kích thước và giá); giới hạn “x món đồ” luôn ≤ 3, còn dạng “tất cả món đồ thuộc chủng loại y” lấy trọn nhóm chủng loại đó trong vali.

### Đấu giá sớm

- Từ **vòng 2**, ở giai đoạn “Gợi ý chung” hoặc “Đấu giá gợi ý”, người chơi có thể kích hoạt **Đấu giá sớm** — mỗi ván chỉ **một lần duy nhất** cho cả phòng.
- Trả phí theo vòng (giảm dần về cuối), nhận **3 / 2 / 1 gợi ý riêng tư** tương ứng vòng 2 / 3 / 4.
- Giai đoạn hiện tại khép lại sau tối đa **2,5 giây** → cả phòng vào thẳng **vòng đấu giá vali**.
- Nếu không ai dùng, sau vòng 4 hệ thống tự vào vòng đấu giá vali.

### Vòng đấu giá vali (chung kết)

- Bắt đầu với **15 giây**; người trả giá hợp lệ đầu tiên phải ≥ giá sàn (`finalStart`), người trả sau phải ≥ giá cao nhất hiện tại + bước giá (`finalStep`), không vượt quá tín dụng còn lại.
- Người đang dẫn đầu **không thể tự trả cao hơn chính mình**.
- Có thể nhập tay, bấm **“Giá thấp nhất”** hoặc **“+ bước giá”**; giao diện báo lỗi ngay nếu giá thấp hơn mức tối thiểu / vượt tín dụng.
- **Chống bắn tỉa**: có người trả giá trong 3 giây cuối sẽ cộng thêm 5 giây vào thời gian chờ, tối đa 3 lần (áp dụng cho cả đấu giá gợi ý và đấu giá vali).
- Hết giờ: người dẫn đầu thắng vali — nhận toàn bộ giá trị vali (tổng giá các món), trừ tiền trúng vali và mọi chi phí; nếu không ai trả giá thì **vali ế**, không ai nhận được.
- Màn hình kết quả công bố toàn bộ món trong vali, quyết toán từng người (phí vào sảnh, gợi ý đã mua, gợi ý thắng đấu giá, phí đấu giá sớm, giá trúng, giá trị nhận, lãi/lỗ ròng, tín dụng còn lại).
- Chủ phòng có thể **“Ván mới (tái đấu)”** (giữ nguyên phòng, chia lại vali mới) hoặc **“Về phòng chờ”** (đổi cấp độ / chờ thêm người). Ai cũng có thể **“Rời phòng”**.

---

## 3. Kiến trúc & độ ổn định

```
index.php              Trang chơi (một trang, render giao diện bằng JS)
api.php                REST JSON API (mọi thao tác đều đi qua đây)
router.php             Router cho PHP built-in server (chặn /storage, /lib)
serve.bat              Chạy nhanh trên Windows
lib/config.php         Hằng số, danh mục 35 món, 5 cấp độ sảnh, hạng gợi ý
lib/storage.php        Khóa file (flock) toàn cục + đọc/ghi JSON + lỗi API
lib/game.php           Luật chơi, sinh vali, chuyển giai đoạn, quyết toán
assets/js/app.js       Toàn bộ logic giao diện, đồng bộ thời gian, polling
assets/css/style.css   Giao diện art-deco tối, responsive
assets/vendor/         Bootstrap 5.3.3 (JS bundle + CSS) cục bộ
assets/img/            Favicon
storage/               Dữ liệu phòng (JSON) — cần quyền ghi, không public
tests/test_flow.mjs    Bộ test API end-to-end + kiểm tra tranh chấp đồng thời
plan.txt               Đề bài gốc
```

- **Máy chủ làm trọng tài**: mọi mốc thời gian là timestamp (ms) do máy chủ cấp; client chỉ ước lượng đồng hồ cục bộ = `serverNow` của máy chủ. Giai đoạn hết hạn được chốt lười (lazy) ngay trong lần đọc/ghi kế tiếp qua `atv_advance_room()` nên không cần cron.
- **Nguyên tử & nhất quán**: tất cả thao tác đọc-sửa-ghi đi qua một khóa `flock` toàn cục (`atv_with_lock()`), nên mua gợi ý, trả giá lot, kích hoạt đấu giá sớm, trả giá vali và chuyển giai đoạn không bao giờ chồng chéo. Nếu thao tác bị từ chối vì giai đoạn đã chuyển, trạng thái tiên tiến vẫn được lưu lại và trả về lỗi rõ ràng.
- **Tín dụng không bao giờ âm**: mọi khoản trừ (phí vào sảnh, mua gợi ý, escrow đấu giá, phí sớm, trả giá vali) được kiểm tra và hoàn lại đúng chỗ.
- **Đồng bộ giao diện**: mỗi thay đổi hiển thị làm tăng `rev`; client poll `state?since=rev` — nếu không đổi chỉ nhận `serverNow` nhẹ, nếu đổi thì nhận lại toàn bộ trạng thái đã lọc theo người xem (gợi ý riêng, tín dụng, lịch sử trả giá…). Nhờ vậy mọi tab luôn hội tụ về cùng trạng thái.
- **Danh tính nhẹ**: mỗi trình duyệt tạo token 256-bit ngẫu nhiên (lưu `localStorage`, gửi qua header `X-Player-Token`); máy chủ chỉ lưu SHA-256 của token. Không có mật khẩu, không có dữ liệu cá nhân. Phòng không hoạt động quá 8 giờ sẽ bị dọn.
- **Dữ liệu**: mỗi phòng một file `storage/rooms/{MA_PHONG}.json`; phòng bị xóa khi người cuối cùng rời đi.
- **Giao diện**: Bootstrap 5.3.3 nhúng cục bộ (chạy offline), icon SVG nội tuyến, tôn trọng `prefers-reduced-motion`, có toast, hộp thoại xác nhận, bảng luật chơi, bảng danh mục & giá cố định và xử lý mất mạng. Màn chơi dùng **bố cục 2 cột** (bàn vali + định giá bên trái, “Gợi ý của bạn” + “Danh sách món đã biết” bên phải; tự xếp 1 cột trên màn hình hẹp ≤ 760px).

### API tóm tắt (`api.php`)

| Action | Method | Ý nghĩa |
|---|---|---|
| `state` | GET | Lấy trạng thái phòng (kèm `since` để poll gọn) |
| `create` | POST | Tạo phòng mới (tên, cấp độ) → trả mã phòng + token |
| `join` | POST | Vào phòng bằng mã + tên |
| `leave` | POST | Rời phòng |
| `setLevel` | POST | Chủ phòng đổi cấp độ sảnh (trong phòng chờ) |
| `kick` | POST | Chủ phòng mời người khác ra khỏi phòng chờ |
| `start` | POST | Chủ phòng bắt đầu ván |
| `rematch` | POST | Chủ phòng tạo ván mới trong cùng phòng (sau khi kết thúc) |
| `toLobby` | POST | Chủ phòng đưa cả phòng về sảnh chờ (sau khi kết thúc) |
| `buyHint` | POST | Mua 1 trong 3 gợi ý riêng (giai đoạn `hint_buy`) |
| `continue` | POST | Sẵn sàng / rút ngắn giai đoạn |
| `early` | POST | Kích hoạt đấu giá sớm |
| `bidLot` | POST | Trả giá một lot gợi ý trong giai đoạn `auction` |
| `finalBid` | POST | Trả giá vali trong giai đoạn `final` |

Xác thực: header `X-Player-Token` (trừ `create`/`join` trả token mới). Lỗi trả về JSON `{ ok: false, error, ... }` với HTTP 400/403/404/409/423/500.

---

## 4. Kiểm thử

Khởi động máy chủ (ví dụ cổng 8080) rồi chạy:

```bash
node tests/test_flow.mjs
# hoặc trỏ cổng khác:
set ATV_BASE=http://127.0.0.1:8000/api.php && node tests/test_flow.mjs
```

Bộ test bao gồm: tạo/vào phòng, giới hạn 4 người, trùng tên, phân quyền chủ phòng, trừ phí vào sảnh, mua gợi ý (chỉ 1/vòng, riêng tư), gợi ý chung, kiểm tra dữ liệu gợi ý không rò rỉ thông tin ẩn (đường nét không lộ `typeId`/icon, phẩm chất chỉ có ô 1×1, món đầy đủ có giá chính xác, cờ `latestTargets` khớp gợi ý mới nhất, khoảng định giá hợp lệ), đấu giá gợi ý (escrow/hoàn tiền/nhiều lot), gia hạn chống bắn tỉa trong 3 giây cuối (+5 giây) ở cả đấu giá gợi ý và đấu giá vali, kích hoạt đấu giá sớm **đồng thời** (chỉ một người thắng), trả giá vali **đồng thời** (chỉ một người thắng), chặn giá dưới sàn / vượt tín dụng / người dẫn đầu tự nâng giá, quyết toán người thắng, tái đấu. Test tạo phòng thật trong `storage/rooms/` — có thể xóa các file đó sau khi chạy.

Kiểm thử thủ công trên trình duyệt (đã thực hiện trong quá trình phát triển): tạo/tham gia phòng bằng mã & link mời, mời người ra khỏi phòng, đổi cấp độ, mua gợi ý, gợi ý chung, kiểm tra hiển thị đủ 4 kiểu gợi ý (đường nét chỉ khung kích thước, chủng loại có icon chủng loại, phẩm chất là ô 1×1 viền đứt đúng màu, đầy đủ thông tin có icon + giá), hiệu ứng nhấp nháy gợi ý mới nhất, định giá tự động và hiển thị một số khi cận dưới = cận trên, bảng danh mục 35 món & giá cố định theo sảnh (co vừa màn hình hẹp), bố cục 2 cột ở màn rộng, đấu giá gợi ý (tạm giữ, hoàn tiền khi bị vượt giá, nhận gợi ý khi chốt lot), kích hoạt đấu giá sớm, trả giá vali (nút “Giá thấp nhất”, “+ bước giá”, cảnh báo dưới sàn/vượt tín dụng, khóa người dẫn đầu, gia hạn chống bắn tỉa), quyết toán thắng/ế, tái đấu, về phòng chờ, rời phòng và tự động quay về trang chủ khi không còn trong phòng.

---

## 5. Ghi chú triển khai & giới hạn

- Đây là game giải trí, **không dùng tiền thật**; tín dụng chỉ là điểm trong game.
- Lưu trữ bằng file JSON + khóa toàn cục phù hợp cho một máy chủ / nhóm bạn; chưa thiết kế cho cụm nhiều máy chủ hoặc hàng nghìn phòng đồng thời.
- Nếu đưa lên hosting Apache: giữ `storage/.htaccess`; nếu dùng Nginx: thêm `location ~ ^/(storage|lib)/ { deny all; }`.
- Dọn dữ liệu thủ công: xóa `storage/rooms/*.json` (phòng đang chơi sẽ mất, người chơi tự quay về trang chủ). Phòng không hoạt động quá 8 giờ cũng tự được dọn khi có request.
- Giao diện tối ưu cho máy tính và màn hình hẹp (≥ 360px) nhờ lưới Bootstrap co giãn; trải nghiệm tốt nhất ở chiều rộng ≥ 1024px.
