<?php
declare(strict_types=1);

/**
 * API JSON của AuctionTheVali.
 * - GET  api.php?action=state&code=XXXXXX[&since=REV]  (header X-Player-Token)
 * - POST api.php?action=...  (JSON body, header X-Player-Token)
 */

ini_set('display_errors', '0');
error_reporting(E_ALL);

require_once __DIR__ . '/lib/game.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');

function atv_json(array $payload, int $status = 200): void
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function atv_read_input(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || $raw === '') {
        return [];
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

function atv_header_token(): string
{
    $token = $_SERVER['HTTP_X_PLAYER_TOKEN'] ?? '';
    return is_string($token) ? strtolower(trim($token)) : '';
}

/**
 * Khóa phòng, tự động chuyển các giai đoạn đã hết giờ, chạy hành động, rồi lưu.
 * Nếu hành động lỗi nhưng trạng thái đã chuyển giai đoạn, trạng thái mới vẫn được lưu lại.
 */
function atv_mutate_room(string $code, callable $fn): array
{
    return atv_with_room_lock($code, function () use ($code, $fn) {
        $now = atv_now_ms();
        $room = atv_load_room($code);
        $advanced = atv_advance_room($room, $now);
        try {
            $result = $fn($room, $now);
        } catch (Throwable $e) {
            if ($advanced) {
                atv_save_room($room);
            }
            throw $e;
        }
        if (!empty($result['_delete'])) {
            atv_delete_room((string) $room['code']);
            unset($result['_delete']);
            return $result;
        }
        atv_save_room($room);
        return $result;
    });
}

function atv_require_token(string $token): void
{
    if (!atv_valid_token($token)) {
        throw new AtvApiException('Phiên người chơi không hợp lệ. Hãy tải lại trang và vào phòng lại.', 400);
    }
}

function atv_require_player(array $room, string $token): array
{
    $idx = atv_player_index_by_token($room, $token);
    if ($idx === null) {
        throw new AtvApiException('Bạn không còn trong phòng này. Hãy vào lại bằng mã phòng.', 403);
    }
    return ['idx' => $idx, 'id' => (string) $room['players'][$idx]['id'], 'name' => (string) $room['players'][$idx]['name']];
}

function atv_require_host(array $room, string $playerId): void
{
    if (($room['hostId'] ?? '') !== $playerId) {
        throw new AtvApiException('Chỉ chủ phòng mới thực hiện được thao tác này.', 403);
    }
}

try {
    $action = (string) ($_GET['action'] ?? $_POST['action'] ?? '');
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $token = atv_header_token();

    if ($action === 'state') {
        $code = strtoupper(trim((string) ($_GET['code'] ?? '')));
        $sinceRaw = $_GET['since'] ?? null;
        $since = ($sinceRaw !== null && $sinceRaw !== '' && ctype_digit((string) $sinceRaw)) ? (int) $sinceRaw : -1;
        atv_require_token($token);

        $response = atv_with_room_lock($code, function () use ($code, $token, $since) {
            $now = atv_now_ms();
            $room = atv_load_room($code);
            $idx = atv_player_index_by_token($room, $token);
            if ($idx === null) {
                throw new AtvApiException('Bạn không còn trong phòng này. Hãy vào lại bằng mã phòng.', 403);
            }
            $changed = atv_advance_room($room, $now);
            $needSave = $changed;
            if ($now - (int) $room['players'][$idx]['lastSeenAt'] > 3000) {
                $room['players'][$idx]['lastSeenAt'] = $now;
                $needSave = true;
            }
            if ($needSave) {
                atv_save_room($room);
            }
            $pid = (string) $room['players'][$idx]['id'];

            if ($since >= 0 && $since === (int) $room['rev']) {
                return [
                    'ok' => true,
                    'unchanged' => true,
                    'rev' => (int) $room['rev'],
                    'serverNow' => $now,
                    'status' => (string) $room['status'],
                    'phaseEndsAt' => (int) ($room['game']['phaseEndsAt'] ?? 0),
                ];
            }
            return atv_build_state($room, $pid, $now);
        });
        atv_json($response);
    }

    if ($method !== 'POST') {
        throw new AtvApiException('Phương thức không được hỗ trợ.', 405);
    }

    $input = atv_read_input();

    switch ($action) {
        case 'create': {
            $name = atv_sanitize_name($input['name'] ?? '');
            if ($name === '') {
                throw new AtvApiException('Vui lòng nhập tên hiển thị của bạn.', 422);
            }
            $levelId = (int) ($input['levelId'] ?? 1);
            atv_level($levelId);
            atv_require_token($token);
            $tokenHash = hash('sha256', $token);
            $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown');
            atv_check_rate_limit('create_tok', $tokenHash, 5, 60);
            atv_check_rate_limit('create_ip', $ip, 10, 60);

            $response = atv_with_lock(function () use ($name, $levelId, $tokenHash) {
                if (random_int(1, 25) === 1) {
                    atv_cleanup_rooms();
                }
                $now = atv_now_ms();
                $code = atv_generate_code();
                $host = atv_new_player('p1', $name, $tokenHash, true, $now);
                $room = [
                    'code' => $code,
                    'createdAt' => $now,
                    'updatedAt' => $now,
                    'rev' => 1,
                    'status' => 'lobby',
                    'levelId' => $levelId,
                    'hostId' => 'p1',
                    'players' => [$host],
                    'game' => null,
                ];
                atv_save_room($room);
                return [
                    'ok' => true,
                    'code' => $code,
                    'playerId' => 'p1',
                    'levelId' => $levelId,
                    'serverNow' => $now,
                ];
            });
            atv_json($response);
        }

        case 'join': {
            $code = strtoupper(trim((string) ($input['code'] ?? '')));
            $name = atv_sanitize_name($input['name'] ?? '');
            if (!atv_valid_code($code)) {
                throw new AtvApiException('Mã phòng gồm 6 ký tự chữ và số.', 422);
            }
            if ($name === '') {
                throw new AtvApiException('Vui lòng nhập tên hiển thị của bạn.', 422);
            }
            atv_require_token($token);
            $tokenHash = hash('sha256', $token);
            $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown');

            $response = atv_mutate_room($code, function (array &$room, int $now) use ($name, $token, $tokenHash) {
                $existing = atv_player_index_by_token($room, $token);
                if ($existing !== null) {
                    $room['players'][$existing]['lastSeenAt'] = $now;
                    return [
                        'ok' => true,
                        'code' => $room['code'],
                        'playerId' => $room['players'][$existing]['id'],
                        'rejoined' => true,
                    ];
                }
                if (($room['status'] ?? '') !== 'lobby') {
                    throw new AtvApiException('Ván đấu đã bắt đầu hoặc đã kết thúc, không thể tham gia lúc này.', 409);
                }
                if (count($room['players']) >= ATV_MAX_PLAYERS) {
                    throw new AtvApiException('Phòng đã đủ ' . ATV_MAX_PLAYERS . ' người chơi.', 409);
                }
                $lower = atv_strtolower($name);
                foreach ($room['players'] as $p) {
                    if (atv_strtolower((string) $p['name']) === $lower) {
                        throw new AtvApiException('Tên này đã có người dùng trong phòng. Hãy chọn tên khác.', 409);
                    }
                }
                $id = atv_next_player_id($room);
                $player = atv_new_player($id, $name, $tokenHash, false, $now);
                $room['players'][] = $player;
                $room['rev'] = (int) $room['rev'] + 1;
                return ['ok' => true, 'code' => $room['code'], 'playerId' => $id, 'rejoined' => false];
            });
            atv_json($response);
        }

        case 'leave': {
            $code = strtoupper(trim((string) ($input['code'] ?? '')));
            atv_require_token($token);
            $response = atv_mutate_room($code, function (array &$room, int $now) use ($token) {
                $who = atv_require_player($room, $token);
                if (($room['status'] ?? '') === 'playing') {
                    throw new AtvApiException('Không thể rời phòng khi ván đang diễn ra. Bạn có thể đóng tab và quay lại sau.', 409);
                }
                array_splice($room['players'], $who['idx'], 1);
                if (!$room['players']) {
                    return ['ok' => true, 'deleted' => true, '_delete' => true];
                }
                if ($room['hostId'] === $who['id']) {
                    $room['hostId'] = $room['players'][0]['id'];
                }
                foreach ($room['players'] as $i => $p) {
                    $room['players'][$i]['isHost'] = $p['id'] === $room['hostId'];
                }
                $room['rev'] = (int) $room['rev'] + 1;
                return ['ok' => true, 'deleted' => false];
            });
            atv_json($response);
        }

        case 'setLevel': {
            $code = strtoupper(trim((string) ($input['code'] ?? '')));
            $levelId = (int) ($input['levelId'] ?? 1);
            atv_level($levelId);
            atv_require_token($token);
            $response = atv_mutate_room($code, function (array &$room, int $now) use ($token, $levelId) {
                $who = atv_require_player($room, $token);
                atv_require_host($room, $who['id']);
                if (($room['status'] ?? '') !== 'lobby') {
                    throw new AtvApiException('Chỉ có thể đổi cấp độ sảnh khi đang ở phòng chờ.', 409);
                }
                $room['levelId'] = $levelId;
                $room['rev'] = (int) $room['rev'] + 1;
                return ['ok' => true, 'levelId' => $levelId];
            });
            atv_json($response);
        }

        case 'kick': {
            $code = strtoupper(trim((string) ($input['code'] ?? '')));
            $targetId = (string) ($input['playerId'] ?? '');
            atv_require_token($token);
            $response = atv_mutate_room($code, function (array &$room, int $now) use ($token, $targetId) {
                $who = atv_require_player($room, $token);
                atv_require_host($room, $who['id']);
                if (($room['status'] ?? '') !== 'lobby') {
                    throw new AtvApiException('Chỉ có thể mời người chơi ra khỏi phòng chờ.', 409);
                }
                if ($targetId === $who['id']) {
                    throw new AtvApiException('Bạn không thể tự mời chính mình ra khỏi phòng.', 422);
                }
                $targetIdx = atv_player_index($room, $targetId);
                if ($targetIdx === null) {
                    throw new AtvApiException('Không tìm thấy người chơi này.', 404);
                }
                array_splice($room['players'], $targetIdx, 1);
                $room['rev'] = (int) $room['rev'] + 1;
                return ['ok' => true];
            });
            atv_json($response);
        }

        case 'start': {
            $code = strtoupper(trim((string) ($input['code'] ?? '')));
            atv_require_token($token);
            $response = atv_mutate_room($code, function (array &$room, int $now) use ($token) {
                $who = atv_require_player($room, $token);
                atv_require_host($room, $who['id']);
                if (($room['status'] ?? '') !== 'lobby') {
                    throw new AtvApiException('Ván đấu đã bắt đầu rồi.', 409);
                }
                if (count($room['players']) < ATV_MIN_PLAYERS) {
                    throw new AtvApiException('Cần ít nhất ' . ATV_MIN_PLAYERS . ' người chơi để bắt đầu.', 409);
                }
                atv_start_game($room, $now);
                return ['ok' => true, 'rev' => (int) $room['rev']];
            });
            atv_json($response);
        }

        case 'rematch': {
            $code = strtoupper(trim((string) ($input['code'] ?? '')));
            atv_require_token($token);
            $response = atv_mutate_room($code, function (array &$room, int $now) use ($token) {
                $who = atv_require_player($room, $token);
                atv_require_host($room, $who['id']);
                if (($room['status'] ?? '') !== 'finished') {
                    throw new AtvApiException('Ván đấu hiện tại chưa kết thúc.', 409);
                }
                atv_start_game($room, $now);
                return ['ok' => true, 'rev' => (int) $room['rev']];
            });
            atv_json($response);
        }

        case 'toLobby': {
            $code = strtoupper(trim((string) ($input['code'] ?? '')));
            atv_require_token($token);
            $response = atv_mutate_room($code, function (array &$room, int $now) use ($token) {
                $who = atv_require_player($room, $token);
                atv_require_host($room, $who['id']);
                if (($room['status'] ?? '') !== 'finished') {
                    throw new AtvApiException('Ván đấu hiện tại chưa kết thúc.', 409);
                }
                $room['status'] = 'lobby';
                $room['game'] = null;
                foreach ($room['players'] as $i => $p) {
                    atv_reset_player_for_lobby($room['players'][$i]);
                }
                $room['rev'] = (int) $room['rev'] + 1;
                return ['ok' => true];
            });
            atv_json($response);
        }

        case 'buyHint':
        case 'continue':
        case 'early':
        case 'bidLot':
        case 'finalBid': {
            $code = strtoupper(trim((string) ($input['code'] ?? '')));
            $stageKey = isset($input['stageKey']) && is_string($input['stageKey']) ? $input['stageKey'] : null;
            atv_require_token($token);
            $response = atv_mutate_room($code, function (array &$room, int $now) use ($token, $action, $input, $stageKey) {
                $who = atv_require_player($room, $token);
                $room['players'][$who['idx']]['lastSeenAt'] = $now;
                if (empty($room['game'])) {
                    throw new AtvApiException('Ván đấu chưa bắt đầu.', 409);
                }
                switch ($action) {
                    case 'buyHint':
                        return atv_action_buy_hint($room, $who['id'], (string) ($input['hintId'] ?? ''), $stageKey, $now);
                    case 'continue':
                        return atv_action_ready($room, $who['id'], $stageKey, $now);
                    case 'early':
                        return atv_action_early($room, $who['id'], $stageKey, $now);
                    case 'bidLot':
                        return atv_action_bid_lot($room, $who['id'], (string) ($input['lotId'] ?? ''), $stageKey, $now);
                    case 'finalBid':
                        return atv_action_final_bid($room, $who['id'], $input['amount'] ?? null, $stageKey, $now);
                }
                throw new AtvApiException('Hành động không hợp lệ.', 400);
            });
            atv_json($response);
        }

        default:
            throw new AtvApiException('Hành động không hợp lệ.', 400);
    }
} catch (AtvApiException $e) {
    atv_json(array_merge([
        'ok' => false,
        'error' => $e->getMessage(),
        'serverNow' => atv_now_ms(),
    ], $e->extra), $e->status);
} catch (Throwable $e) {
    error_log('[AuctionTheVali] ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    atv_json([
        'ok' => false,
        'error' => 'Máy chủ gặp sự cố ngoài dự kiến. Vui lòng thử lại.',
        'serverNow' => atv_now_ms(),
    ], 500);
}
