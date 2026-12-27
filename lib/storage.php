<?php
declare(strict_types=1);

/**
 * Lưu trữ phòng bằng file JSON + khóa độc quyền (flock) toàn cục.
 * Mọi thao tác đọc/ghi phòng đều đi qua atv_with_lock(), nhờ đó các thao tác
 * mua gợi ý / trả giá / kích hoạt đấu giá sớm / chuyển giai đoạn là tuần tự và nguyên tử.
 */

class AtvApiException extends RuntimeException
{
    public int $status;
    public array $extra;

    public function __construct(string $message, int $status = 400, array $extra = [])
    {
        parent::__construct($message);
        $this->status = $status;
        $this->extra = $extra;
    }
}

function atv_now_ms(): int
{
    return (int) floor(microtime(true) * 1000);
}

function atv_storage_dir(): string
{
    $dir = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'storage';
    if (!is_dir($dir . DIRECTORY_SEPARATOR . 'rooms')) {
        @mkdir($dir . DIRECTORY_SEPARATOR . 'rooms', 0775, true);
    }
    if (!is_dir($dir . DIRECTORY_SEPARATOR . 'locks')) {
        @mkdir($dir . DIRECTORY_SEPARATOR . 'locks', 0775, true);
    }
    return $dir;
}

function atv_rooms_dir(): string
{
    return atv_storage_dir() . DIRECTORY_SEPARATOR . 'rooms';
}

function atv_valid_code(string $code): bool
{
    return (bool) preg_match('/^[A-Z0-9]{6}$/', $code);
}

function atv_valid_token(string $token): bool
{
    return (bool) preg_match('/^[a-f0-9]{32,64}$/', $token);
}

function atv_room_path(string $code): string
{
    if (!atv_valid_code($code)) {
        throw new AtvApiException('Mã phòng không hợp lệ.', 400);
    }
    return atv_rooms_dir() . DIRECTORY_SEPARATOR . $code . '.json';
}

/**
 * Thực thi callback trong vùng khóa độc quyền. Trả về giá trị callback trả về.
 */
function atv_with_lock(callable $fn, string $lockName = 'rooms')
{
    $dir = atv_storage_dir();
    if ($lockName === 'rooms') {
        $lockPath = $dir . DIRECTORY_SEPARATOR . 'rooms.lock';
    } else {
        $safe = preg_replace('/[^A-Za-z0-9_-]/', '', $lockName) ?: 'rooms';
        $lockPath = $dir . DIRECTORY_SEPARATOR . 'locks' . DIRECTORY_SEPARATOR . $safe . '.lock';
    }
    $handle = @fopen($lockPath, 'c+');
    if ($handle === false) {
        throw new AtvApiException('Không thể mở khóa lưu trữ. Hãy kiểm tra quyền ghi thư mục storage/.', 500);
    }
    try {
        if (!flock($handle, LOCK_EX)) {
            throw new AtvApiException('Không thể khóa lưu trữ.', 500);
        }
        try {
            return $fn();
        } finally {
            flock($handle, LOCK_UN);
        }
    } finally {
        fclose($handle);
    }
}

function atv_with_room_lock(string $code, callable $fn)
{
    if (!atv_valid_code($code)) {
        throw new AtvApiException('Mã phòng không hợp lệ.', 400);
    }
    return atv_with_lock($fn, 'room_' . $code);
}

function atv_room_exists(string $code): bool
{
    return atv_valid_code($code) && is_file(atv_room_path($code));
}

function atv_load_room(string $code): array
{
    $path = atv_room_path($code);
    if (!is_file($path)) {
        throw new AtvApiException('Không tìm thấy phòng. Phòng có thể đã hết hạn hoặc bị xóa.', 404);
    }
    $raw = file_get_contents($path);
    $room = json_decode((string) $raw, true);
    if (!is_array($room)) {
        throw new AtvApiException('Dữ liệu phòng bị lỗi. Hãy tạo phòng mới.', 500);
    }
    return $room;
}

function atv_save_room(array &$room): void
{
    $room['updatedAt'] = atv_now_ms();
    $json = json_encode($room, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($json === false) {
        throw new AtvApiException('Không thể mã hóa dữ liệu phòng.', 500);
    }
    $path = atv_room_path((string) $room['code']);
    $tmp = $path . '.' . getmypid() . '.' . bin2hex(random_bytes(4)) . '.tmp';
    $written = @file_put_contents($tmp, $json, LOCK_EX);
    if ($written === false || $written !== strlen($json)) {
        @unlink($tmp);
        throw new AtvApiException('Không thể ghi dữ liệu phòng. Hãy kiểm tra quyền ghi thư mục storage/.', 500);
    }
    if (!@rename($tmp, $path)) {
        @unlink($tmp);
        throw new AtvApiException('Không thể cập nhật dữ liệu phòng.', 500);
    }
}


function atv_delete_room(string $code): void
{
    $path = atv_room_path($code);
    if (is_file($path)) {
        @unlink($path);
    }
}

function atv_generate_code(): string
{
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $max = strlen($alphabet) - 1;
    for ($attempt = 0; $attempt < 200; $attempt++) {
        $code = '';
        for ($i = 0; $i < 6; $i++) {
            $code .= $alphabet[random_int(0, $max)];
        }
        // Tránh các mã dễ gây nhầm lẫn khi đọc to.
        if (preg_match('/(.)\1\1/', $code)) {
            continue;
        }
        if (!is_file(atv_room_path($code))) {
            return $code;
        }
    }
    throw new AtvApiException('Không thể tạo mã phòng mới. Vui lòng thử lại.', 500);
}

/**
 * Dọn các phòng đã quá cũ. Chỉ gọi không thường xuyên (xác suất nhỏ khi tạo phòng).
 */
function atv_cleanup_rooms(): void
{
    $cutoffSec = time() - ATV_ROOM_MAX_AGE;
    $cutoffMs = atv_now_ms() - ATV_ROOM_MAX_AGE * 1000;
    $files = glob(atv_rooms_dir() . DIRECTORY_SEPARATOR . '*.json') ?: [];

    foreach ($files as $file) {
        $mtime = @filemtime($file);
        if ($mtime === false || $mtime > $cutoffSec) {
            continue;
        }
        $code = pathinfo($file, PATHINFO_FILENAME);
        $lockHandle = null;
        if (atv_valid_code($code)) {
            $lockPath = atv_storage_dir() . DIRECTORY_SEPARATOR . 'locks'
                . DIRECTORY_SEPARATOR . 'room_' . $code . '.lock';
            $lockHandle = @fopen($lockPath, 'c+');
            if ($lockHandle === false || !flock($lockHandle, LOCK_EX | LOCK_NB)) {
                if (is_resource($lockHandle)) {
                    fclose($lockHandle);
                }
                continue;
            }
        }
        try {
            $raw = @file_get_contents($file);
            $room = json_decode((string) $raw, true);
            if (!is_array($room)) {
                @unlink($file);
                continue;
            }
            $updated = (int) ($room['updatedAt'] ?? 0);
            $status = (string) ($room['status'] ?? '');
            if ($updated < $cutoffMs && $status !== 'playing') {
                @unlink($file);
            }
        } finally {
            if (is_resource($lockHandle)) {
                flock($lockHandle, LOCK_UN);
                fclose($lockHandle);
            }
        }
    }
}

function atv_player_index_by_token(array $room, string $token): ?int
{
    if ($token === '' || !atv_valid_token($token)) {
        return null;
    }
    $hash = hash('sha256', $token);
    foreach ($room['players'] as $index => $player) {
        if (isset($player['tokenHash']) && hash_equals($player['tokenHash'], $hash)) {
            return (int) $index;
        }
    }
    return null;
}

function atv_strlen(string $value): int
{
    if (function_exists('mb_strlen')) {
        return (int) mb_strlen($value, 'UTF-8');
    }
    return (int) preg_match_all('/./us', $value);
}

function atv_strtolower(string $value): string
{
    if (function_exists('mb_strtolower')) {
        return mb_strtolower($value, 'UTF-8');
    }
    return strtolower($value);
}

/**
 * Chuẩn hóa tên người chơi: bỏ thẻ HTML, ký tự điều khiển, khoảng trắng thừa; tối đa 20 ký tự.
 */
function atv_sanitize_name($raw): string
{
    if (!is_string($raw)) {
        return '';
    }
    $name = strip_tags($raw);
    $name = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $name) ?? '';
    $name = preg_replace('/\s+/u', ' ', $name) ?? '';
    $name = trim($name, " \t\n\r\0\x0B\u{00A0}");
    if (atv_strlen($name) > 20) {
        if (function_exists('mb_substr')) {
            $name = mb_substr($name, 0, 20, 'UTF-8');
        } else {
            preg_match('/^.{0,20}/us', $name, $m);
            $name = $m[0] ?? '';
        }
        $name = rtrim($name);
    }
    return $name;
}

function atv_check_rate_limit(string $bucket, string $key, int $limit, int $windowSec): void
{
    $hash = hash('sha256', $bucket . ':' . $key);
    $now = time();

    atv_with_lock(function () use ($hash, $now, $limit, $windowSec) {
        $path = atv_storage_dir() . DIRECTORY_SEPARATOR . 'ratelimit.json';
        $data = [];
        if (is_file($path)) {
            $decoded = json_decode((string) @file_get_contents($path), true);
            if (is_array($decoded)) {
                $data = $decoded;
            }
        }
        foreach ($data as $k => $timestamps) {
            if (!is_array($timestamps)) {
                unset($data[$k]);
                continue;
            }
            $fresh = array_values(array_filter(
                $timestamps,
                static fn($ts): bool => is_int($ts) && ($now - $ts) < $windowSec
            ));
            if ($fresh) {
                $data[$k] = $fresh;
            } else {
                unset($data[$k]);
            }
        }
        $hits = $data[$hash] ?? [];
        if (count($hits) >= $limit) {
            throw new AtvApiException('Bạn tạo phòng quá nhanh. Vui lòng thử lại sau ít phút.', 429);
        }
        $hits[] = $now;
        $data[$hash] = $hits;

        $tmp = $path . '.' . getmypid() . '.' . bin2hex(random_bytes(3)) . '.tmp';
        $json = json_encode($data, JSON_UNESCAPED_SLASHES);
        if ($json !== false && @file_put_contents($tmp, $json, LOCK_EX) === strlen($json)) {
            if (!@rename($tmp, $path)) {
                @unlink($tmp);
            }
        } else {
            @unlink($tmp);
        }
    }, 'ratelimit');
}
