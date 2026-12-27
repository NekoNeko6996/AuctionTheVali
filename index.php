<?php
declare(strict_types=1);
require_once __DIR__ . '/lib/config.php';
$boot = atv_bootstrap();
$bootJson = json_encode($boot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
?>
<!doctype html>
<html lang="vi" data-bs-theme="dark">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="theme-color" content="#07130f">
    <meta name="description" content="AuctionTheVali — trò chơi đấu giá vali 10×12 cho 4 người: săn gợi ý, định giá và giành chiếc vali bí ẩn.">
    <title>AuctionTheVali — Trùm đấu giá vali</title>
    <link rel="icon" type="image/svg+xml" href="assets/img/favicon.svg">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@300;400;500;600;700;800&family=Playfair+Display:ital,wght@0,600;0,700;0,800;0,900;1,600;1,700&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="assets/vendor/bootstrap.min.css">
    <link rel="stylesheet" href="assets/css/style.css">
</head>
<body>
    <div id="viewRoot" aria-live="polite">
        <div class="boot-screen">
            <div class="boot-mark">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7"/><rect x="3" y="7" width="18" height="13" rx="3"/><path d="M3 12.5c3 1.8 6 2.6 9 2.6s6-.8 9-2.6"/><path d="M11 13.2h2v2.2h-2z"/></svg>
            </div>
            <p>Đang mở cửa phòng đấu giá…</p>
        </div>
    </div>

    <!-- Khu vực thông báo -->
    <div id="toastStack" class="toast-stack" aria-live="assertive" aria-atomic="true"></div>
    <div id="netBanner" class="net-banner d-none" role="status">
        <span class="net-banner-dot"></span>
        <span id="netBannerText">Mất kết nối máy chủ — đang thử kết nối lại…</span>
    </div>

    <!-- Modal luật chơi -->
    <div class="modal fade" id="rulesModal" tabindex="-1" aria-labelledby="rulesModalTitle" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable modal-xl">
            <div class="modal-content atv-modal">
                <div class="modal-header">
                    <div>
                        <div class="eyebrow">SỔ TAY TRÙM ĐẤU GIÁ</div>
                        <h2 class="modal-title h3" id="rulesModalTitle">Luật chơi AuctionTheVali</h2>
                    </div>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Đóng"></button>
                </div>
                <div class="modal-body" id="rulesBody">
                    <div class="rules-intro">
                        Một ván có <strong>4 vòng</strong>, mỗi vòng 3 giai đoạn <strong>15 giây</strong>. Tất cả người chơi (tối đa 4) cùng soi một chiếc vali <strong>10 × 12 ô</strong> chứa đầy món đồ bí ẩn, rồi trả giá để giành nó.
                    </div>

                    <div class="rules-grid">
                        <section class="rule-card">
                            <div class="rule-no">01</div>
                            <h3>Phòng chờ &amp; tín dụng</h3>
                            <ul>
                                <li>Không cần tài khoản. Chỉ cần nhập tên, tạo sảnh hoặc nhập mã 6 ký tự để tham gia (tối đa 4 người).</li>
                                <li>Mỗi người nhận <strong>600.000.000₫ tín dụng ban đầu</strong> khi bắt đầu ván. Phí vào sảnh bị trừ ngay khi chủ phòng bắt đầu.</li>
                                <li>Chủ phòng chọn cấp độ sảnh. Cấp càng cao: giá trị vali, phí vào sảnh, giá mua gợi ý, bước giá và phí đấu giá sớm càng lớn.</li>
                            </ul>
                        </section>
                        <section class="rule-card">
                            <div class="rule-no">02</div>
                            <h3>Ba giai đoạn mỗi vòng</h3>
                            <ol>
                                <li><strong>Mua gợi ý:</strong> mỗi người nhận 3 gợi ý riêng, cùng giá; được mua tối đa 1 gợi ý mỗi vòng. Gợi ý đã mua chỉ mình bạn thấy.</li>
                                <li><strong>Phát gợi ý chung:</strong> 1 gợi ý miễn phí được hé lộ cho tất cả người chơi.</li>
                                <li><strong>Đấu giá gợi ý:</strong> 3 gợi ý được đem ra đấu giá. Mỗi lần trả giá tăng đúng một bước giá cố định. Tiền được giữ ngay khi bạn đang giữ giá và hoàn lại nếu bị vượt giá. Hết giờ, ai giữ giá cao nhất mỗi gợi ý sẽ nhận gợi ý đó.</li>
                            </ol>
                            <p class="rule-note">Mọi người có thể bấm <em>Tiếp tục</em> để kết thúc sớm giai đoạn; hết 15 giây hệ thống tự chuyển.</p>
                        </section>
                        <section class="rule-card">
                            <div class="rule-no">03</div>
                            <h3>Đấu giá sớm ⚡</h3>
                            <ul>
                                <li>Mở từ <strong>vòng 2</strong>, trong giai đoạn phát gợi ý hoặc đấu giá gợi ý.</li>
                                <li>Người đầu tiên trả phí sẽ kích hoạt thành công — <strong>chỉ 1 lần mỗi ván</strong>.</li>
                                <li>Người kích hoạt nhận ngay gợi ý riêng tư: <strong>3 gợi ý ở vòng 2, 2 gợi ý ở vòng 3, 1 gợi ý ở vòng 4</strong>. Phí giảm dần về các vòng sau.</li>
                                <li>Sau tối đa 2,5 giây, giai đoạn hiện tại khép lại và cả phòng vào thẳng <strong>vòng đấu giá vali</strong>. Nếu không ai kích hoạt, sau vòng 4 hệ thống tự vào vòng cuối.</li>
                            </ul>
                        </section>
                        <section class="rule-card">
                            <div class="rule-no">04</div>
                            <h3>Đọc gợi ý &amp; định giá</h3>
                            <ul>
                                <li>Mỗi gợi ý có 5 cấp (★ → ★★★★★) và hé lộ thông tin của một nhóm món (1–4 món bất kỳ / theo chủng loại / phẩm chất, toàn bộ vali, hoặc đầy đủ thông tin của tối đa 3 món hay cả một chủng loại).</li>
                                <li><strong>Đường nét:</strong> chỉ hiện khung kích thước (w×h) của món — không lộ icon hay tên món.</li>
                                <li><strong>Chủng loại:</strong> hiện khung kích thước kèm icon chủng loại (Thực phẩm, Hàng tiêu dùng, Quần áo, Đồ công nghệ, Thiết bị điện tử).</li>
                                <li><strong>Phẩm chất:</strong> chọn ngẫu nhiên 1 ô mà món chiếm dụng và hiện ô 1×1 viền đứt mang màu phẩm chất (Xanh lá → Xanh dương → Tím → Vàng → Đỏ).</li>
                                <li><strong>Đầy đủ thông tin:</strong> lộ đúng món, icon và giá chính xác của tối đa 3 món bất kỳ, hoặc của tất cả món thuộc một chủng loại.</li>
                                <li>Các món vừa được hé lộ bởi gợi ý mới nhất sẽ nhấp nháy nhẹ trên bàn vali. Mở <em>Danh mục &amp; giá</em> để tra bảng giá cố định của 35 món đồ.</li>
                                <li>Hệ thống tự tổng hợp mọi gợi ý bạn có: phần đã biết được tính theo tổng các loại món khác nhau trong danh mục còn khớp kích thước / chủng loại / phẩm chất (ví dụ 3 món cùng chủng loại → tổng 3 món rẻ nhất và 3 món đắt nhất phù hợp), rồi ước lượng phần còn lại trong giới hạn giá công bố của sảnh.</li>
                            </ul>
                        </section>
                        <section class="rule-card rule-card-wide">
                            <div class="rule-no">05</div>
                            <h3>Đấu giá vali &amp; quyết toán</h3>
                            <div class="rule-two-col">
                                <ul>
                                    <li>Vòng cuối kéo dài <strong>15 giây</strong>. Giá hợp lệ đầu tiên phải ≥ <strong>giá sàn</strong>; các lần sau phải ≥ <strong>giá cao nhất hiện tại + bước giá</strong>, và không vượt quá tín dụng khả dụng.</li>
                                    <li>Bạn có thể nhập mức giá tùy ý hoặc dùng nút <em>Giá thấp nhất</em> / <em>+ Bước giá</em>, sau đó bấm <em>Trả giá</em>. Mỗi mức giá hợp lệ được đưa lên bảng xếp hạng bên cạnh vali.</li>
                                    <li>Nếu có giá mới trong <strong>3 giây cuối</strong> của phiên đấu giá gợi ý hoặc đấu giá vali, đồng hồ cộng thêm <strong>5 giây</strong> (tối đa 3 lần mỗi phiên) để tránh “bắn tỉa” phút chót.</li>
                                    <li>Hết giờ, người trả giá cao nhất hợp lệ thắng vali. Không ai trả giá thì vali ế.</li>
                                </ul>
                                <ul>
                                    <li>Người thắng nhận vali có giá trị đúng bằng <strong>tổng giá cố định của các món bên trong</strong>, đồng thời trả giá trúng và mọi chi phí.</li>
                                    <li><strong>Lãi/lỗ ròng = Giá trị vali − Giá trúng − (Phí vào sảnh + Gợi ý đã mua + Gợi ý thắng đấu giá + Phí đấu giá sớm).</strong></li>
                                    <li>Người không thắng lỗ đúng số chi phí đã chi. Tín dụng không cộng thêm giá trị vali — vali là phần thưởng riêng.</li>
                                    <li>Mọi thao tác mua gợi ý, trả giá và kích hoạt đấu giá sớm được máy chủ xử lý tuần tự, nên không thể ghi đè hay chi tiêu vượt tín dụng.</li>
                                </ul>
                            </div>
                        </section>
                    </div>

                    <h3 class="rules-levels-title">Bảng cấp độ sảnh</h3>
                    <div id="rulesLevels" class="rules-levels"></div>

                    <p class="rules-disclaimer">AuctionTheVali là trò chơi giải trí phi thương mại, lấy cảm hứng từ sự kiện “Trùm đấu giá” trong Zenless Zone Zero. Trò chơi không liên kết, không đại diện và không được tài trợ bởi HoYoverse.</p>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-atv-gold" data-bs-dismiss="modal">Đã rõ, vào việc!</button>
                </div>
            </div>
        </div>
    </div>

    <!-- Modal danh mục món đồ & bảng giá cố định -->
    <div class="modal fade" id="catalogModal" tabindex="-1" aria-labelledby="catalogModalTitle" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable modal-xl">
            <div class="modal-content atv-modal catalog-modal">
                <div class="modal-header">
                    <div>
                        <div class="eyebrow">BẢNG TRA CỨU</div>
                        <h2 class="modal-title h3" id="catalogModalTitle">Danh mục món đồ &amp; giá cố định</h2>
                    </div>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Đóng"></button>
                </div>
                <div class="modal-body" id="catalogBody"></div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-atv-gold" data-bs-dismiss="modal">Đã rõ</button>
                </div>
            </div>
        </div>
    </div>

    <!-- Modal xác nhận -->
    <div class="modal fade" id="confirmModal" tabindex="-1" aria-labelledby="confirmTitle" aria-hidden="true">
        <div class="modal-dialog modal-dialog-centered">
            <div class="modal-content atv-modal confirm-modal">
                <div class="modal-header">
                    <h2 class="modal-title h4" id="confirmTitle">Xác nhận</h2>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Đóng"></button>
                </div>
                <div class="modal-body" id="confirmBody"></div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-atv-ghost" data-bs-dismiss="modal" id="confirmCancel">Hủy</button>
                    <button type="button" class="btn btn-atv-gold" id="confirmOk">Đồng ý</button>
                </div>
            </div>
        </div>
    </div>

    <noscript>
        <div class="noscript-box">AuctionTheVali cần JavaScript để chạy. Vui lòng bật JavaScript trong trình duyệt.</div>
    </noscript>

    <script>
        window.ATV_BOOT = <?= $bootJson ?>;
    </script>
    <script src="assets/vendor/bootstrap.bundle.min.js" defer></script>
    <script src="assets/js/app.js" defer></script>
</body>
</html>
