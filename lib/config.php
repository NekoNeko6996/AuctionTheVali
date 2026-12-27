<?php
declare(strict_types=1);

/**
 * AuctionTheVali — cấu hình trò chơi, danh mục món đồ và các cấp độ sảnh.
 * Mọi quy tắc quan trọng đều nằm ở phía máy chủ; trình duyệt chỉ hiển thị.
 */

const ATV_APP_NAME = 'AuctionTheVali';
const ATV_START_CREDIT = 600000000;      // 500.000.000₫ tín dụng ban đầu cho mỗi người chơi / ván
const ATV_MAX_PLAYERS = 4;
const ATV_MIN_PLAYERS = 1;               // vẫn cho phép chơi thử một mình
const ATV_ROUNDS = 4;
const ATV_COLS = 12;
const ATV_ROWS = 10;
const ATV_CELLS = 120;

const ATV_PHASE_MS = 15000;              // 15 giây cho mỗi giai đoạn
const ATV_FINAL_MS = 15000;              // 15 giây cho vòng đấu giá vali
const ATV_EARLY_CUT_MS = 2500;           // thời gian chuyển tiếp sau khi kích hoạt đấu giá sớm
const ATV_ANTI_SNIPE_MS = 3000;          // trả giá trong 3 giây cuối sẽ được gia hạn
const ATV_EXTEND_MS = 5000;              // mỗi lần gia hạn thêm 5 giây
const ATV_MAX_EXTENSIONS = 3;            // tối đa 3 lần gia hạn mỗi giai đoạn đấu giá
const ATV_ONLINE_WINDOW_MS = 6000;       // coi là đang trực tuyến nếu vừa gọi API trong 6 giây
const ATV_ROOM_MAX_AGE = 28800;          // dọn phòng không hoạt động sau 8 giờ

const ATV_ATTR_CATEGORY = 1;
const ATV_ATTR_LINE = 2;
const ATV_ATTR_QUALITY = 4;
const ATV_ATTR_ALL = 7;
const ATV_ATTR_FULL = 8;                 // hé lộ đầy đủ thông tin (đúng món + giá chính xác)

function atv_attr_labels(): array
{
    return [
        'category' => 'chủng loại',
        'line' => 'đường nét',
        'quality' => 'phẩm chất',
        'full' => 'đầy đủ thông tin',
    ];
}

function atv_attr_bits(): array
{
    return [
        'category' => ATV_ATTR_CATEGORY,
        'line' => ATV_ATTR_LINE,
        'quality' => ATV_ATTR_QUALITY,
        'full' => ATV_ATTR_ALL | ATV_ATTR_FULL,
    ];
}

function atv_attr_order(): array
{
    return ['category', 'line', 'quality'];
}

function atv_categories(): array
{
    return [
        'food' => [
            'key' => 'food',
            'name' => 'Thực phẩm',
            'short' => 'Thực phẩm',
            'color' => '#ffb86b',
            'factor' => 0.85,
        ],
        'daily' => [
            'key' => 'daily',
            'name' => 'Hàng tiêu dùng',
            'short' => 'Tiêu dùng',
            'color' => '#f4d06f',
            'factor' => 0.90,
        ],
        'clothes' => [
            'key' => 'clothes',
            'name' => 'Quần áo',
            'short' => 'Quần áo',
            'color' => '#f472b6',
            'factor' => 1.00,
        ],
        'tech' => [
            'key' => 'tech',
            'name' => 'Đồ công nghệ',
            'short' => 'Công nghệ',
            'color' => '#60a5fa',
            'factor' => 1.25,
        ],
        'device' => [
            'key' => 'device',
            'name' => 'Thiết bị điện tử',
            'short' => 'Thiết bị',
            'color' => '#2dd4bf',
            'factor' => 1.15,
        ],
    ];
}

function atv_qualities(): array
{
    return [
        'green' => [
            'key' => 'green',
            'name' => 'Xanh lá',
            'color' => '#4ade80',
            'base' => 40000,
            'level' => 1,
        ],
        'blue' => [
            'key' => 'blue',
            'name' => 'Xanh dương',
            'color' => '#38bdf8',
            'base' => 65000,
            'level' => 2,
        ],
        'purple' => [
            'key' => 'purple',
            'name' => 'Tím',
            'color' => '#a78bfa',
            'base' => 100000,
            'level' => 3,
        ],
        'gold' => [
            'key' => 'gold',
            'name' => 'Vàng',
            'color' => '#fbbf24',
            'base' => 155000,
            'level' => 4,
        ],
        'red' => [
            'key' => 'red',
            'name' => 'Đỏ',
            'color' => '#f87171',
            'base' => 240000,
            'level' => 5,
        ],
    ];
}

function atv_round_money(int $amount, int $step = 10000): int
{
    return (int) (round($amount / $step) * $step);
}

/**
 * Danh mục 35 món đồ. Giá gốc (cấp 1) là cố định; các sảnh cấp cao hơn
 * nhân giá theo hệ số của sảnh rồi làm tròn tới 10.000₫.
 */
function atv_catalog(): array
{
    static $catalog = null;
    if ($catalog !== null) {
        return $catalog;
    }

    $categories = atv_categories();
    $qualities = atv_qualities();

    // [id, tên, chủng loại, phẩm chất, rộng, cao, icon, hệ số điều chỉnh]
    $rows = [
        // Thực phẩm
        ['apple', 'Táo đỏ', 'food', 'green', 2, 1, 'apple', 0.95],
        ['bread', 'Bánh mì', 'food', 'green', 2, 1, 'bread', 0.95],
        ['milk', 'Hộp sữa', 'food', 'green', 1, 2, 'milk', 0.95],
        ['cookie', 'Hộp bánh quy', 'food', 'green', 2, 2, 'cookie', 1.00],
        ['bubbletea', 'Trà sữa', 'food', 'blue', 1, 2, 'bubbletea', 1.05],
        ['hotpot', 'Nồi lẩu', 'food', 'purple', 3, 2, 'hotpot', 1.00],
        ['birdsnest', 'Yến sào', 'food', 'gold', 3, 3, 'birdsnest', 1.05],

        // Hàng tiêu dùng
        ['tissue', 'Khăn giấy', 'daily', 'green', 2, 1, 'tissue', 0.95],
        ['pump', 'Nước rửa tay', 'daily', 'green', 1, 2, 'pump', 0.95],
        ['detergent', 'Nước giặt', 'daily', 'green', 2, 2, 'detergent', 1.00],
        ['cosmetics', 'Bộ mỹ phẩm', 'daily', 'blue', 2, 2, 'cosmetics', 1.05],
        ['thermos', 'Bình giữ nhiệt', 'daily', 'blue', 1, 2, 'thermos', 1.05],
        ['perfume', 'Nước hoa', 'daily', 'gold', 2, 2, 'perfume', 1.08],
        ['airpurifier', 'Máy lọc không khí', 'daily', 'gold', 3, 3, 'airpurifier', 1.00],

        // Quần áo
        ['socks', 'Đôi tất', 'clothes', 'green', 2, 1, 'socks', 0.95],
        ['cap', 'Mũ lưỡi trai', 'clothes', 'green', 2, 2, 'cap', 1.00],
        ['tshirt', 'Áo thun', 'clothes', 'blue', 2, 2, 'tshirt', 1.00],
        ['shirt', 'Áo sơ mi', 'clothes', 'blue', 2, 3, 'shirt', 1.00],
        ['dress', 'Váy hoa', 'clothes', 'purple', 2, 2, 'dress', 1.05],
        ['coat', 'Áo khoác', 'clothes', 'purple', 3, 3, 'coat', 1.00],
        ['handbag', 'Túi xách da', 'clothes', 'red', 3, 2, 'handbag', 1.05],

        // Đồ công nghệ
        ['headphones', 'Tai nghe', 'tech', 'green', 2, 1, 'headphones', 1.05],
        ['powerbank', 'Sạc dự phòng', 'tech', 'blue', 2, 1, 'powerbank', 1.05],
        ['mouse', 'Chuột không dây', 'tech', 'purple', 2, 1, 'mouse', 1.05],
        ['phone', 'Điện thoại', 'tech', 'purple', 1, 2, 'phone', 1.30],
        ['camera', 'Máy ảnh', 'tech', 'gold', 2, 2, 'camera', 1.05],
        ['laptop', 'Laptop', 'tech', 'gold', 3, 2, 'laptop', 1.00],
        ['vr', 'Kính VR', 'tech', 'red', 3, 2, 'vr', 1.00],

        // Thiết bị điện tử
        ['bulb', 'Bóng đèn thông minh', 'device', 'blue', 1, 2, 'bulb', 1.00],
        ['speaker', 'Loa bluetooth', 'device', 'blue', 2, 2, 'speaker', 1.00],
        ['robotvac', 'Robot hút bụi', 'device', 'purple', 2, 2, 'robotvac', 1.05],
        ['fryer', 'Nồi chiên không dầu', 'device', 'purple', 3, 2, 'fryer', 1.00],
        ['console', 'Máy chơi game', 'device', 'gold', 3, 2, 'console', 1.00],
        ['tv', 'TV 4K', 'device', 'gold', 4, 3, 'tv', 1.10],
        ['boombox', 'Dàn âm thanh', 'device', 'red', 4, 2, 'boombox', 1.00],
    ];

    $catalog = [];
    foreach ($rows as [$id, $name, $category, $quality, $w, $h, $icon, $tweak]) {
        $area = $w * $h;
        $perCell = $qualities[$quality]['base'] * $categories[$category]['factor'] * $tweak;
        $basePrice = max(10000, atv_round_money((int) round($area * $perCell), 10000));
        $catalog[$id] = [
            'id' => $id,
            'name' => $name,
            'category' => $category,
            'quality' => $quality,
            'w' => $w,
            'h' => $h,
            'area' => $area,
            'icon' => $icon,
            'basePrice' => $basePrice,
        ];
    }

    return $catalog;
}

function atv_item_price(string $typeId, array $level): int
{
    $catalog = atv_catalog();
    if (!isset($catalog[$typeId])) {
        return 0;
    }
    return max(10000, atv_round_money((int) round($catalog[$typeId]['basePrice'] * $level['valueMult']), 10000));
}

/**
 * Các cấp độ sảnh. Cấp càng cao: giá trị vali càng lớn, phí vào sảnh / phí gợi ý /
 * bước giá / phí đấu giá sớm càng cao.
 */
function atv_levels(): array
{
    static $levels = null;
    if ($levels !== null) {
        return $levels;
    }

    $levels = [
        1 => [
            'id' => 1,
            'tier' => 'Đồng',
            'name' => 'Sảnh Đồng',
            'tagline' => 'Chợ Sinh Viên',
            'accent' => '#d69a62',
            'entryFee' => 5000000,
            'hintPrice' => 1000000,
            'auctionStart' => 1000000,
            'auctionStep' => 500000,
            'finalStart' => 4000000,
            'finalStep' => 500000,
            'valueMult' => 1.0,
            'bandMin' => 10000000,
            'bandMax' => 15000000,
            'earlyFees' => [2 => 4000000, 3 => 3000000, 4 => 1500000],
            'earlyHints' => [2 => 3, 3 => 2, 4 => 1],
            'hintWeights' => [36, 30, 20, 11, 3],
        ],
        2 => [
            'id' => 2,
            'tier' => 'Bạc',
            'name' => 'Sảnh Bạc',
            'tagline' => 'Khu Phố Sầm Uất',
            'accent' => '#b9c6d8',
            'entryFee' => 12000000,
            'hintPrice' => 2000000,
            'auctionStart' => 2000000,
            'auctionStep' => 1000000,
            'finalStart' => 10000000,
            'finalStep' => 1000000,
            'valueMult' => 2.4,
            'bandMin' => 25000000,
            'bandMax' => 38000000,
            'earlyFees' => [2 => 8000000, 3 => 6000000, 4 => 3000000],
            'earlyHints' => [2 => 3, 3 => 2, 4 => 1],
            'hintWeights' => [30, 30, 21, 14, 5],
        ],
        3 => [
            'id' => 3,
            'tier' => 'Vàng',
            'name' => 'Sảnh Vàng',
            'tagline' => 'Trung Tâm Thương Mại',
            'accent' => '#f5c451',
            'entryFee' => 25000000,
            'hintPrice' => 3500000,
            'auctionStart' => 4000000,
            'auctionStep' => 2000000,
            'finalStart' => 22000000,
            'finalStep' => 2000000,
            'valueMult' => 5.5,
            'bandMin' => 56000000,
            'bandMax' => 88000000,
            'earlyFees' => [2 => 14000000, 3 => 10000000, 4 => 5000000],
            'earlyHints' => [2 => 3, 3 => 2, 4 => 1],
            'hintWeights' => [25, 28, 22, 17, 8],
        ],
        4 => [
            'id' => 4,
            'tier' => 'Bạch Kim',
            'name' => 'Sảnh Bạch Kim',
            'tagline' => 'Phòng VIP',
            'accent' => '#8fe3e8',
            'entryFee' => 45000000,
            'hintPrice' => 6000000,
            'auctionStart' => 8000000,
            'auctionStep' => 4000000,
            'finalStart' => 50000000,
            'finalStep' => 4000000,
            'valueMult' => 13.5,
            'bandMin' => 140000000,
            'bandMax' => 210000000,
            'earlyFees' => [2 => 24000000, 3 => 17000000, 4 => 9000000],
            'earlyHints' => [2 => 3, 3 => 2, 4 => 1],
            'hintWeights' => [20, 27, 23, 20, 10],
        ],
        5 => [
            'id' => 5,
            'tier' => 'Kim Cương',
            'name' => 'Sảnh Kim Cương',
            'tagline' => 'Phòng Chủ Tịch',
            'accent' => '#f0a6ff',
            'entryFee' => 70000000,
            'hintPrice' => 10000000,
            'auctionStart' => 12000000,
            'auctionStep' => 4000000,
            'finalStart' => 105000000,
            'finalStep' => 8000000,
            'valueMult' => 30.0,
            'bandMin' => 310000000,
            'bandMax' => 450000000,
            'earlyFees' => [2 => 36000000, 3 => 24000000, 4 => 12000000],
            'earlyHints' => [2 => 3, 3 => 2, 4 => 1],
            'hintWeights' => [16, 25, 23, 23, 13],
        ],
    ];

    foreach ($levels as &$level) {
        $level['hintWeights'] = array_values($level['hintWeights']);
        $level['earlyFees'] = [
            2 => $level['earlyFees'][2],
            3 => $level['earlyFees'][3],
            4 => $level['earlyFees'][4],
        ];
        $level['earlyHints'] = [
            2 => $level['earlyHints'][2],
            3 => $level['earlyHints'][3],
            4 => $level['earlyHints'][4],
        ];
    }
    unset($level);

    return $levels;
}

function atv_level(int $id): array
{
    $levels = atv_levels();
    if (!isset($levels[$id])) {
        throw new InvalidArgumentException('Cấp độ sảnh không hợp lệ.');
    }
    return $levels[$id];
}

function atv_public_level(array $level): array
{
    unset($level['hintWeights']);
    return $level;
}

function atv_public_levels(): array
{
    $out = [];
    foreach (atv_levels() as $id => $level) {
        $out[] = atv_public_level($level);
    }
    return $out;
}

function atv_hint_tiers(): array
{
    return [
        1 => ['name' => 'Cơ bản', 'stars' => 1, 'color' => '#a8b3c7'],
        2 => ['name' => 'Khá', 'stars' => 2, 'color' => '#5eead4'],
        3 => ['name' => 'Tốt', 'stars' => 3, 'color' => '#60a5fa'],
        4 => ['name' => 'Cao cấp', 'stars' => 4, 'color' => '#c084fc'],
        5 => ['name' => 'Tuyệt mật', 'stars' => 5, 'color' => '#fbbf24'],
    ];
}

/**
 * Dữ liệu khởi động để nhúng vào index.php (frontend dùng để vẽ icon, tiền tệ, bảng cấp độ).
 */
function atv_bootstrap(): array
{
    $catalog = [];
    foreach (atv_catalog() as $item) {
        $catalog[] = $item;
    }

    // Bảng giá cố định của từng món theo từng cấp sảnh (dùng cho bảng danh mục tra cứu).
    $catalogPrices = [];
    foreach (atv_levels() as $lid => $lv) {
        $row = [];
        foreach (atv_catalog() as $id => $item) {
            $row[$id] = atv_item_price($id, $lv);
        }
        $catalogPrices[$lid] = $row;
    }

    return [
        'appName' => ATV_APP_NAME,
        'startCredit' => ATV_START_CREDIT,
        'maxPlayers' => ATV_MAX_PLAYERS,
        'rounds' => ATV_ROUNDS,
        'cols' => ATV_COLS,
        'rows' => ATV_ROWS,
        'phaseMs' => ATV_PHASE_MS,
        'finalMs' => ATV_FINAL_MS,
        'earlyCutMs' => ATV_EARLY_CUT_MS,
        'antiSnipeMs' => ATV_ANTI_SNIPE_MS,
        'extendMs' => ATV_EXTEND_MS,
        'maxExtensions' => ATV_MAX_EXTENSIONS,
        'categories' => atv_categories(),
        'qualities' => atv_qualities(),
        'tiers' => atv_hint_tiers(),
        'levels' => atv_public_levels(),
        'catalog' => $catalog,
        'catalogPrices' => $catalogPrices,
    ];
}
