<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/storage.php';

/* -------------------------------------------------------------------------- */
/*  Người chơi & phòng                                                        */
/* -------------------------------------------------------------------------- */

function atv_player_index(array $room, string $playerId): ?int
{
    foreach ($room['players'] as $i => $p) {
        if ($p['id'] === $playerId) {
            return (int) $i;
        }
    }
    return null;
}

function atv_new_player(string $id, string $name, string $tokenHash, bool $isHost, int $now): array
{
    return [
        'id' => $id,
        'name' => $name,
        'tokenHash' => $tokenHash,
        'isHost' => $isHost,
        'joinedAt' => $now,
        'lastSeenAt' => $now,
        'credits' => ATV_START_CREDIT,
        'known' => [],
        'qualityCells' => [],
        'hints' => [],
        'stats' => atv_empty_stats(),
    ];
}

function atv_empty_stats(): array
{
    return [
        'entryFee' => 0,
        'hintsCost' => 0,
        'auctionCost' => 0,
        'earlyCost' => 0,
        'winningBid' => 0,
        'valueWon' => 0,
        'totalExpenses' => 0,
        'net' => 0,
        'isWinner' => false,
    ];
}

function atv_reset_player_for_lobby(array &$player): void
{
    $player['credits'] = ATV_START_CREDIT;
    $player['known'] = [];
    $player['qualityCells'] = [];
    $player['hints'] = [];
    $player['stats'] = atv_empty_stats();
    $player['ready'] = false;
}

function atv_next_player_id(array $room): string
{
    $used = [];
    foreach ($room['players'] as $p) {
        $used[$p['id']] = true;
    }
    for ($i = 1; $i <= ATV_MAX_PLAYERS; $i++) {
        if (!isset($used['p' . $i])) {
            return 'p' . $i;
        }
    }
    throw new AtvApiException('Phòng đã đủ người chơi.', 409);
}

/* -------------------------------------------------------------------------- */
/*  Sinh vali 10×12                                                           */
/* -------------------------------------------------------------------------- */

function atv_weighted_pick(array $weights): int|string
{
    $total = 0.0;
    foreach ($weights as $w) {
        $total += max(0.0, (float) $w);
    }
    if ($total <= 0.0) {
        $keys = array_keys($weights);
        return $keys[array_rand($keys)];
    }
    $roll = (random_int(0, PHP_INT_MAX) / PHP_INT_MAX) * $total;
    $acc = 0.0;
    $lastKey = null;
    foreach ($weights as $key => $w) {
        $lastKey = $key;
        $acc += max(0.0, (float) $w);
        if ($roll <= $acc) {
            return $key;
        }
    }
    return $lastKey;
}

function atv_quality_selection_weights(int $levelId): array
{
    $table = [
        1 => ['green' => 1.20, 'blue' => 1.00, 'purple' => 0.80, 'gold' => 0.60, 'red' => 0.45],
        2 => ['green' => 1.08, 'blue' => 1.02, 'purple' => 0.90, 'gold' => 0.75, 'red' => 0.60],
        3 => ['green' => 0.95, 'blue' => 0.98, 'purple' => 0.98, 'gold' => 0.90, 'red' => 0.80],
        4 => ['green' => 0.84, 'blue' => 0.92, 'purple' => 1.00, 'gold' => 1.00, 'red' => 0.95],
        5 => ['green' => 0.75, 'blue' => 0.88, 'purple' => 1.02, 'gold' => 1.08, 'red' => 1.05],
    ];
    return $table[$levelId] ?? $table[1];
}

/**
 * Xếp các món đồ vào lưới theo kiểu "ô trống đầu tiên": mỗi món được đặt tại ô
 * trống đầu tiên theo thứ tự dòng–cột, nhờ vậy vali gần như được lấp đầy.
 */
function atv_greedy_layout(array $catalog, array $qualityWeights): array
{
    $cols = ATV_COLS;
    $rows = ATV_ROWS;
    $grid = array_fill(0, $cols * $rows, 0);
    $used = [];
    $placements = [];
    $filled = 0;

    for ($pos = 0; $pos < $cols * $rows; $pos++) {
        if ($grid[$pos] !== 0) {
            continue;
        }
        $r = intdiv($pos, $cols);
        $c = $pos % $cols;

        $candidates = [];
        foreach ($catalog as $id => $item) {
            if (isset($used[$id])) {
                continue;
            }
            $orients = [[$item['w'], $item['h']]];
            if ($item['w'] !== $item['h']) {
                $orients[] = [$item['h'], $item['w']];
            }
            $validOrients = [];
            foreach ($orients as [$ow, $oh]) {
                if ($c + $ow > $cols || $r + $oh > $rows) {
                    continue;
                }
                $ok = true;
                for ($dy = 0; $dy < $oh && $ok; $dy++) {
                    for ($dx = 0; $dx < $ow; $dx++) {
                        if ($grid[($r + $dy) * $cols + ($c + $dx)] !== 0) {
                            $ok = false;
                            break;
                        }
                    }
                }
                if ($ok) {
                    $validOrients[] = [$ow, $oh];
                }
            }
            if ($validOrients) {
                $candidates[$id] = [
                    'weight' => (float) ($qualityWeights[$item['quality']] ?? 1.0),
                    'orients' => $validOrients,
                ];
            }
        }

        if (!$candidates) {
            continue; // chấp nhận một ô trống nhỏ
        }

        $pickWeights = array_map(static fn(array $cand): float => $cand['weight'], $candidates);
        $pick = atv_weighted_pick($pickWeights);
        $item = $catalog[$pick];
        $orientList = $candidates[$pick]['orients'];
        [$pw, $ph] = $orientList[random_int(0, count($orientList) - 1)];

        for ($dy = 0; $dy < $ph; $dy++) {
            for ($dx = 0; $dx < $pw; $dx++) {
                $grid[($r + $dy) * $cols + ($c + $dx)] = 1;
            }
        }
        $used[$pick] = true;
        $filled += $item['area'];
        $placements[] = [
            'typeId' => $pick,
            'row' => $r,
            'col' => $c,
            'w' => $pw,
            'h' => $ph,
        ];
    }

    return ['placements' => $placements, 'filled' => $filled];
}

/**
 * Sinh vali ngẫu nhiên có tổng giá trị nằm trong khoảng [bandMin, bandMax] của sảnh.
 */
function atv_generate_suitcase(int $levelId): array
{
    $level = atv_level($levelId);
    $catalog = atv_catalog();
    $weights = atv_quality_selection_weights($levelId);

    $accepted = [];
    $fallbackInBand = null;
    $fallbackInBandCov = -1;
    $maxAttempts = 1200;

    for ($attempt = 0; $attempt < $maxAttempts; $attempt++) {
        $layout = atv_greedy_layout($catalog, $weights);
        $coverage = $layout['filled'] / ATV_CELLS;

        $items = [];
        $total = 0;
        foreach ($layout['placements'] as $idx => $pl) {
            $price = atv_item_price($pl['typeId'], $level);
            $total += $price;
            $items[] = [
                'idx' => $idx,
                'typeId' => $pl['typeId'],
                'row' => $pl['row'],
                'col' => $pl['col'],
                'w' => $pl['w'],
                'h' => $pl['h'],
                'price' => $price,
            ];
        }

        if ($total >= $level['bandMin'] && $total <= $level['bandMax']) {
            if ($coverage >= 0.86) {
                $accepted[] = [
                    'items' => $items,
                    'totalValue' => $total,
                    'filled' => $layout['filled'],
                ];
                if (count($accepted) >= 12) {
                    break;
                }
            } elseif ($coverage > $fallbackInBandCov) {
                $fallbackInBandCov = $coverage;
                $fallbackInBand = [
                    'items' => $items,
                    'totalValue' => $total,
                    'filled' => $layout['filled'],
                ];
            }
        }
    }

    if ($accepted) {
        $qualified = array_values(array_filter($accepted, static fn(array $a): bool => $a['filled'] >= 108));
        $pool = $qualified ?: $accepted;
        $chosen = $pool[array_rand($pool)];
    } elseif ($fallbackInBand !== null) {
        $chosen = $fallbackInBand;
    } else {
        throw new AtvApiException('Không thể tạo vali đúng khoảng giá công bố cho sảnh này. Vui lòng thử lại.', 500);
    }

    return [
        'cols' => ATV_COLS,
        'rows' => ATV_ROWS,
        'items' => $chosen['items'],
        'totalValue' => (int) $chosen['totalValue'],
        'filledCells' => (int) $chosen['filled'],
        'levelId' => $levelId,
    ];
}


/* -------------------------------------------------------------------------- */
/*  Gợi ý                                                                     */
/* -------------------------------------------------------------------------- */

function atv_sort_attrs(array $attrs): array
{
    $attrs = array_values(array_unique($attrs));
    if (in_array('full', $attrs, true)) {
        return ['full'];
    }
    $out = [];
    foreach (atv_attr_order() as $a) {
        if (in_array($a, $attrs, true)) {
            $out[] = $a;
        }
    }
    return $out;
}

function atv_hint_is_full(array $hint): bool
{
    return !empty($hint['full']) || in_array('full', $hint['attrs'] ?? [], true);
}

function atv_attrs_bits(array $attrs): int
{
    $bits = atv_attr_bits();
    $mask = 0;
    foreach ($attrs as $a) {
        $mask |= $bits[$a] ?? 0;
    }
    return $mask;
}

function atv_random_subset(array $values, int $count): array
{
    $values = array_values($values);
    $count = max(0, min($count, count($values)));
    if ($count === 0) {
        return [];
    }
    $keys = (array) array_rand($values, $count);
    $out = [];
    foreach ($keys as $k) {
        $out[] = $values[$k];
    }
    return $out;
}

/**
 * Tạo một gợi ý "thô" theo cấp độ tier (1..5) từ vali hiện tại.
 * Trả về null nếu không đủ dữ kiện (hiếm).
 *
 * Quy ước hiển thị mới:
 * - "line" (đường nét) chỉ cho biết KÍCH THƯỚC / khung chữ nhật của món, không lộ icon.
 * - "quality" (phẩm chất) chỉ đánh dấu 1 ô ngẫu nhiên trong món bằng viền đứt màu phẩm chất.
 * - "category" (chủng loại) hiển thị icon chủng loại trên khung món.
 * - "full" hiển thị đầy đủ thông tin (đúng món, icon, giá chính xác).
 */
function atv_build_hint(array &$game, int $tier): ?array
{
    $items = $game['suitcase']['items'];
    $n = count($items);
    if ($n < 1) {
        return null;
    }
    $allIdx = range(0, $n - 1);
    $categories = atv_categories();
    $qualities = atv_qualities();
    if (!in_array($tier, [1, 2, 3, 4, 5], true)) {
        $tier = 1;
    }

    $attrs = [];
    $constraint = null;
    $targets = [];
    $scopeLabel = '';
    $full = false;

    $byCategory = [];
    $byQuality = [];
    foreach ($items as $it) {
        $def = atv_catalog()[$it['typeId']];
        $byCategory[$def['category']][] = (int) $it['idx'];
        $byQuality[$def['quality']][] = (int) $it['idx'];
    }

    if ($tier === 1) {
        $targets = atv_random_subset($allIdx, 1);
        $scopeLabel = '1 món bất kỳ';
        $attrs = atv_random_subset(atv_attr_order(), 1);
    } elseif ($tier === 2) {
        $targets = atv_random_subset($allIdx, min(2, $n));
        $scopeLabel = count($targets) . ' món bất kỳ';
        $attrs = atv_random_subset(atv_attr_order(), 1);
    } elseif ($tier === 3 || $tier === 4) {
        $eligibleCats = [];
        $eligibleQuals = [];
        if ($tier === 3) {
            foreach ($byCategory as $cat => $ids) {
                $cnt = count($ids);
                if ($cnt >= 2 && $cnt <= 4) {
                    $eligibleCats[] = $cat;
                }
            }
            foreach ($byQuality as $qual => $ids) {
                $cnt = count($ids);
                if ($cnt >= 2 && $cnt <= 4) {
                    $eligibleQuals[] = $qual;
                }
            }
            $kindWeights = ['count' => 0.50];
            if ($eligibleCats) {
                $kindWeights['category'] = 0.25;
            }
            if ($eligibleQuals) {
                $kindWeights['quality'] = 0.25;
            }
        } else {
            foreach ($byCategory as $cat => $ids) {
                if (count($ids) >= 4) {
                    $eligibleCats[] = $cat;
                }
            }
            foreach ($byQuality as $qual => $ids) {
                if (count($ids) >= 4) {
                    $eligibleQuals[] = $qual;
                }
            }
            $kindWeights = ['full_items' => 0.42, 'count' => 0.26];
            if ($eligibleCats) {
                $kindWeights['category'] = 0.16;
            }
            if ($eligibleQuals) {
                $kindWeights['quality'] = 0.16;
            }
        }
        $kind = (string) atv_weighted_pick($kindWeights);

        if ($kind === 'full_items') {
            $x = $n >= 2 ? random_int(1, 2) : 1;
            $targets = atv_random_subset($allIdx, $x);
            $full = true;
            $attrs = ['full'];
            $scopeLabel = 'Hiển thị đầy đủ thông tin của ' . count($targets) . ' món đồ';
            $constraint = ['type' => 'full_items'];
        } elseif ($kind === 'category' && $eligibleCats) {
            $cat = (string) atv_weighted_pick(array_fill_keys($eligibleCats, 1.0));
            $targets = $byCategory[$cat];
            $constraint = ['type' => 'category', 'value' => $cat];
            $scopeLabel = count($targets) . ' món thuộc chủng loại ' . $categories[$cat]['name'];
            // Chủng loại đã cho biết kích thước nên chỉ kèm thêm phẩm chất (nếu có).
            $attrs = ['category'];
            if (random_int(0, 1) === 1) {
                $attrs[] = 'quality';
            }
        } elseif ($kind === 'quality' && $eligibleQuals) {
            $qual = (string) atv_weighted_pick(array_fill_keys($eligibleQuals, 1.0));
            $targets = $byQuality[$qual];
            $constraint = ['type' => 'quality', 'value' => $qual];
            $scopeLabel = count($targets) . ' món thuộc phẩm chất ' . $qualities[$qual]['name'];
            $extra = atv_random_subset(['category', 'line'], 1);
            $attrs = array_merge(['quality'], $extra);
        } else {
            if ($tier === 3) {
                $k = $n >= 2 ? random_int(2, min(3, $n)) : 1;
            } else {
                $k = $n >= 3 ? random_int(3, min(4, $n)) : min(2, $n);
            }
            $targets = atv_random_subset($allIdx, $k);
            $scopeLabel = $k . ' món bất kỳ';
            // Hai thuộc tính bổ trợ nhau: chủng loại + phẩm chất, hoặc đường nét + phẩm chất.
            $attrs = random_int(0, 1) === 0 ? ['category', 'quality'] : ['line', 'quality'];
        }
    } else {
        // Tier 5: đầy đủ thông tin của 2–3 món, hoặc tất cả món thuộc 1 chủng loại;
        // hoặc toàn bộ vali với 3 thuộc tính (không lộ giá chính xác).
        $fullCatEligible = [];
        foreach ($byCategory as $cat => $ids) {
            if (count($ids) >= 2) {
                $fullCatEligible[] = $cat;
            }
        }
        if (!$fullCatEligible) {
            $fullCatEligible = array_keys($byCategory);
        }
        $kindWeights = ['full_items' => 0.40, 'full_category' => 0.35, 'all_attrs' => 0.25];
        $kind = (string) atv_weighted_pick($kindWeights);

        if ($kind === 'full_items') {
            if ($n >= 3) {
                $x = random_int(2, 3);
            } elseif ($n === 2) {
                $x = 2;
            } else {
                $x = 1;
            }
            $targets = atv_random_subset($allIdx, $x);
            $full = true;
            $attrs = ['full'];
            $scopeLabel = 'Hiển thị đầy đủ thông tin của ' . count($targets) . ' món đồ';
            $constraint = ['type' => 'full_items'];
        } elseif ($kind === 'full_category' && $fullCatEligible) {
            $cat = (string) atv_weighted_pick(array_fill_keys($fullCatEligible, 1.0));
            $targets = $byCategory[$cat];
            $full = true;
            $attrs = ['full'];
            $constraint = ['type' => 'full_category', 'value' => $cat];
            $scopeLabel = 'Hiển thị thông tin đầy đủ của tất cả món đồ thuộc chủng loại ' . $categories[$cat]['name'];
        } else {
            $targets = $allIdx;
            $constraint = ['type' => 'all'];
            $scopeLabel = 'Toàn bộ vali (' . $n . ' món)';
            $attrs = atv_attr_order();
        }
    }

    $attrs = atv_sort_attrs($attrs);
    $targets = array_values(array_unique(array_map('intval', $targets)));
    sort($targets);

    if (!$targets || !$attrs) {
        return null;
    }

    $signature = $tier . '|' . ($constraint ? $constraint['type'] . ':' . ($constraint['value'] ?? '') : '-')
        . '|' . implode(',', $targets) . '|' . implode(',', $attrs);

    return [
        'id' => '',
        'tier' => $tier,
        'attrs' => $attrs,
        'full' => $full,
        'constraint' => $constraint,
        'targetIds' => $targets,
        'scopeLabel' => $scopeLabel,
        'signature' => $signature,
    ];
}

/**
 * Sinh một gợi ý chưa từng xuất hiện trong ván. $forcedTier = 0 để bốc ngẫu nhiên theo trọng số sảnh.
 */
function atv_generate_hint(array &$game, int $forcedTier = 0): array
{
    $levelId = (int) ($game['levelId'] ?? 1);
    $level = atv_level($levelId);
    $weights = [];
    foreach ($level['hintWeights'] as $i => $w) {
        $weights[$i + 1] = $w + 0.0001;
    }

    $tier = $forcedTier > 0 ? $forcedTier : (int) atv_weighted_pick($weights);
    $tier = max(1, min(5, $tier));

    for ($attempt = 0; $attempt < 180; $attempt++) {
        $hint = atv_build_hint($game, $tier);
        if ($hint !== null && !isset($game['usedHintSigs'][$hint['signature']])) {
            $game['usedHintSigs'][$hint['signature']] = true;
            $game['hintSeq'] = (int) ($game['hintSeq'] ?? 0) + 1;
            $hint['id'] = 'h' . $game['hintSeq'] . '_' . bin2hex(random_bytes(3));
            return $hint;
        }
        // Tier càng cao càng ít biến thể → hạ tier sau vài lần thử để tránh lặp vô hạn.
        if ($attempt > 0 && $attempt % 25 === 0 && $tier > 1) {
            $tier--;
        }
    }

    // Phương án dự phòng cuối cùng: một gợi ý tier 1 (gần như không bao giờ chạm tới).
    for ($i = 0; $i < 200; $i++) {
        $hint = atv_build_hint($game, 1);
        if ($hint !== null && !isset($game['usedHintSigs'][$hint['signature']])) {
            $game['usedHintSigs'][$hint['signature']] = true;
            $game['hintSeq'] = (int) ($game['hintSeq'] ?? 0) + 1;
            $hint['id'] = 'h' . $game['hintSeq'] . '_' . bin2hex(random_bytes(3));
            return $hint;
        }
    }
    throw new AtvApiException('Không thể sinh thêm gợi ý cho ván này.', 500);
}

/**
 * Ba gợi ý ngẫu nhiên (đảm bảo không phải cả ba đều là tier 1).
 */
function atv_generate_offers(array &$game, int $count = 3): array
{
    $offers = [];
    $allTierOne = true;
    for ($i = 0; $i < $count; $i++) {
        $hint = atv_generate_hint($game);
        if ($hint['tier'] > 1) {
            $allTierOne = false;
        }
        $offers[] = $hint;
    }
    if ($allTierOne && $count > 0) {
        $offers[$count - 1] = atv_generate_hint($game, 2);
    }
    return $offers;
}

function atv_hint_title(array $hint): string
{
    $labels = atv_attr_labels();
    $parts = [];
    foreach ($hint['attrs'] as $a) {
        $parts[] = $labels[$a] ?? $a;
    }
    return $hint['scopeLabel'] . ' • Hé lộ: ' . implode(', ', $parts);
}

function atv_preview_hint(array $hint): array
{
    $tiers = atv_hint_tiers();
    $t = $tiers[$hint['tier']] ?? $tiers[1];
    $labels = atv_attr_labels();
    $attrLabels = [];
    foreach ($hint['attrs'] as $a) {
        $attrLabels[] = $labels[$a] ?? $a;
    }
    return [
        'id' => $hint['id'],
        'tier' => (int) $hint['tier'],
        'tierName' => $t['name'],
        'stars' => (int) $t['stars'],
        'color' => $t['color'],
        'scopeLabel' => $hint['scopeLabel'],
        'attrKeys' => array_values($hint['attrs']),
        'attrLabels' => $attrLabels,
        'full' => atv_hint_is_full($hint),
        'targetCount' => count($hint['targetIds']),
        'title' => atv_hint_title($hint),
    ];
}

function atv_apply_hint(array &$player, array $hint, array $items = []): void
{
    $attrs = $hint['attrs'] ?? [];
    $full = atv_hint_is_full($hint);
    $bits = atv_attrs_bits($attrs);
    $revealSingleCell = !$full && (in_array('quality', $attrs, true) || in_array('category', $attrs, true));

    if (!isset($player['known']) || !is_array($player['known'])) {
        $player['known'] = [];
    }
    if (!isset($player['qualityCells']) || !is_array($player['qualityCells'])) {
        $player['qualityCells'] = [];
    }
    $hasCellFor = [];
    foreach ($player['qualityCells'] as $qc) {
        if (isset($qc['idx'])) {
            $hasCellFor[(int) $qc['idx']] = true;
        }
    }
    $catalog = atv_catalog();

    foreach (($hint['targetIds'] ?? []) as $idx) {
        $idx = (int) $idx;
        $prevMask = (int) ($player['known'][$idx] ?? 0);
        $player['known'][$idx] = $prevMask | $bits;

        // Gợi ý phẩm chất: chọn ngẫu nhiên 1 ô mà món đó chiếm dụng và đánh dấu
        // bằng ô 1×1 viền đứt màu phẩm chất (mỗi món chỉ cần một ô đại diện).
        if (!$revealSingleCell || isset($hasCellFor[$idx]) || ($prevMask & (ATV_ATTR_FULL | ATV_ATTR_LINE)) || !isset($items[$idx])) {
            continue;
        }

        $it = $items[$idx];
        $def = $catalog[$it['typeId']] ?? null;
        if ($def === null) {
            continue;
        }
        $cells = [];
        for ($dy = 0; $dy < (int) $it['h']; $dy++) {
            for ($dx = 0; $dx < (int) $it['w']; $dx++) {
                $cells[] = ['row' => (int) $it['row'] + $dy, 'col' => (int) $it['col'] + $dx];
            }
        }
        if (!$cells) {
            continue;
        }
        $pick = $cells[random_int(0, count($cells) - 1)];
        $player['qualityCells'][] = [
            'idx' => $idx,
            'row' => $pick['row'],
            'col' => $pick['col'],
            'quality' => $def['quality'],
            'hintId' => (string) ($hint['id'] ?? ''),
        ];
        $hasCellFor[$idx] = true;
    }
}

function atv_add_hint_to_player(array &$room, string $playerId, array $hint, string $source, int $round, int $paid, int $acquiredAt): void
{
    $items = $room['game']['suitcase']['items'] ?? [];
    foreach ($room['players'] as $i => $p) {
        if ($p['id'] !== $playerId) {
            continue;
        }
        atv_apply_hint($room['players'][$i], $hint, $items);
        $logged = $hint;
        unset($logged['signature']);
        $logged['source'] = $source;
        $logged['round'] = $round;
        $logged['paid'] = $paid;
        $logged['at'] = $acquiredAt;
        $room['players'][$i]['hints'][] = $logged;
        return;
    }
}

/* -------------------------------------------------------------------------- */
/*  Định giá phần đã biết                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Danh sách loại món trong danh mục phù hợp với thông tin người chơi biết về một món.
 * - "line" (đường nét) / "category" (chủng loại) cho biết kích thước (w×h).
 * - "category" lọc thêm chủng loại; "quality" chỉ lọc phẩm chất (không lộ kích thước).
 * - "full" khóa đúng loại món.
 */
function atv_known_candidates(array $it, int $mask, array $catalog): array
{
    $typeId = (string) ($it['typeId'] ?? '');
    if (!isset($catalog[$typeId])) {
        return [];
    }
    if ($mask & ATV_ATTR_FULL) {
        return [$typeId];
    }
    $itDef = $catalog[$typeId];
    $hasDims = ($mask & ATV_ATTR_LINE) !== 0;
    $out = [];
    foreach ($catalog as $candId => $def) {
        $sameSize = ((int) $def['w'] === (int) $it['w'] && (int) $def['h'] === (int) $it['h'])
            || ((int) $def['w'] === (int) $it['h'] && (int) $def['h'] === (int) $it['w']);
        if ($hasDims && !$sameSize) {
            continue;
        }
        if (($mask & ATV_ATTR_CATEGORY) && $def['category'] !== $itDef['category']) {
            continue;
        }
        if (($mask & ATV_ATTR_QUALITY) && $def['quality'] !== $itDef['quality']) {
            continue;
        }
        $out[] = $candId;
    }
    return $out;
}


/**
 * Thuật toán Hungarian cho bài toán phân công chi phí nhỏ nhất (ma trận n×m, n ≤ m).
 * $cost đánh số 1..n theo hàng, 1..m theo cột; giá trị không âm.
 */
function atv_hungarian_min(array $cost, int $n, int $m, float $inf): float
{
    $u = array_fill(0, $n + 1, 0.0);
    $v = array_fill(0, $m + 1, 0.0);
    $p = array_fill(0, $m + 1, 0);
    $way = array_fill(0, $m + 1, 0);

    for ($i = 1; $i <= $n; $i++) {
        $p[0] = $i;
        $j0 = 0;
        $minv = array_fill(0, $m + 1, $inf);
        $used = array_fill(0, $m + 1, false);
        do {
            $used[$j0] = true;
            $i0 = $p[$j0];
            $delta = $inf;
            $j1 = 0;
            for ($j = 1; $j <= $m; $j++) {
                if ($used[$j]) {
                    continue;
                }
                $cur = (float) $cost[$i0][$j] - $u[$i0] - $v[$j];
                if ($cur < $minv[$j]) {
                    $minv[$j] = $cur;
                    $way[$j] = $j0;
                }
                if ($minv[$j] < $delta) {
                    $delta = $minv[$j];
                    $j1 = $j;
                }
            }
            for ($j = 0; $j <= $m; $j++) {
                if ($used[$j]) {
                    $u[$p[$j]] += $delta;
                    $v[$j] -= $delta;
                } else {
                    $minv[$j] -= $delta;
                }
            }
            $j0 = $j1;
        } while ($p[$j0] !== 0);

        do {
            $j1 = $way[$j0];
            $p[$j0] = $p[$j1];
            $j0 = $j1;
        } while ($j0 !== 0);
    }

    $total = 0.0;
    for ($j = 1; $j <= $m; $j++) {
        if ($p[$j] > 0) {
            $total += (float) $cost[$p[$j]][$j];
        }
    }
    return $total;
}


/**
 * Tính tổng giá nhỏ nhất / lớn nhất có thể của một nhóm món đã biết, với điều kiện
 * các món trong vali là những loại KHÁC NHAU trong danh mục (mỗi loại tối đa 1 món).
 * Trả về [minSum, maxSum] hoặc [null, null] nếu không có cách gán hợp lệ.
 */
function atv_assignment_bounds(array $constraintList, array $priceCache, array $catalogIds): array
{
    $n = count($constraintList);
    if ($n === 0) {
        return [0, 0];
    }
    $m = count($catalogIds);
    if ($n > $m) {
        return [null, null];
    }
    $maxPrice = 0;
    foreach ($catalogIds as $id) {
        $maxPrice = max($maxPrice, (int) $priceCache[$id]);
    }

    $big = (float) max(1000000, ($maxPrice * ($n + 1)) + 1000000);
    $inf = $big * ($n + 2);
    $costMin = [];
    $costMax = [];
    for ($i = 1; $i <= $n; $i++) {
        $allowed = array_fill_keys($constraintList[$i - 1], true);
        $rowMin = [];
        $rowMax = [];
        for ($j = 1; $j <= $m; $j++) {
            $id = $catalogIds[$j - 1];
            if (isset($allowed[$id])) {
                $price = (int) $priceCache[$id];
                $rowMin[$j] = $price;
                $rowMax[$j] = $maxPrice - $price;
            } else {
                $rowMin[$j] = $big;
                $rowMax[$j] = $big;
            }
        }
        $costMin[$i] = $rowMin;
        $costMax[$i] = $rowMax;
    }

    $minCost = atv_hungarian_min($costMin, $n, $m, $inf);
    $maxCost = atv_hungarian_min($costMax, $n, $m, $inf);
    if ($minCost >= $big || $maxCost >= $big) {
        return [null, null];
    }
    return [(int) round($minCost), (int) round($n * $maxPrice - $maxCost)];
}


/**
 * Cận trên (fractional knapsack) cho tổng giá các món chưa biết trong số ô còn trống.
 */
function atv_fractional_upper(array $priceCache, array $catalog, int $capacity, array $excludeIds = []): float
{
    if ($capacity <= 0) {
        return 0.0;
    }
    $ids = array_keys($catalog);
    usort($ids, static function (string $a, string $b) use ($priceCache, $catalog): int {
        $da = (int) $priceCache[$a] / max(1, (int) $catalog[$a]['area']);
        $db = (int) $priceCache[$b] / max(1, (int) $catalog[$b]['area']);
        return $db <=> $da;
    });
    $sum = 0.0;
    $rem = $capacity;
    foreach ($ids as $id) {
        if ($rem <= 0) {
            break;
        }
        if (isset($excludeIds[$id])) {
            continue;
        }
        $area = max(1, (int) $catalog[$id]['area']);
        $price = (int) $priceCache[$id];
        if ($rem >= $area) {
            $sum += $price;
            $rem -= $area;
        } else {
            $sum += $price * ($rem / $area);
            $rem = 0;
        }
    }
    return $sum;
}


function atv_quality_cell_for(array $player, int $idx, array $it, array $catalog): array
{
    foreach (($player['qualityCells'] ?? []) as $qc) {
        if ((int) ($qc['idx'] ?? -1) === $idx) {
            return $qc;
        }
    }
    return [
        'idx' => $idx,
        'row' => (int) $it['row'],
        'col' => (int) $it['col'],
        'quality' => (string) ($catalog[$it['typeId']]['quality'] ?? ''),
    ];
}

/**
 * Tính khoảng giá đề xuất dựa trên những thông tin người chơi đang có.
 * - Mỗi món đã biết được lọc danh mục theo kích thước / chủng loại / phẩm chất / full.
 * - Tổng phần đã biết dùng bài toán phân công (Hungarian) để bảo đảm các món là
 *   những loại khác nhau: ví dụ 3 món cùng chủng loại → tổng 3 loại rẻ nhất / đắt nhất
 *   còn phù hợp với kích thước & phẩm chất đã biết.
 * - Phần chưa biết dùng cận trên fractional knapsack theo số ô còn trống.
 * - Khoảng giá toàn vali luôn được kẹp trong khoảng công bố của sảnh.
 */
function atv_compute_known(array $room, array $player, array $latestSet = []): array
{
    $level = atv_level((int) $room['levelId']);
    $items = $room['game']['suitcase']['items'] ?? [];
    $catalog = atv_catalog();
    $catalogIds = array_keys($catalog);
    $known = $player['known'] ?? [];

    $priceCache = [];
    foreach ($catalog as $typeId => $def) {
        $priceCache[$typeId] = atv_item_price($typeId, $level);
    }

    $keys = array_map('intval', array_keys($known));
    sort($keys);

    $knownItems = [];
    $constraints = [];
    $constraintOrder = [];
    $knownCells = 0;
    $reservedQualityArea = 0;
    $fallbackMin = 0;
    $fallbackMax = 0;
    $fullTypeIds = [];

    foreach ($keys as $idx) {
        if (!isset($items[$idx])) {
            continue;
        }
        $mask = (int) $known[$idx];
        if ($mask === 0) {
            continue;
        }
        $it = $items[$idx];
        $itDef = $catalog[$it['typeId']] ?? null;
        if ($itDef === null) {
            continue;
        }
        $candidates = atv_known_candidates($it, $mask, $catalog);
        if (!$candidates) {
            continue;
        }

        $lo = PHP_INT_MAX;
        $hi = 0;
        foreach ($candidates as $typeId) {
            $price = (int) $priceCache[$typeId];
            if ($price < $lo) {
                $lo = $price;
            }
            if ($price > $hi) {
                $hi = $price;
            }
        }
        if ($lo === PHP_INT_MAX) {
            $lo = 0;
        }

        $isFull = ($mask & ATV_ATTR_FULL) !== 0;
        $hasFootprint = ($mask & ATV_ATTR_LINE) !== 0;
        $kind = $isFull
            ? 'full'
            : ($hasFootprint
                ? (($mask & ATV_ATTR_CATEGORY) ? 'category' : 'line')
                : (($mask & ATV_ATTR_CATEGORY) ? 'category' : 'quality'));

        $entry = [
            'idx' => $idx,
            'mask' => $mask,
            'kind' => $kind,
            'hasLine' => $isFull || $hasFootprint,
            'min' => (int) $lo,
            'max' => (int) $hi,
            'latest' => isset($latestSet[$idx]),
        ];

        if ($isFull) {
            $def = $catalog[$it['typeId']];
            $entry['full'] = true;
            $entry['typeId'] = $it['typeId'];
            $entry['category'] = $def['category'];
            $entry['quality'] = $def['quality'];
            $entry['price'] = (int) $priceCache[$it['typeId']];
            $entry['min'] = (int) $entry['price'];
            $entry['max'] = (int) $entry['price'];
            $entry['row'] = (int) $it['row'];
            $entry['col'] = (int) $it['col'];
            $entry['w'] = (int) $it['w'];
            $entry['h'] = (int) $it['h'];
            $knownCells += (int) $it['w'] * (int) $it['h'];
            $fullTypeIds[$it['typeId']] = true;
        } elseif ($hasFootprint) {
            $entry['row'] = (int) $it['row'];
            $entry['col'] = (int) $it['col'];
            $entry['w'] = (int) $it['w'];
            $entry['h'] = (int) $it['h'];
            if ($mask & ATV_ATTR_CATEGORY) {
                $entry['category'] = $itDef['category'];
            }
            if ($mask & ATV_ATTR_QUALITY) {
                $entry['quality'] = $itDef['quality'];
            }
            $knownCells += (int) $it['w'] * (int) $it['h'];
        } else {
            // Chưa biết đường nét/đầy đủ: chỉ trả về 1 ô 1×1 ngẫu nhiên, giấu kích thước thật.
            $qc = atv_quality_cell_for($player, $idx, $it, $catalog);
            $entry['row'] = (int) ($qc['row'] ?? $it['row']);
            $entry['col'] = (int) ($qc['col'] ?? $it['col']);
            if ($mask & ATV_ATTR_CATEGORY) {
                $entry['category'] = $itDef['category'];
            }
            if ($mask & ATV_ATTR_QUALITY) {
                $entry['quality'] = $itDef['quality'];
            }
            $minArea = PHP_INT_MAX;
            foreach ($candidates as $typeId) {
                $minArea = min($minArea, (int) $catalog[$typeId]['area']);
            }
            if ($minArea !== PHP_INT_MAX) {
                $reservedQualityArea += $minArea;
            }
        }


        $knownItems[] = $entry;
        $constraints[$idx] = $candidates;
        $constraintOrder[] = $idx;
        $fallbackMin += (int) $lo;
        $fallbackMax += (int) $hi;
    }

    $constraintList = [];
    foreach ($constraintOrder as $idx) {
        $constraintList[] = $constraints[$idx];
    }
    [$knownMin, $knownMax] = atv_assignment_bounds($constraintList, $priceCache, $catalogIds);
    if ($knownMin === null || $knownMax === null) {
        $knownMin = $fallbackMin;
        $knownMax = $fallbackMax;
    }

    $unknownCells = max(0, ATV_CELLS - $knownCells);
    $capacity = max(0, ATV_CELLS - $knownCells - $reservedQualityArea);
    $unknownUpperRaw = atv_fractional_upper($priceCache, $catalog, $capacity, $fullTypeIds);
    $unknownUpper = (int) (ceil($unknownUpperRaw / 10000) * 10000);

    $estMin = max((int) $level['bandMin'], (int) $knownMin);
    $estMax = min((int) $level['bandMax'], (int) $knownMax + $unknownUpper);
    $estMin = (int) (floor($estMin / 10000) * 10000);
    $estMax = (int) (ceil($estMax / 10000) * 10000);
    if ($estMax < $estMin) {
        $estMax = $estMin;
    }

    return [
        'items' => $knownItems,
        'constraints' => $constraints,
        'priceCache' => $priceCache,
        'catalogIds' => $catalogIds,
        'knownMin' => (int) $knownMin,
        'knownMax' => (int) $knownMax,
        'knownCells' => (int) $knownCells,
        'unknownCells' => (int) $unknownCells,
        'knownCount' => count($knownItems),
        'estimate' => [
            'min' => (int) $estMin,
            'max' => (int) $estMax,
            'knownMin' => (int) $knownMin,
            'knownMax' => (int) $knownMax,
            'knownCells' => (int) $knownCells,
            'unknownCells' => (int) $unknownCells,
            'bandMin' => (int) $level['bandMin'],
            'bandMax' => (int) $level['bandMax'],
        ],
    ];
}

/**
 * Khoảng giá của nhóm món mục tiêu trong một gợi ý, dựa trên các thông tin đã biết
 * (tôn trọng điều kiện các món là loại khác nhau trong danh mục).
 */
function atv_hint_group_range(array $knowledge, array $targetIds): array
{
    $list = [];
    $constraints = $knowledge['constraints'] ?? [];
    foreach ($targetIds as $idx) {
        $idx = (int) $idx;
        if (isset($constraints[$idx])) {
            $list[] = $constraints[$idx];
        }
    }
    if (!$list) {
        return [0, 0];
    }
    [$lo, $hi] = atv_assignment_bounds(
        $list,
        $knowledge['priceCache'] ?? [],
        $knowledge['catalogIds'] ?? []
    );
    if ($lo === null || $hi === null) {
        return [0, 0];
    }
    return [(int) $lo, (int) $hi];
}

/* -------------------------------------------------------------------------- */
/*  Vòng chơi & giai đoạn                                                     */
/* -------------------------------------------------------------------------- */

function atv_stage_key(array $game): string
{
    return ((int) $game['round']) . '_' . (string) $game['phase'];
}

function atv_assert_stage(array $game, ?string $expected): void
{
    if ($expected !== null && $expected !== '' && $expected !== atv_stage_key($game)) {
        throw new AtvApiException('Giai đoạn đã thay đổi. Danh sách vừa được cập nhật, vui lòng thao tác lại.', 409);
    }
}

function atv_start_hint_buy(array &$room, int $round, int $startAt): void
{
    $game = &$room['game'];
    $game['round'] = $round;
    $game['phase'] = 'hint_buy';
    $game['phaseStartedAt'] = $startAt;
    $game['phaseEndsAt'] = $startAt + ATV_PHASE_MS;
    $game['ready'] = [];
    $game['roundData'][$round] = [
        'candidates' => [],
        'purchased' => [],
        'publicHint' => null,
        'lots' => [],
        'auctionSettled' => false,
        'auctionExtensions' => 0,
    ];
    foreach ($room['players'] as $p) {
        $game['roundData'][$round]['candidates'][$p['id']] = atv_generate_offers($game, 3);
    }
    unset($game);
}

function atv_start_public(array &$room, int $startAt): void
{
    $game = &$room['game'];
    $round = (int) $game['round'];
    $game['phase'] = 'public';
    $game['phaseStartedAt'] = $startAt;
    $game['phaseEndsAt'] = $startAt + ATV_PHASE_MS;
    $game['ready'] = [];

    $hint = atv_generate_hint($game);
    $game['roundData'][$round]['publicHint'] = $hint;
    unset($game);

    foreach ($room['players'] as $p) {
        atv_add_hint_to_player($room, $p['id'], $hint, 'public', $round, 0, $startAt);
    }
}

function atv_start_auction(array &$room, int $startAt): void
{
    $game = &$room['game'];
    $round = (int) $game['round'];
    $game['phase'] = 'auction';
    $game['phaseStartedAt'] = $startAt;
    $game['phaseEndsAt'] = $startAt + ATV_PHASE_MS;
    $game['ready'] = [];

    $hints = atv_generate_offers($game, 3);
    $lots = [];
    foreach ($hints as $i => $hint) {
        $lots[] = [
            'id' => 'lot_' . ($i + 1),
            'hint' => $hint,
            'currentBid' => 0,
            'leaderId' => null,
            'leaderName' => null,
        ];
    }
    $game['roundData'][$round]['lots'] = $lots;
    $game['roundData'][$round]['auctionSettled'] = false;
    $game['roundData'][$round]['auctionExtensions'] = 0;
    unset($game);
}

/**
 * Chốt đấu giá gợi ý: người đang giữ giá cao nhất mỗi gợi ý nhận gợi ý đó.
 * Tiền đã được giữ (trừ ngay khi trả giá) và hoàn lại ngay khi bị vượt giá.
 */
function atv_settle_auction(array &$room, int $at): void
{
    $game = &$room['game'];
    $round = (int) $game['round'];
    if (!isset($game['roundData'][$round]['lots']) || !empty($game['roundData'][$round]['auctionSettled'])) {
        unset($game);
        return;
    }
    $lots = $game['roundData'][$round]['lots'];
    $game['roundData'][$round]['auctionSettled'] = true;
    unset($game);

    foreach ($lots as $lot) {
        if (!empty($lot['leaderId'])) {
            atv_add_hint_to_player($room, (string) $lot['leaderId'], $lot['hint'], 'auction', $round, (int) $lot['currentBid'], $at);
        }
    }
}

function atv_enter_final(array &$room, int $startAt): void
{
    $level = atv_level((int) $room['levelId']);
    $game = &$room['game'];
    $game['phase'] = 'final';
    $game['phaseStartedAt'] = $startAt;
    $game['phaseEndsAt'] = $startAt + ATV_FINAL_MS;
    $game['ready'] = [];
    $game['final'] = [
        'startPrice' => (int) $level['finalStart'],
        'increment' => (int) $level['finalStep'],
        'highestBid' => 0,
        'highestBidderId' => null,
        'highestBidderName' => null,
        'bids' => [],
        'seq' => 0,
        'extensions' => 0,
        'maxExtensions' => ATV_MAX_EXTENSIONS,
        'startedAt' => $startAt,
    ];
    unset($game);
}

function atv_finish_game(array &$room, int $due): void
{
    $game = &$room['game'];
    $totalValue = (int) $game['suitcase']['totalValue'];
    $final = $game['final'] ?? [];
    $winnerId = $final['highestBidderId'] ?? null;
    $winningBid = (int) ($final['highestBid'] ?? 0);
    if ($winnerId === null) {
        $winningBid = 0;
    }

    $settlement = [];
    foreach ($room['players'] as $i => $p) {
        $isWinner = $winnerId !== null && $p['id'] === $winnerId;
        $stats = array_merge(atv_empty_stats(), $p['stats'] ?? []);
        $expenses = (int) $stats['entryFee'] + (int) $stats['hintsCost'] + (int) $stats['auctionCost'] + (int) $stats['earlyCost'];
        $valueWon = $isWinner ? $totalValue : 0;
        $bidPaid = $isWinner ? $winningBid : 0;
        $net = $valueWon - $bidPaid - $expenses;
        $credits = ATV_START_CREDIT - $expenses - $bidPaid;

        $stats['winningBid'] = $bidPaid;
        $stats['valueWon'] = $valueWon;
        $stats['totalExpenses'] = $expenses;
        $stats['net'] = $net;
        $stats['isWinner'] = $isWinner;

        $room['players'][$i]['stats'] = $stats;
        $room['players'][$i]['credits'] = (int) $credits;

        $settlement[] = [
            'playerId' => $p['id'],
            'name' => $p['name'],
            'credits' => (int) $credits,
            'entryFee' => (int) $stats['entryFee'],
            'hintsCost' => (int) $stats['hintsCost'],
            'auctionCost' => (int) $stats['auctionCost'],
            'earlyCost' => (int) $stats['earlyCost'],
            'totalExpenses' => (int) $expenses,
            'winningBid' => (int) $bidPaid,
            'valueWon' => (int) $valueWon,
            'net' => (int) $net,
            'isWinner' => $isWinner,
        ];
    }

    $game['settlement'] = [
        'winnerId' => $winnerId,
        'winnerName' => $winnerId !== null ? ($final['highestBidderName'] ?? '') : null,
        'winningBid' => (int) $winningBid,
        'boxValue' => (int) $totalValue,
        'sold' => $winnerId !== null,
        'finishedAt' => (int) $due,
        'players' => $settlement,
    ];
    $game['final']['finalized'] = true;
    $game['phase'] = 'finished';
    $game['phaseEndsAt'] = $due;
    $game['ready'] = [];
    $room['status'] = 'finished';
    unset($game);
}

function atv_transition_phase(array &$room, int $due): void
{
    if (empty($room['game'])) {
        return;
    }
    $phase = (string) $room['game']['phase'];
    $round = (int) $room['game']['round'];
    $earlyUsed = !empty($room['game']['early']['used']);

    if ($phase === 'hint_buy') {
        atv_start_public($room, $due);
        return;
    }

    if ($phase === 'public') {
        if ($earlyUsed) {
            atv_enter_final($room, $due);
        } else {
            atv_start_auction($room, $due);
        }
        return;
    }

    if ($phase === 'auction') {
        atv_settle_auction($room, $due);
        if ($earlyUsed) {
            atv_enter_final($room, $due);
        } elseif ($round < ATV_ROUNDS) {
            atv_start_hint_buy($room, $round + 1, $due);
        } else {
            atv_enter_final($room, $due);
        }
        return;
    }

    if ($phase === 'final') {
        atv_finish_game($room, $due);
    }
}

/**
 * Tự động chuyển các giai đoạn đã hết giờ. Các mốc thời gian được tính nối tiếp
 * theo mốc logic (due) để không bị trôi khi không có ai gọi API.
 */
function atv_advance_room(array &$room, int $now): bool
{
    if (($room['status'] ?? '') !== 'playing' || empty($room['game'])) {
        return false;
    }
    $changed = false;
    $guard = 0;
    while (($room['status'] ?? '') === 'playing' && !empty($room['game'])
        && $now >= (int) $room['game']['phaseEndsAt'] && $guard++ < 80) {
        $due = (int) $room['game']['phaseEndsAt'];
        atv_transition_phase($room, $due);
        $changed = true;
    }
    if ($changed) {
        $room['rev'] = (int) $room['rev'] + 1;
    }
    return $changed;
}

function atv_start_game(array &$room, int $now): void
{
    $level = atv_level((int) $room['levelId']);
    $suitcase = atv_generate_suitcase((int) $room['levelId']);

    $room['status'] = 'playing';
    $room['game'] = [
        'levelId' => (int) $room['levelId'],
        'round' => 0,
        'phase' => 'hint_buy',
        'phaseStartedAt' => $now,
        'phaseEndsAt' => $now + ATV_PHASE_MS,
        'ready' => [],
        'suitcase' => $suitcase,
        'early' => [
            'used' => false,
            'byId' => null,
            'byName' => null,
            'round' => null,
            'fee' => 0,
            'hintCount' => 0,
        ],
        'usedHintSigs' => [],
        'hintSeq' => 0,
        'roundData' => [],
        'auctionHistory' => [],
        'final' => null,
        'settlement' => null,
    ];

    foreach ($room['players'] as $i => $p) {
        $room['players'][$i]['credits'] = ATV_START_CREDIT - (int) $level['entryFee'];
        $room['players'][$i]['known'] = [];
        $room['players'][$i]['qualityCells'] = [];
        $room['players'][$i]['hints'] = [];
        $room['players'][$i]['ready'] = false;
        $room['players'][$i]['stats'] = array_merge(atv_empty_stats(), [
            'entryFee' => (int) $level['entryFee'],
            'totalExpenses' => (int) $level['entryFee'],
        ]);
    }

    atv_start_hint_buy($room, 1, $now);
    $room['rev'] = (int) $room['rev'] + 1;
}

/* -------------------------------------------------------------------------- */
/*  Hành động của người chơi                                                  */
/* -------------------------------------------------------------------------- */

function atv_action_buy_hint(array &$room, string $playerId, string $hintId, ?string $stageKey, int $now): array
{
    $game = &$room['game'];
    if (empty($game) || $game['phase'] !== 'hint_buy') {
        unset($game);
        throw new AtvApiException('Giai đoạn mua gợi ý đã kết thúc.', 409);
    }
    atv_assert_stage($game, $stageKey);
    $level = atv_level((int) $room['levelId']);
    $round = (int) $game['round'];

    $pIdx = atv_player_index($room, $playerId);
    if ($pIdx === null) {
        unset($game);
        throw new AtvApiException('Không tìm thấy người chơi trong phòng.', 403);
    }
    if (isset($game['roundData'][$round]['purchased'][$playerId])) {
        unset($game);
        throw new AtvApiException('Bạn đã mua gợi ý trong vòng này rồi (mỗi vòng tối đa 1 gợi ý).', 409);
    }

    $hint = null;
    foreach (($game['roundData'][$round]['candidates'][$playerId] ?? []) as $candidate) {
        if ($candidate['id'] === $hintId) {
            $hint = $candidate;
            break;
        }
    }
    if ($hint === null) {
        unset($game);
        throw new AtvApiException('Gợi ý này không còn trong danh sách đề xuất của bạn.', 409);
    }
    $price = (int) $level['hintPrice'];
    if ((int) $room['players'][$pIdx]['credits'] < $price) {
        unset($game);
        throw new AtvApiException('Bạn không đủ tín dụng để mua gợi ý này.', 409);
    }

    $room['players'][$pIdx]['credits'] = (int) $room['players'][$pIdx]['credits'] - $price;
    $room['players'][$pIdx]['stats']['hintsCost'] = (int) $room['players'][$pIdx]['stats']['hintsCost'] + $price;
    $game['roundData'][$round]['purchased'][$playerId] = $hintId;
    unset($game);

    atv_add_hint_to_player($room, $playerId, $hint, 'buy', $round, $price, $now);
    $room['rev'] = (int) $room['rev'] + 1;
    return ['ok' => true, 'hint' => atv_preview_hint($hint)];
}

function atv_action_ready(array &$room, string $playerId, ?string $stageKey, int $now): array
{
    $game = &$room['game'];
    if (empty($game) || !in_array($game['phase'], ['hint_buy', 'public', 'auction'], true)) {
        unset($game);
        throw new AtvApiException('Giai đoạn này không thể bấm tiếp tục.', 409);
    }
    atv_assert_stage($game, $stageKey);
    if (!empty($game['early']['used']) && $game['phase'] !== 'hint_buy') {
        unset($game);
        throw new AtvApiException('Đấu giá sớm đã được kích hoạt, ván đấu đang chuyển sang vòng đấu giá vali.', 409);
    }
    if (atv_player_index($room, $playerId) === null) {
        unset($game);
        throw new AtvApiException('Không tìm thấy người chơi trong phòng.', 403);
    }
    $game['ready'][$playerId] = true;

    $allReady = true;
    foreach ($room['players'] as $p) {
        if (empty($game['ready'][$p['id']])) {
            $allReady = false;
            break;
        }
    }
    unset($game);

    if ($allReady) {
        atv_transition_phase($room, $now);
    }
    $room['rev'] = (int) $room['rev'] + 1;
    return ['ok' => true, 'allReady' => $allReady];
}

function atv_action_early(array &$room, string $playerId, ?string $stageKey, int $now): array
{
    $game = &$room['game'];
    if (empty($game) || !in_array($game['phase'], ['public', 'auction'], true) || (int) $game['round'] < 2) {
        unset($game);
        throw new AtvApiException('Đấu giá sớm chỉ mở từ vòng 2, trong giai đoạn phát gợi ý hoặc đấu giá gợi ý.', 409);
    }
    atv_assert_stage($game, $stageKey);
    if (!empty($game['early']['used'])) {
        unset($game);
        throw new AtvApiException('Đấu giá sớm đã được người chơi khác kích hoạt trong ván này.', 409);
    }
    $level = atv_level((int) $room['levelId']);
    $round = (int) $game['round'];
    $pIdx = atv_player_index($room, $playerId);
    if ($pIdx === null) {
        unset($game);
        throw new AtvApiException('Không tìm thấy người chơi trong phòng.', 403);
    }
    $fee = (int) $level['earlyFees'][$round];
    $hintCount = (int) $level['earlyHints'][$round];
    if ((int) $room['players'][$pIdx]['credits'] < $fee) {
        unset($game);
        throw new AtvApiException('Bạn không đủ tín dụng để kích hoạt đấu giá sớm.', 409);
    }

    $triggerName = (string) $room['players'][$pIdx]['name'];
    $room['players'][$pIdx]['credits'] = (int) $room['players'][$pIdx]['credits'] - $fee;
    $room['players'][$pIdx]['stats']['earlyCost'] = (int) $room['players'][$pIdx]['stats']['earlyCost'] + $fee;

    $game['early'] = [
        'used' => true,
        'byId' => $playerId,
        'byName' => $triggerName,
        'round' => $round,
        'fee' => $fee,
        'hintCount' => $hintCount,
    ];
    $game['ready'] = [];

    // Gợi ý riêng tư: càng sớm càng nhiều (vòng 2: 3, vòng 3: 2, vòng 4: 1).
    $extraHints = [];
    for ($i = 0; $i < $hintCount; $i++) {
        $extraHints[] = atv_generate_hint($game);
    }

    // Hiện tại kết thúc sớm (tối đa 2,5 giây) rồi vào thẳng vòng đấu giá vali.
    $game['phaseEndsAt'] = min((int) $game['phaseEndsAt'], $now + ATV_EARLY_CUT_MS);
    unset($game);

    foreach ($extraHints as $hint) {
        atv_add_hint_to_player($room, $playerId, $hint, 'early', $round, 0, $now);
    }

    $room['rev'] = (int) $room['rev'] + 1;
    return [
        'ok' => true,
        'fee' => $fee,
        'hintCount' => $hintCount,
        'round' => $round,
    ];
}

function atv_action_bid_lot(array &$room, string $playerId, string $lotId, ?string $stageKey, int $now): array
{
    $game = &$room['game'];
    if (empty($game) || $game['phase'] !== 'auction') {
        unset($game);
        throw new AtvApiException('Giai đoạn đấu giá gợi ý đã kết thúc.', 409);
    }
    atv_assert_stage($game, $stageKey);
    if (!empty($game['early']['used'])) {
        unset($game);
        throw new AtvApiException('Đấu giá sớm đã được kích hoạt, không thể trả giá gợi ý nữa.', 409);
    }
    $level = atv_level((int) $room['levelId']);
    $round = (int) $game['round'];
    $startPrice = (int) $level['auctionStart'];
    $step = (int) $level['auctionStep'];

    $lotIndex = null;
    foreach (($game['roundData'][$round]['lots'] ?? []) as $i => $lot) {
        if ($lot['id'] === $lotId) {
            $lotIndex = (int) $i;
            break;
        }
    }
    if ($lotIndex === null) {
        unset($game);
        throw new AtvApiException('Gợi ý đấu giá không tồn tại hoặc đã kết thúc.', 404);
    }

    $lot = $game['roundData'][$round]['lots'][$lotIndex];
    if ($lot['leaderId'] === $playerId) {
        unset($game);
        throw new AtvApiException('Bạn đang giữ giá cao nhất cho gợi ý này.', 409);
    }
    $pIdx = atv_player_index($room, $playerId);
    if ($pIdx === null) {
        unset($game);
        throw new AtvApiException('Không tìm thấy người chơi trong phòng.', 403);
    }

    $currentBid = (int) $lot['currentBid'];
    $minNext = $currentBid > 0 ? $currentBid + $step : $startPrice;
    if ((int) $room['players'][$pIdx]['credits'] < $minNext) {
        unset($game);
        throw new AtvApiException('Bạn không đủ tín dụng khả dụng để trả giá ' . number_format($minNext, 0, ',', '.') . '₫.', 409, ['minNext' => $minNext]);
    }

    // Hoàn tiền cho người đang giữ giá trước đó.
    if (!empty($lot['leaderId'])) {
        $prevIdx = atv_player_index($room, (string) $lot['leaderId']);
        if ($prevIdx !== null) {
            $room['players'][$prevIdx]['credits'] = (int) $room['players'][$prevIdx]['credits'] + $currentBid;
            $room['players'][$prevIdx]['stats']['auctionCost'] = max(0, (int) $room['players'][$prevIdx]['stats']['auctionCost'] - $currentBid);
        }
    }

    // Giữ tiền của người trả giá mới.
    $room['players'][$pIdx]['credits'] = (int) $room['players'][$pIdx]['credits'] - $minNext;
    $room['players'][$pIdx]['stats']['auctionCost'] = (int) $room['players'][$pIdx]['stats']['auctionCost'] + $minNext;
    $bidderName = (string) $room['players'][$pIdx]['name'];

    $game['roundData'][$round]['lots'][$lotIndex]['currentBid'] = $minNext;
    $game['roundData'][$round]['lots'][$lotIndex]['leaderId'] = $playerId;
    $game['roundData'][$round]['lots'][$lotIndex]['leaderName'] = $bidderName;
    $game['auctionHistory'][] = [
        'round' => $round,
        'lotId' => $lotId,
        'playerId' => $playerId,
        'name' => $bidderName,
        'amount' => $minNext,
        'at' => $now,
    ];
    if (count($game['auctionHistory']) > 200) {
        $game['auctionHistory'] = array_slice($game['auctionHistory'], -200);
    }

    // Chống "bắn tỉa" ở đấu giá gợi ý: có người trả giá trong 3 giây cuối
    // sẽ cộng thêm 5 giây vào thời gian chờ của giai đoạn, tối đa 3 lần mỗi vòng.
    $remaining = (int) $game['phaseEndsAt'] - $now;
    $extensions = (int) ($game['roundData'][$round]['auctionExtensions'] ?? 0);
    $extended = false;
    if ($remaining > 0 && $remaining <= ATV_ANTI_SNIPE_MS && $extensions < ATV_MAX_EXTENSIONS) {
        $game['phaseEndsAt'] = (int) $game['phaseEndsAt'] + ATV_EXTEND_MS;
        $extensions++;
        $game['roundData'][$round]['auctionExtensions'] = $extensions;
        $extended = true;
    }
    $endsAt = (int) $game['phaseEndsAt'];
    unset($game);

    $room['rev'] = (int) $room['rev'] + 1;
    return [
        'ok' => true,
        'amount' => $minNext,
        'extended' => $extended,
        'endsAt' => $endsAt,
        'extensions' => $extensions,
    ];
}

function atv_parse_amount($raw): int
{
    if (is_int($raw)) {
        $amount = $raw;
    } elseif (is_float($raw) && floor($raw) === $raw) {
        $amount = (int) $raw;
    } elseif (is_string($raw) && preg_match('/^\d{1,12}$/', trim($raw))) {
        $amount = (int) trim($raw);
    } else {
        return 0;
    }
    return max(0, $amount);
}

function atv_action_final_bid(array &$room, string $playerId, $rawAmount, ?string $stageKey, int $now): array
{
    $game = &$room['game'];
    if (empty($game) || $game['phase'] !== 'final') {
        unset($game);
        throw new AtvApiException('Vòng đấu giá vali đã kết thúc.', 409);
    }
    atv_assert_stage($game, $stageKey);
    $pIdx = atv_player_index($room, $playerId);
    if ($pIdx === null) {
        unset($game);
        throw new AtvApiException('Không tìm thấy người chơi trong phòng.', 403);
    }

    $final = &$game['final'];
    if (($final['highestBidderId'] ?? null) === $playerId) {
        unset($final, $game);
        throw new AtvApiException('Bạn đang là người trả giá cao nhất. Hãy chờ người khác vượt giá.', 409);
    }

    $amount = atv_parse_amount($rawAmount);
    $highestBid = (int) $final['highestBid'];
    $increment = (int) $final['increment'];
    $minNext = $highestBid > 0 ? $highestBid + $increment : (int) $final['startPrice'];

    if ($amount <= 0) {
        unset($final, $game);
        throw new AtvApiException('Vui lòng nhập mức giá hợp lệ.', 422, ['minNext' => $minNext]);
    }
    if ($amount < $minNext) {
        unset($final, $game);
        throw new AtvApiException('Giá trả thấp hơn mức tối thiểu hiện tại (' . number_format($minNext, 0, ',', '.') . '₫).', 409, ['minNext' => $minNext]);
    }
    $credits = (int) $room['players'][$pIdx]['credits'];
    if ($amount > $credits) {
        unset($final, $game);
        throw new AtvApiException('Giá trả vượt quá tín dụng khả dụng (' . number_format($credits, 0, ',', '.') . '₫).', 409, ['minNext' => $minNext, 'credits' => $credits]);
    }
    if ($amount > 999999999999) {
        unset($final, $game);
        throw new AtvApiException('Mức giá quá lớn.', 422, ['minNext' => $minNext]);
    }

    $name = (string) $room['players'][$pIdx]['name'];
    $final['seq'] = (int) $final['seq'] + 1;
    $final['highestBid'] = $amount;
    $final['highestBidderId'] = $playerId;
    $final['highestBidderName'] = $name;
    $final['bids'][] = [
        'seq' => (int) $final['seq'],
        'playerId' => $playerId,
        'name' => $name,
        'amount' => $amount,
        'at' => $now,
    ];

    // Chống "bắn tỉa" phút chót: trả giá trong 3 giây cuối → cộng thêm 5 giây, tối đa 3 lần.
    $remaining = (int) $game['phaseEndsAt'] - $now;
    $extended = false;
    if ($remaining > 0 && $remaining <= ATV_ANTI_SNIPE_MS && (int) $final['extensions'] < (int) $final['maxExtensions']) {
        $game['phaseEndsAt'] = (int) $game['phaseEndsAt'] + ATV_EXTEND_MS;
        $final['extensions'] = (int) $final['extensions'] + 1;
        $extended = true;
    }

    $endsAt = (int) $game['phaseEndsAt'];
    $extensions = (int) $final['extensions'];
    unset($final, $game);

    $room['rev'] = (int) $room['rev'] + 1;
    return [
        'ok' => true,
        'amount' => $amount,
        'extended' => $extended,
        'endsAt' => $endsAt,
        'extensions' => $extensions,
    ];
}

/* -------------------------------------------------------------------------- */
/*  Dựng trạng thái trả về cho từng người chơi                                */
/* -------------------------------------------------------------------------- */

function atv_public_hint_log(array $hint, array $knowledge, array $latestHintIds = []): array
{
    $preview = atv_preview_hint($hint);
    [$lo, $hi] = atv_hint_group_range($knowledge, $hint['targetIds'] ?? []);
    $preview['source'] = $hint['source'] ?? 'public';
    $preview['round'] = (int) ($hint['round'] ?? 0);
    $preview['paid'] = (int) ($hint['paid'] ?? 0);
    $preview['acquiredAt'] = (int) ($hint['at'] ?? 0);
    $preview['groupMin'] = (int) $lo;
    $preview['groupMax'] = (int) $hi;
    $preview['latest'] = $latestHintIds !== [] && in_array((string) ($hint['id'] ?? ''), $latestHintIds, true);
    return $preview;
}

function atv_build_state(array $room, string $viewerId, int $now): array
{
    $level = atv_level((int) $room['levelId']);
    $vIdx = atv_player_index($room, $viewerId);
    if ($vIdx === null) {
        throw new AtvApiException('Bạn không còn trong phòng này.', 403);
    }
    $viewer = $room['players'][$vIdx];
    $status = (string) $room['status'];
    $game = $room['game'] ?? null;
    $phase = is_array($game) ? (string) ($game['phase'] ?? '') : '';

    $playersOut = [];
    foreach ($room['players'] as $p) {
        $row = [
            'id' => $p['id'],
            'name' => $p['name'],
            'isHost' => $p['id'] === $room['hostId'],
            'isMe' => $p['id'] === $viewerId,
            'credits' => (int) $p['credits'],
            'online' => ($now - (int) $p['lastSeenAt']) <= ATV_ONLINE_WINDOW_MS,
        ];
        if (is_array($game) && $status === 'playing') {
            $row['ready'] = !empty($game['ready'][$p['id']]);
        }
        $playersOut[] = $row;
    }

    $state = [
        'ok' => true,
        'rev' => (int) $room['rev'],
        'serverNow' => $now,
        'room' => [
            'code' => $room['code'],
            'status' => $status,
            'hostId' => $room['hostId'],
            'levelId' => (int) $room['levelId'],
            'level' => atv_public_level($level),
            'createdAt' => (int) $room['createdAt'],
        ],
        'players' => $playersOut,
        'me' => [
            'id' => $viewer['id'],
            'name' => $viewer['name'],
            'isHost' => $viewer['id'] === $room['hostId'],
            'credits' => (int) $viewer['credits'],
        ],
        'game' => null,
        'finished' => null,
    ];

    if (!is_array($game) || $status === 'lobby') {
        return $state;
    }

    $hintsRaw = $viewer['hints'] ?? [];
    $latestHint = $hintsRaw ? $hintsRaw[array_key_last($hintsRaw)] : null;
    $latestHintId = is_array($latestHint) ? (string) ($latestHint['id'] ?? '') : '';
    $latestHintIds = [];
    $latestSet = [];
    if (is_array($latestHint)) {
        $latestAt = (int) ($latestHint['at'] ?? 0);
        $latestSrc = (string) ($latestHint['source'] ?? '');
        $latestRound = (int) ($latestHint['round'] ?? 0);
        foreach ($hintsRaw as $lh) {
            if ((int) ($lh['at'] ?? 0) === $latestAt
                && (string) ($lh['source'] ?? '') === $latestSrc
                && (int) ($lh['round'] ?? 0) === $latestRound) {
                $latestHintIds[] = (string) ($lh['id'] ?? '');
                foreach (($lh['targetIds'] ?? []) as $ltIdx) {
                    $latestSet[(int) $ltIdx] = true;
                }
            }
        }
    }

    $knowledge = atv_compute_known($room, $viewer, $latestSet);
    $state['me']['knownItems'] = $knowledge['items'];
    $state['me']['estimate'] = $knowledge['estimate'];
    $state['me']['knownCells'] = $knowledge['knownCells'];
    $state['me']['knownCount'] = $knowledge['knownCount'];
    $state['me']['latestHintId'] = $latestHintId;   
    $state['me']['latestHintIds'] = $latestHintIds;
    $state['me']['stats'] = array_merge(atv_empty_stats(), $viewer['stats'] ?? []);

    $hintsOut = [];
    foreach (($viewer['hints'] ?? []) as $hint) {
        $hintsOut[] = atv_public_hint_log($hint, $knowledge, $latestHintIds);
    }
    $state['me']['hints'] = $hintsOut;

    $round = (int) $game['round'];
    $stageKey = atv_stage_key($game);

    // Bàn vali: chỉ gửi những món người xem đã có thông tin (chống xem trước đáp án).
    $catalog = atv_catalog();
    $boardItems = [];
    $boardQualityCells = [];
    foreach ($game['suitcase']['items'] as $it) {
        $idx = (int) $it['idx'];
        $def = $catalog[$it['typeId']];
        $base = [
            'idx' => $idx,
            'row' => (int) $it['row'],
            'col' => (int) $it['col'],
            'w' => (int) $it['w'],
            'h' => (int) $it['h'],
        ];
        if ($phase === 'finished') {
            $base['full'] = true;
            $base['typeId'] = $it['typeId'];
            $base['category'] = $def['category'];
            $base['quality'] = $def['quality'];
            $base['price'] = (int) $it['price'];
            $base['latest'] = false;
            $boardItems[] = $base;
            continue;
        }
        $mask = (int) ($viewer['known'][$idx] ?? 0);
        if ($mask === 0) {
            continue;
        }
        $base['mask'] = $mask;
        $base['latest'] = isset($latestSet[$idx]);
        if ($mask & ATV_ATTR_FULL) {
            $base['full'] = true;
            $base['typeId'] = $it['typeId'];
            $base['category'] = $def['category'];
            $base['quality'] = $def['quality'];
            $base['price'] = (int) $it['price'];
            $boardItems[] = $base;
            continue;
        }
        // Chỉ khi biết đường nét (line) mới lộ khung kích thước w×h của món.
        if ($mask & ATV_ATTR_LINE) {
            if ($mask & ATV_ATTR_CATEGORY) {
                $base['category'] = $def['category'];
            }
            if ($mask & ATV_ATTR_QUALITY) {
                $base['quality'] = $def['quality'];
            }
            $boardItems[] = $base;
        }
    }
    if ($phase !== 'finished') {
        foreach (($viewer['qualityCells'] ?? []) as $qc) {
            $qIdx = (int) ($qc['idx'] ?? -1);
            if (!isset($game['suitcase']['items'][$qIdx])) {
                continue;
            }
            $qMask = (int) ($viewer['known'][$qIdx] ?? 0);
            // Chỉ ẩn ô 1×1 khi đã biết đường nét (line) hoặc đầy đủ thông tin (full).
            if (($qMask & (ATV_ATTR_FULL | ATV_ATTR_LINE)) !== 0) {
                continue;
            }
            if (($qMask & (ATV_ATTR_CATEGORY | ATV_ATTR_QUALITY)) === 0) {
                continue;
            }
            $qDef = $catalog[$game['suitcase']['items'][$qIdx]['typeId']] ?? null;
            if ($qDef === null) {
                continue;
            }
            $cell = [
                'row' => (int) $qc['row'],
                'col' => (int) $qc['col'],
                'latest' => isset($latestSet[$qIdx]),
            ];
            if ($qMask & ATV_ATTR_QUALITY) {
                $cell['quality'] = (string) $qDef['quality'];
            }
            if ($qMask & ATV_ATTR_CATEGORY) {
                $cell['category'] = (string) $qDef['category'];
            }
            $boardQualityCells[] = $cell;
        }
    }

    $early = $game['early'] ?? ['used' => false];
    $earlyUsed = !empty($early['used']);
    $schedule = [];
    foreach ([2, 3, 4] as $r) {
        $schedule[] = [
            'round' => $r,
            'fee' => (int) $level['earlyFees'][$r],
            'hints' => (int) $level['earlyHints'][$r],
            'current' => $r === $round,
        ];
    }
    $canEarlyNow = !$earlyUsed && $round >= 2 && in_array($phase, ['public', 'auction'], true);
    $feeNow = ($round >= 2 && isset($level['earlyFees'][$round])) ? (int) $level['earlyFees'][$round] : null;
    $hintsNow = ($round >= 2 && isset($level['earlyHints'][$round])) ? (int) $level['earlyHints'][$round] : null;

    $readyCount = 0;
    foreach ($room['players'] as $p) {
        if (!empty($game['ready'][$p['id']])) {
            $readyCount++;
        }
    }

    $gs = [
        'round' => $round,
        'phase' => $phase,
        'stageKey' => $stageKey,
        'phaseStartedAt' => (int) $game['phaseStartedAt'],
        'phaseEndsAt' => (int) $game['phaseEndsAt'],
        'early' => [
            'used' => $earlyUsed,
            'byId' => $early['byId'] ?? null,
            'byName' => $early['byName'] ?? null,
            'round' => $early['round'] ?? null,
            'fee' => (int) ($early['fee'] ?? 0),
            'hintCount' => (int) ($early['hintCount'] ?? 0),
            'schedule' => $schedule,
            'available' => $canEarlyNow,
            'feeNow' => $feeNow,
            'hintsNow' => $hintsNow,
            'canAfford' => $canEarlyNow && $feeNow !== null && (int) $viewer['credits'] >= $feeNow,
        ],
        'ready' => [
            'iAmReady' => !empty($game['ready'][$viewerId]),
            'count' => $readyCount,
            'total' => count($room['players']),
            'allReady' => $readyCount >= count($room['players']) && count($room['players']) > 0,
        ],
        'board' => [
            'cols' => ATV_COLS,
            'rows' => ATV_ROWS,
            'items' => $boardItems,
            'qualityCells' => $boardQualityCells,
        ],
        'hintBuy' => null,
        'publicHint' => null,
        'auction' => null,
        'final' => null,
    ];

    if ($phase === 'hint_buy') {
        $rd = $game['roundData'][$round] ?? [];
        $cands = $rd['candidates'][$viewerId] ?? [];
        $bought = isset($rd['purchased'][$viewerId]);
        $gs['hintBuy'] = [
            'price' => (int) $level['hintPrice'],
            'bought' => $bought,
            'boughtHintId' => $bought ? (string) $rd['purchased'][$viewerId] : null,
            'canAfford' => (int) $viewer['credits'] >= (int) $level['hintPrice'],
            'candidates' => array_map('atv_preview_hint', $cands),
        ];
    } elseif ($phase === 'public') {
        $pub = $game['roundData'][$round]['publicHint'] ?? null;
        if (is_array($pub)) {
            $gs['publicHint'] = atv_preview_hint($pub);
        }
    } elseif ($phase === 'auction') {
        $lotsOut = [];
        foreach (($game['roundData'][$round]['lots'] ?? []) as $lot) {
            $minNext = (int) $lot['currentBid'] > 0
                ? (int) $lot['currentBid'] + (int) $level['auctionStep']
                : (int) $level['auctionStart'];
            $isLeader = $lot['leaderId'] === $viewerId;
            $history = [];
            foreach (($game['auctionHistory'] ?? []) as $h) {
                if ((int) $h['round'] === $round && $h['lotId'] === $lot['id']) {
                    $history[] = [
                        'playerId' => $h['playerId'],
                        'name' => $h['name'],
                        'amount' => (int) $h['amount'],
                        'at' => (int) $h['at'],
                    ];
                }
            }
            $history = array_slice($history, -6);
            $lotsOut[] = [
                'id' => $lot['id'],
                'preview' => atv_preview_hint($lot['hint']),
                'currentBid' => (int) $lot['currentBid'],
                'leaderId' => $lot['leaderId'],
                'leaderName' => $lot['leaderName'],
                'isLeader' => $isLeader,
                'minNext' => (int) $minNext,
                'canBid' => !$earlyUsed && !$isLeader && (int) $viewer['credits'] >= $minNext,
                'history' => $history,
            ];
        }
        $gs['auction'] = [
            'start' => (int) $level['auctionStart'],
            'step' => (int) $level['auctionStep'],
            'extensions' => (int) ($game['roundData'][$round]['auctionExtensions'] ?? 0),
            'maxExtensions' => ATV_MAX_EXTENSIONS,
            'lots' => $lotsOut,
        ];
    }

    if (is_array($game['final'] ?? null)) {
        $f = $game['final'];
        $highestBid = (int) $f['highestBid'];
        $minNext = $highestBid > 0 ? $highestBid + (int) $f['increment'] : (int) $f['startPrice'];
        $isLeader = ($f['highestBidderId'] ?? null) === $viewerId;
        $bidsOut = [];
        foreach (($f['bids'] ?? []) as $b) {
            $bidsOut[] = [
                'seq' => (int) $b['seq'],
                'playerId' => $b['playerId'],
                'name' => $b['name'],
                'amount' => (int) $b['amount'],
                'at' => (int) $b['at'],
                'isHighest' => ((int) $b['seq'] === (int) $f['seq']),
                'isMe' => $b['playerId'] === $viewerId,
            ];
        }
        $gs['final'] = [
            'startPrice' => (int) $f['startPrice'],
            'increment' => (int) $f['increment'],
            'highestBid' => $highestBid,
            'highestBidderId' => $f['highestBidderId'] ?? null,
            'highestBidderName' => $f['highestBidderName'] ?? null,
            'minNext' => (int) $minNext,
            'isLeader' => $isLeader,
            'canBid' => $phase === 'final' && !$isLeader && (int) $viewer['credits'] >= $minNext,
            'bids' => $bidsOut,
            'extensions' => (int) $f['extensions'],
            'maxExtensions' => (int) $f['maxExtensions'],
            'startedAt' => (int) $f['startedAt'],
        ];
    }

    $state['game'] = $gs;

    if ($phase === 'finished' && is_array($game['settlement'] ?? null)) {
        $s = $game['settlement'];
        $itemsFull = [];
        foreach ($game['suitcase']['items'] as $it) {
            $def = atv_catalog()[$it['typeId']];
            $itemsFull[] = [
                'idx' => (int) $it['idx'],
                'typeId' => $it['typeId'],
                'name' => $def['name'],
                'category' => $def['category'],
                'quality' => $def['quality'],
                'w' => (int) $it['w'],
                'h' => (int) $it['h'],
                'row' => (int) $it['row'],
                'col' => (int) $it['col'],
                'price' => (int) $it['price'],
            ];
        }
        $settlementOut = [];
        foreach ($s['players'] as $row) {
            $settlementOut[] = array_merge($row, [
                'isMe' => $row['playerId'] === $viewerId,
                'isHost' => $row['playerId'] === $room['hostId'],
            ]);
        }
        $myNet = 0;
        foreach ($settlementOut as $row) {
            if ($row['isMe']) {
                $myNet = (int) $row['net'];
            }
        }
        $state['finished'] = [
            'winnerId' => $s['winnerId'],
            'winnerName' => $s['winnerName'],
            'winningBid' => (int) $s['winningBid'],
            'boxValue' => (int) $s['boxValue'],
            'sold' => (bool) $s['sold'],
            'finishedAt' => (int) $s['finishedAt'],
            'players' => $settlementOut,
            'items' => $itemsFull,
            'myNet' => (int) $myNet,
            'isWinner' => $s['winnerId'] === $viewerId,
        ];
    }

    return $state;
}
