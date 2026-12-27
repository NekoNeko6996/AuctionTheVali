<?php
declare(strict_types=1);

/**
 * Router cho PHP built-in server:
 *   php -S 127.0.0.1:8000 router.php
 *
 * Chặn mọi truy cập trực tiếp vào storage/ (dữ liệu phòng) và lib/ (mã nguồn).
 * Mọi đường dẫn khác (index.php, api.php, assets/...) do built-in server phục vụ như bình thường.
 */

$uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$uriPath = is_string($uriPath) ? rawurldecode($uriPath) : '/';
$uriPath = str_replace('\\', '/', $uriPath);

if (preg_match('#^/(?:storage|lib)(?:/|$)#i', $uriPath) || strpos($uriPath, '..') !== false) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo '403 Forbidden';
    return true;
}

return false;
