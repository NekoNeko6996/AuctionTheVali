/* ==========================================================================
   AuctionTheVali — ứng dụng phía trình duyệt
   - Không dùng framework; toàn bộ luật chơi nằm ở máy chủ (api.php).
   - Trạng thái được đồng bộ bằng polling ngắn + since=rev để tiết kiệm băng thông.
   ========================================================================== */
(function () {
    'use strict';

    var BOOT = window.ATV_BOOT || {};
    var CATS = BOOT.categories || {};
    var QUALS = BOOT.qualities || {};
    var LEVELS = BOOT.levels || [];
    var TIERS = BOOT.tiers || {};
    var ROUNDS = BOOT.rounds || 4;
    var PHASE_MS = BOOT.phaseMs || 15000;
    var FINAL_MS = BOOT.finalMs || 15000;
    var EARLY_CUT_MS = BOOT.earlyCutMs || 2500;
    var ANTI_SNIPE_MS = BOOT.antiSnipeMs || 3000;
    var EXTEND_MS = BOOT.extendMs || 5000;
    var MAX_EXT = BOOT.maxExtensions || 3;
    var MAX_PLAYERS = BOOT.maxPlayers || 4;

    var CATALOG = {};
    (BOOT.catalog || []).forEach(function (it) { CATALOG[it.id] = it; });
    var CATALOG_PRICES = BOOT.catalogPrices || {};

    var LS = { token: 'atv_token_v1', name: 'atv_name_v1', room: 'atv_room_v1' };

    /* ---------------------------------------------------------------------- */
    /*  Tiện ích                                                              */
    /* ---------------------------------------------------------------------- */

    function esc(v) {
        return String(v == null ? '' : v)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function num(v) {
        var n = Number(v);
        return isFinite(n) ? n : 0;
    }

    function fmtVnd(v) {
        var n = Math.round(num(v));
        var neg = n < 0;
        var s = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
        return (neg ? '−' : '') + s + '₫';
    }

    function fmtVndSigned(v) {
        var n = Math.round(num(v));
        if (n > 0) return '+' + fmtVnd(n);
        return fmtVnd(n);
    }

    function fmtRangeVnd(a, b) {
        var x = Math.round(num(a)), y = Math.round(num(b));
        return x === y ? fmtVnd(x) : fmtVnd(x) + ' – ' + fmtVnd(y);
    }

    function fmtRangeShort(a, b) {
        var x = Math.round(num(a)), y = Math.round(num(b));
        if (x === y) return fmtShort(x);
        var sx = fmtShort(x), sy = fmtShort(y);
        if (sx !== sy) return sx + '–' + sy;
        // Hai đầu khác nhau nhưng làm tròn ngắn bị trùng (vd 1,15Tr và 1,24Tr đều thành 1,2Tr):
        // dùng thêm chữ số thập phân để không hiện khoảng "1,2Tr–1,2Tr".
        sx = fmtShortMore(x); sy = fmtShortMore(y);
        if (sx !== sy) return sx + '–' + sy;
        return fmtVnd(x) + '–' + fmtVnd(y);
    }

    function fmtShortMore(v) {
        var n = Math.abs(Math.round(num(v)));
        var sign = num(v) < 0 ? '−' : '';
        function dec(x, digits) {
            var p = Math.pow(10, digits);
            return String(Math.round(x * p) / p).replace('.', ',');
        }
        if (n >= 1000000000) return sign + dec(n / 1000000000, 2) + 'T';
        if (n >= 1000000) return sign + dec(n / 1000000, 2) + 'Tr';
        if (n >= 1000) return sign + dec(n / 1000, 1) + 'K';
        return sign + String(n);
    }

    function fmtShort(v) {
        var n = Math.abs(Math.round(num(v)));
        var sign = num(v) < 0 ? '−' : '';
        function dec(x) {
            var r = Math.round(x * 10) / 10;
            return String(r).replace('.', ',');
        }
        if (n >= 1000000000) return sign + dec(n / 1000000000) + 'T';
        if (n >= 1000000) return sign + dec(n / 1000000) + 'Tr';
        if (n >= 1000) return sign + Math.round(n / 1000) + 'K';
        return sign + String(n);
    }

    function pad2(n) { return (n < 10 ? '0' : '') + n; }

    function clockAt(ms) {
        var d = new Date(ms);
        return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
    }

    function digitsOnly(v) { return String(v == null ? '' : v).replace(/[^0-9]/g, ''); }

    function groupDigits(d) {
        return String(d || '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    }

    function stars(n) {
        var k = Math.max(1, Math.min(5, Math.round(num(n))));
        var s = '';
        for (var i = 0; i < k; i++) s += '★';
        return s;
    }

    function initialOf(name) {
        var s = String(name || '?').trim();
        return s ? s.charAt(0).toUpperCase() : '?';
    }

    function avatarClass(id) {
        var m = /^p(\d+)$/.exec(String(id || ''));
        var idx = m ? ((parseInt(m[1], 10) - 1) % 5) + 1 : 1;
        return 'av-' + idx;
    }

    function pName(p) {
        return p && p.name ? p.name : 'Người chơi';
    }

    function tierStyle(tier) {
        var t = TIERS[String(tier)] || TIERS[1] || { color: '#e8bd6c' };
        return '--tier-color:' + esc(t.color) + ';';
    }

    function catColor(key) {
        return (CATS[key] && CATS[key].color) || '#e8bd6c';
    }
    function catName(key) {
        return (CATS[key] && CATS[key].name) || 'Không rõ';
    }
    function qualName(key) {
        return (QUALS[key] && QUALS[key].name) || 'Không rõ';
    }
    function qualColor(key) {
        return (QUALS[key] && QUALS[key].color) || '#e8bd6c';
    }

    function hintSourceLabel(src) {
        switch (src) {
            case 'public': return 'Chung';
            case 'buy': return 'Đã mua';
            case 'auction': return 'Thắng ĐG';
            case 'early': return 'Sớm';
            default: return 'Gợi ý';
        }
    }

    function phaseLabel(phase) {
        switch (phase) {
            case 'hint_buy': return 'Mua gợi ý';
            case 'public': return 'Gợi ý chung';
            case 'auction': return 'Đấu giá gợi ý';
            case 'final': return 'Đấu giá vali';
            case 'finished': return 'Kết thúc';
            default: return '';
        }
    }

    /* ---------------------------------------------------------------------- */
    /*  Biểu tượng nét vẽ (inline SVG)                                        */
    /* ---------------------------------------------------------------------- */

    var ICONS = {
        /* 35 món đồ */
        apple: '<path d="M16 10c-2.5-2.5-8-2-9 3 0 4.5 2.5 9 5 11 1.5 1.2 3 .5 4 0 1 .5 2.5 1.2 4 0 2.5-2 5-6.5 5-11-1-5-6.5-5.5-9-3Z"/><path d="M16 10c0-2.5 1.5-4.5 4-5"/><path d="M17.5 6.5c2.5-2 5-1.5 6 .5-2 .8-4.5.7-6-.5Z"/>',
        bread: '<path d="M6 19c0-5 4-8.5 10-8.5S26 14 26 19c0 2-1.5 3.2-3.5 3.2h-13C7.5 22.2 6 21 6 19Z"/><path d="M10 15.5c1-1.4 2.3-2.3 3.8-2.8M15 16c1-1.4 2.3-2.3 3.8-2.8M20 16.5c.7-1 1.6-1.8 2.8-2.2"/>',
        milk: '<path d="M11 4h10l2 5v17a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V9l2-5Z"/><path d="M9 10h14M9 16h14"/><path d="M13 4l-2 5M19 4l2 5"/>',
        cookie: '<circle cx="16" cy="16" r="11"/><circle cx="12" cy="13" r="1.3" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="20" cy="19" r="1.3" fill="currentColor" stroke="none"/><circle cx="13" cy="20" r="1.1" fill="currentColor" stroke="none"/><path d="M17 7a3 3 0 0 1 3-2"/>',
        bubbletea: '<path d="M10 12h12l-1.6 15H11.6L10 12Z"/><path d="M9 9h14l-1 3H10L9 9Z"/><path d="M18 9l3-6"/><path d="M10.5 23h11"/><circle cx="13" cy="24" r=".9" fill="currentColor" stroke="none"/><circle cx="16" cy="24" r=".9" fill="currentColor" stroke="none"/><circle cx="19" cy="24" r=".9" fill="currentColor" stroke="none"/>',
        hotpot: '<path d="M5 15h22c0 6-4.5 10-11 10S5 21 5 15Z"/><path d="M3 15h26"/><path d="M9 11c0-2 2-2 2-4M14 10c0-2 2-2 2-4M19 11c0-2 2-2 2-4"/><path d="M11 25l-1 3M21 25l1 3"/>',
        birdsnest: '<path d="M6 18c0 4 4.5 7 10 7s10-3 10-7c0-2-2-3-4-3H10c-2 0-4 1-4 3Z"/><path d="M7 19c2 1.5 5.5 2.5 9 2.5s7-1 9-2.5"/><path d="M10 15c1-3 3.5-5 6-5s5 2 6 5"/><path d="M16 10c-1-1.5-3-2-5-1.5M16 10c1-1.5 3-2 5-1.5"/>',
        tissue: '<path d="M4 17l3-5h18l3 5v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6Z"/><path d="M4 18h24"/><path d="M12 12c-1-3 1-5 3-7 2 2 3 4 2 7"/>',
        pump: '<rect x="10" y="12" width="12" height="16" rx="3"/><path d="M13 12V8h6v4"/><path d="M16 8V5h5l2 2"/><path d="M13 17h6"/>',
        detergent: '<path d="M11 4h10v4h-3v3l3 4v11a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V15l3-4V8h-1V4Z"/><path d="M9 17h14"/><rect x="12" y="20" width="8" height="3" rx="1"/>',
        cosmetics: '<rect x="5" y="13" width="9" height="13" rx="2"/><path d="M7 13V9h5v4M8 7h3"/><rect x="17" y="17" width="10" height="9" rx="2"/><path d="M17 21h10M20 17V14h4v3"/>',
        thermos: '<rect x="10" y="9" width="12" height="20" rx="3"/><path d="M11 9V6h10v3"/><path d="M13 3h6v3h-6z"/><path d="M10 15h12"/>',
        perfume: '<rect x="9" y="13" width="14" height="14" rx="3"/><path d="M13 13V9h6v4"/><rect x="14" y="4" width="4" height="5" rx="1"/><path d="M22 5l3-1M22 8h3"/>',
        airpurifier: '<rect x="8" y="4" width="16" height="24" rx="3"/><circle cx="16" cy="15" r="4"/><path d="M12 24h8M11 8h10"/><path d="M12 19c-2 1-3 2-3 3M20 19c2 1 3 2 3 3"/>',
        socks: '<path d="M11 4h7v11c0 2 2 3 4 4 3 1.5 4 4 1.5 6.5-2 2-5 1.5-8-.5L8 20c-1.5-1-1.5-3 .5-4.5L11 13V4Z"/><path d="M11 8h7"/>',
        cap: '<path d="M5 20c0-7 5-12 11-12s10 4 10 10v2H5Z"/><path d="M4 20h24a3 3 0 0 1-3 3H8a4 4 0 0 1-4-3Z"/><path d="M16 8v10"/>',
        tshirt: '<path d="M11 6l-6 4 3 4 3-2v13h10V12l3 2 3-4-6-4c-1 2-2 3-5 3s-4-1-5-3Z"/>',
        shirt: '<path d="M11 5l-6 4 3 4 3-2v15h10V11l3 2 3-4-6-4-2 2-2 3-2-3-2-2Z"/><path d="M14 9h4M16 12v14"/>',
        dress: '<path d="M12 5l-2 3 2 5h8l2-5-2-3-4 2-4-2Z"/><path d="M12 13L8 27h16l-4-14"/><path d="M10 19c4 1.5 8 1.5 12 0"/>',
        coat: '<path d="M11 5L6 9v18h6V13l4-4 4 4v14h6V9l-5-4-5 3-5-3Z"/><path d="M12 13v6M20 13v6"/><path d="M16 9v18"/>',
        handbag: '<path d="M6 12h20l2 16H4l2-16Z"/><path d="M11 12V9a5 5 0 0 1 10 0v3"/><path d="M6 17h20"/><circle cx="16" cy="20" r="2"/>',
        headphones: '<path d="M6 18v-2a10 10 0 0 1 20 0v2"/><rect x="4" y="16" width="6" height="11" rx="3"/><rect x="22" y="16" width="6" height="11" rx="3"/>',
        powerbank: '<rect x="9" y="6" width="14" height="22" rx="3"/><path d="M16 11l-3 6h4l-2 6"/><path d="M13 6V4h6v2"/>',
        mouse: '<path d="M9 16c0-5 3-8 7-8s7 3 7 8-3 10-7 10-7-5-7-10Z"/><path d="M16 8v7M9 15h14"/>',
        phone: '<rect x="9" y="3" width="14" height="26" rx="3"/><path d="M13 6h6M14 25h4"/><circle cx="16" cy="21" r=".7" fill="currentColor" stroke="none"/>',
        camera: '<rect x="4" y="10" width="24" height="17" rx="3"/><path d="M9 10l2-4h10l2 4"/><circle cx="16" cy="18.5" r="5"/><circle cx="24" cy="14" r="1.1" fill="currentColor" stroke="none"/>',
        laptop: '<rect x="6" y="5" width="20" height="14" rx="2"/><path d="M3 24h26l-2 3H5l-2-3Z"/>',
        vr: '<path d="M5 10h22a2 2 0 0 1 2 2v7a4 4 0 0 1-4 4h-4l-5-3-5 3H7a4 4 0 0 1-4-4v-7a2 2 0 0 1 2-2Z"/><circle cx="11" cy="16.5" r="2"/><circle cx="21" cy="16.5" r="2"/>',
        bulb: '<path d="M9 18a8 8 0 1 1 14 0c-1.5 2-2 3-2 5h-10c0-2-.5-3-2-5Z"/><path d="M12 26h8"/><path d="M16 13v5M14 14l2-1 2 1"/>',
        speaker: '<rect x="7" y="3" width="18" height="26" rx="3"/><circle cx="16" cy="11" r="3"/><circle cx="16" cy="21" r="4"/>',
        robotvac: '<circle cx="16" cy="18" r="10"/><circle cx="16" cy="18" r="5"/><path d="M16 8v3M26 18h-3"/><rect x="13" y="3" width="6" height="4" rx="1"/>',
        fryer: '<rect x="8" y="5" width="16" height="22" rx="4"/><path d="M8 18h16"/><rect x="12" y="19" width="8" height="4" rx="1.5"/><circle cx="16" cy="11" r="2"/><path d="M11 28h10"/>',
        console: '<path d="M9 11h14a6 6 0 0 1 6 6l-1 5a3 3 0 0 1-5 1.5L20 21h-8l-3 2.5A3 3 0 0 1 4 22l-1-5a6 6 0 0 1 6-6Z"/><path d="M10 15v4M8 17h4"/><circle cx="21" cy="16" r="1" fill="currentColor" stroke="none"/><circle cx="23.5" cy="18.5" r="1" fill="currentColor" stroke="none"/>',
        tv: '<rect x="4" y="6" width="24" height="16" rx="2.5"/><path d="M12 26h8M16 22v4"/>',
        boombox: '<rect x="3" y="12" width="26" height="14" rx="3"/><circle cx="10" cy="19" r="3.5"/><circle cx="22" cy="19" r="3.5"/><path d="M9 12V8h14v4M14 17h4M14 21h4"/>',

        /* chủng loại */
        'cat-food': '<path d="M5 16h22a11 11 0 0 1-22 0Z"/><path d="M3 16h26"/><path d="M9 11c0-2 2-2 2-4M15 10c0-2 2-2 2-4M21 11c0-2 2-2 2-4"/>',
        'cat-daily': '<path d="M7 11h18l-2 16H9L7 11Z"/><path d="M12 11V8a4 4 0 0 1 8 0v3"/>',
        'cat-clothes': '<path d="M16 9a3 3 0 1 1 3 3c-1 .8-2 1.2-3 2"/><path d="M16 14L4 24h24L16 14Z"/>',
        'cat-tech': '<rect x="9" y="9" width="14" height="14" rx="2"/><path d="M13 5v4M19 5v4M13 23v4M19 23v4M5 13h4M5 19h4M23 13h4M23 19h4"/>',
        'cat-device': '<rect x="4" y="6" width="24" height="16" rx="2.5"/><path d="M12 26h8M16 22v4"/>',

        /* giao diện */
        copy: '<rect x="11" y="11" width="16" height="16" rx="3"/><path d="M7 21V7a3 3 0 0 1 3-3h10"/>',
        check: '<path d="M6 17l6 6L26 9"/>',
        link: '<path d="M13 19l6-6"/><path d="M10 14l-2 2a5 5 0 0 0 7 7l2-2"/><path d="M22 18l2-2a5 5 0 0 0-7-7l-2 2"/>',
        bolt: '<path d="M18 3L7 17h8l-1 12 11-14h-8l1-12Z"/>',
        coin: '<circle cx="16" cy="16" r="12"/><path d="M11 11l5 5 5-5M16 16v9M11 18h10M11 22h10"/>',
        clock: '<circle cx="16" cy="16" r="12"/><path d="M16 9v7l5 3"/>',
        users: '<circle cx="12" cy="11" r="4"/><path d="M4 27c0-4.5 3.5-7 8-7s8 2.5 8 7"/><circle cx="23" cy="12" r="3"/><path d="M22 19c3.5 0 6 2.2 6 6"/>',
        crown: '<path d="M4 22L6 9l6 6 4-9 4 9 6-6 2 13H4Z"/><path d="M5 26h22"/>',
        play: '<path d="M9 5l16 11L9 27V5Z"/>',
        logout: '<path d="M13 4H6a2 2 0 0 0-2 2v20a2 2 0 0 0 2 2h7"/><path d="M20 9l7 7-7 7M27 16H11"/>',
        kick: '<circle cx="16" cy="12" r="4"/><path d="M8 27c0-4.5 3.5-7 8-7s8 2.5 8 7"/><path d="M6 6l20 20"/>',
        info: '<circle cx="16" cy="16" r="12"/><path d="M16 14v8M16 10v.5"/>',
        warn: '<path d="M16 4L3 27h26L16 4Z"/><path d="M16 12v7M16 23v.5"/>',
        spark: '<path d="M16 3l3 9 9 3-9 3-3 9-3-9-9-3 9-3 3-9Z"/><path d="M26 4v5M23.5 6.5h5"/>',
        shield: '<path d="M16 3l11 4v9c0 7-5 11-11 13C10 27 5 23 5 16V7l11-4Z"/><path d="M11 16l4 4 6-7"/>',
        tag: '<path d="M4 4h11l13 13-11 11L4 15V4Z"/><circle cx="10" cy="10" r="1.6"/>',
        bag: '<path d="M6 11h20l-2 18H8L6 11Z"/><path d="M12 11V8a4 4 0 0 1 8 0v3"/>',
        help: '<circle cx="16" cy="16" r="12"/><path d="M12 12a4 4 0 1 1 6 3.5c-1.5.8-2 1.5-2 3M16 23v.5"/>',
        send: '<path d="M4 16L28 4l-6 24-6-10-12-2Z"/><path d="M16 18L28 4"/>'
    };

    function icon(id, cls) {
        var body = ICONS[id] || ICONS.help;
        return '<svg class="' + (cls || '') + '" viewBox="0 0 32 32" aria-hidden="true" focusable="false">' + body + '</svg>';
    }

    /* ---------------------------------------------------------------------- */
    /*  Trạng thái ứng dụng                                                  */
    /* ---------------------------------------------------------------------- */

    var viewRoot = document.getElementById('viewRoot');
    var toastStack = document.getElementById('toastStack');
    var netBanner = document.getElementById('netBanner');
    var netBannerText = document.getElementById('netBannerText');

    var token = '';
    var state = null;            // trạng thái đầy đủ gần nhất
    var roomCode = '';           // mã phòng đang ở
    var offset = 0;              // serverNow - đồng hồ máy
    var pollTimer = null;
    var polling = false;
    var pollQueued = false;
    var pollFails = 0;
    var lastExpireKey = '';
    var confirmCb = null;
    var lastFocusId = '';
    var lastBidFocus = null;
    var busy = false;

    var ui = {
        name: '',
        levelId: 1,
        joinCode: '',
        landingError: '',
        landingBusy: false,
        bidDraft: '',
        bidDraftFor: '',         // "round|highestBid|minNext" để biết khi nào cần đặt lại
        rulesReady: false,
        topActions: true,
        lastPanelKey: '',
        pulseHintId: '',
        lastLatestHintId: '',
        pulseTimer: null,
        shellMode: '',
        slotHtml: {},
        shellMode: '',
        slotHtml: {},
        infoOpen: false
    };

    var boardCellMap = {};
    var tipEl = null;
    var tipActiveEl = null;
    var cellModalEl = null;

    // Kiểm tra tên field kích thước và cách tính giá theo sảnh trong CATALOG / renderCatalog của app.js nếu khác.
    function getItemSize(cat) {
        if (!cat) return null;
        var w = num(cat.w || cat.width);
        var h = num(cat.h || cat.height);
        return (w > 0 && h > 0) ? { w: w, h: h } : null;
    }

    function getItemPrice(typeId, exactPrice) {
        if (exactPrice !== undefined && exactPrice !== null && num(exactPrice) > 0) {
            return num(exactPrice);
        }
        var g = state && state.game ? state.game : null;
        if (g && g.prices && g.prices[typeId] !== undefined) {
            return num(g.prices[typeId]);
        }
        var cat = CATALOG[typeId];
        if (cat && cat.price !== undefined && num(cat.price) > 0) {
            return num(cat.price);
        }
        return null;
    }

    function registerBoardCell(key, data) {
        boardCellMap[key] = data;
        return key;
    }

    function resolveCellMeta(raw) {
        var g = state && state.game ? state.game : null;
        var isFinished = !!(g && g.phase === 'finished');
        var known = (!isFinished && state && state.me && state.me.knownItems) ? state.me.knownItems : [];
        var matched = null;

        for (var i = 0; i < known.length; i++) {
            var item = known[i];
            if (raw.idx !== undefined && raw.idx !== null) {
                if (item.idx !== undefined && item.idx !== null && num(item.idx) === num(raw.idx)) {
                    matched = item;
                    break;
                }
            } else if (num(item.row) === num(raw.row) && num(item.col) === num(raw.col)) {
                matched = item;
                break;
            }
        }

        var full = !!raw.full;
        var hasLine = full || !!raw.hasLine;
        return {
            idx: (raw.idx !== undefined && raw.idx !== null) ? num(raw.idx) : (matched && matched.idx !== undefined ? num(matched.idx) : null),
            full: full,
            hasLine: hasLine,
            typeId: raw.typeId || (full && matched ? matched.typeId : ''),
            category: raw.category || (matched ? matched.category : '') || '',
            quality: raw.quality || (matched ? matched.quality : '') || '',
            row: num(raw.row),
            col: num(raw.col),
            w: hasLine ? num(raw.w || (matched ? matched.w : 0)) : 0,
            h: hasLine ? num(raw.h || (matched ? matched.h : 0)) : 0,
            price: raw.price !== undefined ? num(raw.price) : (matched && matched.price !== undefined ? num(matched.price) : null),
            min: (matched && matched.min !== undefined) ? num(matched.min) : null,
            max: (matched && matched.max !== undefined) ? num(matched.max) : null
        };
    }

    function accentColorForMeta(meta) {
        if (meta.quality) return qualColor(meta.quality);
        if (meta.category) return catColor(meta.category);
        return '#e8bd6c';
    }

    function cellHeading(meta) {
        if (meta.full && meta.typeId && CATALOG[meta.typeId]) return CATALOG[meta.typeId].name;
        if (meta.category) return 'Món ' + catName(meta.category);
        if (meta.hasLine) return 'Đường nét ' + meta.w + '×' + meta.h;
        if (meta.quality) return 'Món phẩm chất ' + qualName(meta.quality);
        return 'Vật phẩm chưa rõ';
    }

    function cellIconHtml(meta, cls) {
        if (meta.full && meta.typeId && CATALOG[meta.typeId]) {
            var cat = CATALOG[meta.typeId];
            return '<span class="' + cls + ' q-' + esc(cat.quality || meta.quality) + '">' + icon(cat.icon) + '</span>';
        }
        if (meta.category && !meta.quality) {
            return '<span class="' + cls + ' cat-ico" style="--kc:' + esc(catColor(meta.category)) + '">' + icon('cat-' + meta.category) + '</span>';
        }
        if (meta.category) {
            return '<span class="' + cls + ' q-' + esc(meta.quality) + '">' + icon('cat-' + meta.category) + '</span>';
        }
        if (meta.hasLine) {
            return '<span class="' + cls + ' line-ico">' + esc(meta.w + '×' + meta.h) + '</span>';
        }
        return '<span class="' + cls + ' qual-cell" style="--kc:' + esc(qualColor(meta.quality)) + '">1×1</span>';
    }

    function ensureBoardTooltip() {
        if (tipEl && tipEl.isConnected) return tipEl;
        tipEl = document.createElement('div');
        tipEl.id = 'boardTooltip';
        tipEl.className = 'board-tooltip';
        tipEl.setAttribute('role', 'tooltip');
        tipEl.setAttribute('aria-hidden', 'true');
        document.body.appendChild(tipEl);
        return tipEl;
    }

    function buildTooltipHtml(meta) {
        var pills = [];
        if (meta.quality) {
            pills.push('<span class="cat-pill" style="--pc:' + esc(qualColor(meta.quality)) + '">' + esc(qualName(meta.quality)) + '</span>');
        }
        if (meta.category) {
            pills.push('<span class="cat-pill" style="--pc:' + esc(catColor(meta.category)) + '">' + esc(catName(meta.category)) + '</span>');
        }

        var rows = [];
        if (meta.full && meta.price !== null) {
            rows.push('<dt>Giá</dt><dd class="tt-price">' + esc(fmtVnd(meta.price)) + '</dd>');
        } else if (meta.min !== null && meta.max !== null) {
            rows.push('<dt>Ước tính</dt><dd class="tt-price">' + esc(fmtRangeVnd(meta.min, meta.max)) + '</dd>');
        }
        rows.push('<dt>Kích thước</dt><dd>' + esc(meta.hasLine ? (meta.w + '×' + meta.h) : 'Chưa rõ (ô 1×1)') + '</dd>');
        rows.push('<dt>Vị trí</dt><dd>Ô (' + (meta.row + 1) + ',' + (meta.col + 1) + ')</dd>');

        return '<div class="tt-head">' +
            cellIconHtml(meta, 'known-ico tt-ico') +
            '<div class="tt-title-wrap">' +
            '<div class="tt-title">' + esc(cellHeading(meta)) + '</div>' +
            (pills.length ? '<div class="tt-pills">' + pills.join('') + '</div>' : '') +
            '</div>' +
            '</div>' +
            '<dl class="tt-grid">' + rows.join('') + '</dl>' +
            '<div class="tt-foot">' + (meta.full ? 'Nhấn để xem chi tiết vật phẩm' : 'Nhấn để xem vật phẩm khớp') + '</div>';
    }

    function positionBoardTooltip(clientX, clientY, anchorEl) {
        if (!tipEl || !tipEl.classList.contains('is-open')) return;
        var vw = window.innerWidth;
        var vh = window.innerHeight;
        var rect = tipEl.getBoundingClientRect();
        var pad = 10;
        var gap = 14;
        var left, top;

        if (typeof clientX === 'number' && typeof clientY === 'number') {
            left = clientX + gap;
            top = clientY + gap;
            if (left + rect.width > vw - pad) left = clientX - rect.width - gap;
            if (top + rect.height > vh - pad) top = clientY - rect.height - gap;
        } else if (anchorEl) {
            var ar = anchorEl.getBoundingClientRect();
            left = ar.left + (ar.width - rect.width) / 2;
            top = ar.top - rect.height - 10;
            if (top < pad) top = ar.bottom + 10;
        } else {
            return;
        }

        left = Math.max(pad, Math.min(left, vw - rect.width - pad));
        top = Math.max(pad, Math.min(top, vh - rect.height - pad));
        tipEl.style.left = Math.round(left) + 'px';
        tipEl.style.top = Math.round(top) + 'px';
    }

    function showBoardTooltip(el, clientX, clientY) {
        if (!el) return;
        var key = el.getAttribute('data-cell-key');
        var raw = key ? boardCellMap[key] : null;
        if (!raw) {
            hideBoardTooltip();
            return;
        }
        var meta = resolveCellMeta(raw);
        var tip = ensureBoardTooltip();
        tip.style.setProperty('--tt-accent', accentColorForMeta(meta));
        tip.innerHTML = buildTooltipHtml(meta);
        tip.classList.add('is-open');
        tip.setAttribute('aria-hidden', 'false');
        tipActiveEl = el;
        positionBoardTooltip(clientX, clientY, el);
    }

    function hideBoardTooltip() {
        if (tipEl) {
            tipEl.classList.remove('is-open');
            tipEl.setAttribute('aria-hidden', 'true');
        }
        tipActiveEl = null;
    }

    function refreshBoardTooltip() {
        if (!tipActiveEl) return;
        if (!tipActiveEl.isConnected) {
            hideBoardTooltip();
            return;
        }
        var key = tipActiveEl.getAttribute('data-cell-key');
        var raw = key ? boardCellMap[key] : null;
        if (!raw || !tipEl || !tipEl.classList.contains('is-open')) {
            hideBoardTooltip();
            return;
        }
        var meta = resolveCellMeta(raw);
        tipEl.style.setProperty('--tt-accent', accentColorForMeta(meta));
        tipEl.innerHTML = buildTooltipHtml(meta);
    }

    function getMatchingCatalogItems(meta) {
        if (meta.full && meta.typeId && CATALOG[meta.typeId]) {
            var exactCat = CATALOG[meta.typeId];
            var exactSize = getItemSize(exactCat);
            return [{
                id: meta.typeId,
                cat: exactCat,
                w: meta.w || (exactSize ? exactSize.w : 0),
                h: meta.h || (exactSize ? exactSize.h : 0),
                price: getItemPrice(meta.typeId, meta.price),
                takenAt: null
            }];
        }

        var takenMap = {};
        var g = state && state.game ? state.game : null;
        var isFinished = !!(g && g.phase === 'finished');
        var known = (!isFinished && state && state.me && state.me.knownItems) ? state.me.knownItems : [];
        for (var i = 0; i < known.length; i++) {
            var k = known[i];
            if (!k.full || !k.typeId) continue;
            if (meta.idx !== null && k.idx !== undefined && num(k.idx) === meta.idx) continue;
            takenMap[k.typeId] = { row: num(k.row) + 1, col: num(k.col) + 1 };
        }

        var out = [];
        var ids = Object.keys(CATALOG);
        for (var j = 0; j < ids.length; j++) {
            var id = ids[j];
            var cat = CATALOG[id];
            if (!cat) continue;
            if (meta.category && cat.category !== meta.category) continue;
            if (meta.quality && cat.quality !== meta.quality) continue;

            var sz = getItemSize(cat);
            if (meta.hasLine && sz) {
                var sameSize = (sz.w === meta.w && sz.h === meta.h) || (sz.w === meta.h && sz.h === meta.w);
                if (!sameSize) continue;
            }
            out.push({
                id: id,
                cat: cat,
                w: sz ? sz.w : 0,
                h: sz ? sz.h : 0,
                price: getItemPrice(id, null),
                takenAt: takenMap[id] || null
            });
        }

        out.sort(function (a, b) {
            if (!!a.takenAt !== !!b.takenAt) return a.takenAt ? 1 : -1;
            if (a.price !== null && b.price !== null && a.price !== b.price) return a.price - b.price;
            return String(a.cat.name || '').localeCompare(String(b.cat.name || ''), 'vi');
        });
        return out;
    }

    function ensureCellMatchModal() {
        if (cellModalEl && cellModalEl.isConnected) return cellModalEl;
        cellModalEl = document.createElement('div');
        cellModalEl.id = 'cellMatchModal';
        cellModalEl.className = 'modal fade';
        cellModalEl.tabIndex = -1;
        cellModalEl.setAttribute('aria-labelledby', 'cellMatchTitle');
        cellModalEl.setAttribute('aria-hidden', 'true');
        cellModalEl.innerHTML =
            '<div class="modal-dialog modal-dialog-centered modal-dialog-scrollable modal-lg">' +
            '<div class="modal-content atv-modal">' +
            '<div class="modal-header">' +
            '<h5 class="modal-title" id="cellMatchTitle"></h5>' +
            '<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Đóng"></button>' +
            '</div>' +
            '<div class="modal-body" id="cellMatchBody"></div>' +
            '<div class="modal-footer">' +
            '<button type="button" class="btn-atv-ghost btn-sm-atv" data-bs-dismiss="modal">Đóng</button>' +
            '</div>' +
            '</div>' +
            '</div>';
        document.body.appendChild(cellModalEl);
        return cellModalEl;
    }

    function openCellMatchModal(key) {
        var raw = key ? boardCellMap[key] : null;
        if (!raw) return;
        var meta = resolveCellMeta(raw);
        var items = getMatchingCatalogItems(meta);
        var takenCount = items.filter(function (x) { return !!x.takenAt; }).length;
        var remainCount = items.length - takenCount;

        var modal = ensureCellMatchModal();
        var titleEl = document.getElementById('cellMatchTitle');
        var bodyEl = document.getElementById('cellMatchBody');
        if (titleEl) {
            titleEl.textContent = meta.full ? cellHeading(meta) : ('Vật phẩm khớp — ' + cellHeading(meta));
        }

        var chips = [];
        chips.push('<span class="badge-atv dim">Ô (' + (meta.row + 1) + ',' + (meta.col + 1) + ')</span>');
        chips.push('<span class="badge-atv dim">' + esc(meta.hasLine ? ('Kích thước ' + meta.w + '×' + meta.h) : 'Chưa rõ kích thước') + '</span>');
        if (meta.category) {
            chips.push('<span class="cat-pill" style="--pc:' + esc(catColor(meta.category)) + '">' + esc(catName(meta.category)) + '</span>');
        }
        if (meta.quality) {
            chips.push('<span class="cat-pill" style="--pc:' + esc(qualColor(meta.quality)) + '">' + esc(qualName(meta.quality)) + '</span>');
        }
        if (meta.full && meta.price !== null) {
            chips.push('<span class="badge-atv">' + esc(fmtVnd(meta.price)) + '</span>');
        } else if (meta.min !== null && meta.max !== null) {
            chips.push('<span class="badge-atv">Ước tính: ' + esc(fmtRangeVnd(meta.min, meta.max)) + '</span>');
        }

        var countText = meta.full
            ? 'Đã biết <b>chính xác</b> vật phẩm'
            : (takenCount > 0
                ? 'Khớp <b>' + items.length + '</b> vật phẩm (<b>' + remainCount + '</b> chưa lộ)'
                : 'Khớp <b>' + items.length + '</b> vật phẩm');

        var hasPrices = items.some(function (x) { return x.price !== null; });
        var rowsHtml = items.map(function (entry) {
            var c = entry.cat;
            var dim = (entry.w && entry.h) ? (entry.w + '×' + entry.h + ' <small>(' + (entry.w * entry.h) + ' ô)</small>') : '—';
            var takenTag = entry.takenAt
                ? ' <span class="badge-atv dim match-taken-tag">Đã lộ ô (' + entry.takenAt.row + ',' + entry.takenAt.col + ')</span>'
                : '';
            return '<tr class="' + (entry.takenAt ? 'match-row-taken' : '') + '">' +
                '<td><div class="cat-item-cell">' +
                '<span class="cat-item-ico q-' + esc(c.quality) + '">' + icon(c.icon) + '</span>' +
                '<span class="cat-item-name">' + esc(c.name) + takenTag + '</span>' +
                '</div></td>' +
                '<td><span class="cat-pill" style="--pc:' + esc(catColor(c.category)) + '">' + esc(catName(c.category)) + '</span></td>' +
                '<td><span class="cat-pill" style="--pc:' + esc(qualColor(c.quality)) + '">' + esc(qualName(c.quality)) + '</span></td>' +
                '<td class="cat-size">' + dim + '</td>' +
                (hasPrices ? '<td class="cat-price">' + (entry.price !== null ? esc(fmtVnd(entry.price)) : '—') + '</td>' : '') +
                '</tr>';
        }).join('');

        if (bodyEl) {
            bodyEl.innerHTML =
                '<div class="catalog-intro match-intro">' +
                '<div class="match-chips">' + chips.join('') + '</div>' +
                '<div class="catalog-total">' + countText + '</div>' +
                '</div>' +
                (items.length
                    ? '<div class="catalog-table-wrap table-responsive"><table class="table catalog-table align-middle">' +
                      '<thead><tr><th>Vật phẩm</th><th>Chủng loại</th><th>Phẩm chất</th><th>Kích thước</th>' +
                      (hasPrices ? '<th class="text-end">Giá</th>' : '') +
                      '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>'
                    : '<div class="empty-note">Không tìm thấy vật phẩm phù hợp trong danh mục.</div>');
        }

        if (window.bootstrap && window.bootstrap.Modal) {
            window.bootstrap.Modal.getOrCreateInstance(modal).show();
        }
    }

    /* Lưu trữ cục bộ an toàn */
    function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
    function lsSet(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* bỏ qua */ } }
    function lsDel(k) { try { window.localStorage.removeItem(k); } catch (e) { /* bỏ qua */ } }

    function makeToken() {
        var bytes = new Uint8Array(32);
        if (window.crypto && window.crypto.getRandomValues) {
            window.crypto.getRandomValues(bytes);
        } else {
            for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        var out = '';
        for (var j = 0; j < bytes.length; j++) out += (bytes[j] < 16 ? '0' : '') + bytes[j].toString(16);
        return out;
    }

    function ensureToken() {
        token = lsGet(LS.token) || '';
        if (!/^[0-9a-f]{32,64}$/.test(token)) {
            token = makeToken();
            lsSet(LS.token, token);
        }
    }

    function serverNowEst() { return Date.now() + offset; }

    /* ---------------------------------------------------------------------- */
    /*  Gọi API                                                               */
    /* ---------------------------------------------------------------------- */

    function apiUrl(action, query) {
        var qs = new URLSearchParams();
        qs.set('action', action);
        if (query) {
            Object.keys(query).forEach(function (k) { qs.set(k, query[k]); });
        }
        return 'api.php?' + qs.toString();
    }

    function apiGet(action, query) {
        var t0 = Date.now();
        return fetch(apiUrl(action, query), {
            method: 'GET',
            cache: 'no-store',
            headers: { 'Accept': 'application/json', 'X-Player-Token': token }
        }).then(function (res) {
            var t1 = Date.now();
            return res.json().catch(function () { return { ok: false, error: 'Phản hồi máy chủ không hợp lệ.' }; })
                .then(function (data) { return { status: res.status, data: data, t0: t0, t1: t1 }; });
        });
    }

    function apiPost(action, body) {
        var t0 = Date.now();
        return fetch(apiUrl(action), {
            method: 'POST',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-Player-Token': token },
            body: JSON.stringify(body || {})
        }).then(function (res) {
            var t1 = Date.now();
            return res.json().catch(function () { return { ok: false, error: 'Phản hồi máy chủ không hợp lệ.' }; })
                .then(function (data) { return { status: res.status, data: data, t0: t0, t1: t1 }; });
        });
    }

    function syncClock(res) {
        if (res && res.data && typeof res.data.serverNow === 'number') {
            var mid = (res.t0 + res.t1) / 2;
            offset = res.data.serverNow - mid;
        }
    }

    function setNet(ok) {
        if (ok) {
            pollFails = 0;
            netBanner.classList.add('d-none');
        } else {
            pollFails++;
            if (pollFails >= 2) {
                netBanner.classList.remove('d-none');
                netBannerText.textContent = 'Mất kết nối máy chủ — đang thử kết nối lại…';
            }
        }
    }

    /* ---------------------------------------------------------------------- */
    /*  Toast & hộp thoại xác nhận                                            */
    /* ---------------------------------------------------------------------- */

    function toast(msg, type, ms) {
        type = type || 'info';
        var el = document.createElement('div');
        el.className = 'atv-toast ' + type;
        var ico = type === 'success' ? 'check' : (type === 'error' ? 'warn' : (type === 'warn' ? 'warn' : 'info'));
        el.innerHTML = icon(ico, 't-ico') + '<div>' + esc(msg) + '</div>';
        toastStack.appendChild(el);
        var life = ms || (type === 'error' ? 5200 : 3400);
        var timer = setTimeout(remove, life);
        function remove() {
            clearTimeout(timer);
            if (!el.parentNode) return;
            el.classList.add('leaving');
            setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 240);
        }
        el.addEventListener('click', remove);
        while (toastStack.children.length > 4) toastStack.removeChild(toastStack.firstChild);
    }

    /**
     * Đóng modal Bootstrap an toàn: nếu modal đang trong hiệu ứng MỞ (fade ~300ms)
     * thì Bootstrap sẽ bỏ qua hide() → phải đợi mở xong rồi mới đóng.
     * Nhờ vậy bấm xác nhận ngay khi modal vừa hiện vẫn đóng modal đúng cách.
     */
    function hideModalSafe(modalEl) {
        if (!modalEl || !window.bootstrap) return;
        var tries = 0;
        (function attempt() {
            var inst = window.bootstrap.Modal.getOrCreateInstance(modalEl);
            if (inst._isTransitioning && inst._isShown) {
                if (tries++ < 50) window.setTimeout(attempt, 40);
                return;
            }
            if (inst._isTransitioning) return; /* đang đóng dở */
            inst.hide();
        })();
    }

    function showConfirm(opts) {
        var modalEl = document.getElementById('confirmModal');
        if (!modalEl || !window.bootstrap) return;
        document.getElementById('confirmTitle').textContent = opts.title || 'Xác nhận';
        document.getElementById('confirmBody').innerHTML = opts.body || '';
        var okBtn = document.getElementById('confirmOk');
        var cancelBtn = document.getElementById('confirmCancel');
        okBtn.textContent = opts.okText || 'Đồng ý';
        okBtn.className = 'btn ' + (opts.danger ? 'btn-atv-danger' : 'btn-atv-gold');
        cancelBtn.textContent = opts.cancelText || 'Hủy';
        confirmCb = typeof opts.onOk === 'function' ? opts.onOk : null;
        var inst = window.bootstrap.Modal.getOrCreateInstance(modalEl);
        if (inst._isTransitioning && !inst._isShown) {
            /* Modal trước đang đóng dở: chờ đóng hẳn rồi mới mở lại */
            var pendingCb = confirmCb;
            modalEl.addEventListener('hidden.bs.modal', function once() {
                modalEl.removeEventListener('hidden.bs.modal', once);
                confirmCb = pendingCb;
                window.setTimeout(function () {
                    window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
                }, 30);
            });
            return;
        }
        inst.show();
    }

    function initStaticModals() {
        var modalEl = document.getElementById('confirmModal');
        if (!modalEl) return;
        modalEl.addEventListener('hidden.bs.modal', function () { confirmCb = null; });
        document.getElementById('confirmOk').addEventListener('click', function () {
            var cb = confirmCb;
            confirmCb = null;
            hideModalSafe(modalEl);
            if (cb) cb();
        });
        /* Nút Hủy / X: đóng an toàn kể cả khi modal vừa mới mở */
        Array.prototype.forEach.call(modalEl.querySelectorAll('[data-bs-dismiss="modal"]'), function (btn) {
            btn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                confirmCb = null;
                hideModalSafe(modalEl);
            });
        });
    }

    function openRules() {
        if (!ui.rulesReady) {
            fillRulesLevels();
            ui.rulesReady = true;
        }
        window.bootstrap.Modal.getOrCreateInstance(document.getElementById('rulesModal')).show();
    }

    function fillRulesLevels() {
        var box = document.getElementById('rulesLevels');
        if (!box) return;
        box.innerHTML = LEVELS.map(function (lv) {
            return '<div class="rules-level-card" style="border-color:color-mix(in srgb, ' + esc(lv.accent) + ' 35%, transparent)">' +
                '<h4>' + esc(lv.name) + '</h4>' +
                '<div class="rl-tag">' + esc(lv.tagline) + ' • ' + esc(lv.tier) + '</div>' +
                '<dl>' +
                '<dt>Giá trị vali</dt><dd>' + fmtShort(lv.bandMin) + ' – ' + fmtShort(lv.bandMax) + '</dd>' +
                '<dt>Phí vào sảnh</dt><dd>' + fmtShort(lv.entryFee) + '</dd>' +
                '<dt>Gợi ý mua</dt><dd>' + fmtShort(lv.hintPrice) + '</dd>' +
                '<dt>Giá sàn vali</dt><dd>' + fmtShort(lv.finalStart) + '</dd>' +
                '<dt>Bước giá vali</dt><dd>' + fmtShort(lv.finalStep) + '</dd>' +
                '<dt>Phí ĐG sớm</dt><dd>' + fmtShort(lv.earlyFees[2]) + ' / ' + fmtShort(lv.earlyFees[3]) + ' / ' + fmtShort(lv.earlyFees[4]) + '</dd>' +
                '</dl></div>';
        }).join('');
    }

    function fillCatalog(levelId) {
        var box = document.getElementById('catalogBody');
        if (!box) return;
        var lid = Number(levelId) || 1;
        var lv = levelById(lid);
        var priceRows = CATALOG_PRICES[String(lid)] || CATALOG_PRICES[lid] || {};
        var rows = (BOOT.catalog || []).map(function (it) {
            var q = QUALS[it.quality] || {};
            var c = CATS[it.category] || {};
            var price = priceRows[it.id];
            if (price == null) price = it.basePrice || 0;
            return '<tr>' +
                '<td><div class="cat-item-cell"><span class="cat-item-ico q-' + esc(it.quality) + '">' + icon(it.icon) + '</span><span class="cat-item-name">' + esc(it.name) + '</span></div></td>' +
                '<td><span class="cat-pill" style="--pc:' + esc(c.color || '#e8bd6c') + '">' + esc(c.short || c.name || it.category) + '</span></td>' +
                '<td><span class="cat-pill q" style="--pc:' + esc(q.color || '#e8bd6c') + '">' + esc(q.name || it.quality) + '</span></td>' +
                '<td class="cat-size">' + esc(it.w) + '×' + esc(it.h) + ' <small>(' + esc(it.area || (it.w * it.h)) + ' ô)</small></td>' +
                '<td class="cat-price">' + fmtVnd(price) + '</td>' +
                '</tr>';
        }).join('');
        box.innerHTML =
            '<div class="catalog-intro">' +
            '<div><b>Bảng danh mục 35 món đồ — giá cố định theo cấp sảnh.</b><br>' +
            'Đang xem giá của <b style="color:var(--gold-bright)">' + esc(lv.name) + ' (' + esc(lv.tier) + ')</b>. Mỗi món chỉ xuất hiện tối đa 1 lần trong vali; giá trị vali là tổng giá các món bên trong.</div>' +
            '<div class="catalog-total">Giá trị vali sảnh này: <b>' + fmtShort(lv.bandMin) + ' – ' + fmtShort(lv.bandMax) + '</b></div>' +
            '</div>' +
            '<div class="table-responsive catalog-table-wrap">' +
            '<table class="table catalog-table align-middle">' +
            '<thead><tr><th>Món đồ</th><th>Chủng loại</th><th>Phẩm chất</th><th>Kích thước</th><th class="text-end">Giá cố định</th></tr></thead>' +
            '<tbody>' + rows + '</tbody>' +
            '</table></div>';
    }

    function openCatalog() {
        if (!window.bootstrap) return;
        var modalEl = document.getElementById('catalogModal');
        if (!modalEl) return;
        var lid = (state && state.room && state.room.levelId) ? Number(state.room.levelId) : Number(ui.levelId || 1);
        fillCatalog(lid);
        window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
    }

    /* ---------------------------------------------------------------------- */
    /*  Mảnh HTML dùng chung                                                  */
    /* ---------------------------------------------------------------------- */

    var ATTR_LABEL = { category: 'Chủng loại', line: 'Đường nét', quality: 'Phẩm chất', full: 'Đầy đủ thông tin' };
    var ATTR_CLASS = { category: 'cat', line: 'line', quality: 'qual', full: 'full' };
    var seenHints = {};
    var seenHintsReady = false;

    function latestHintSig(me) {
    if (!me) return '';
    var ids = Array.isArray(me.latestHintIds) && me.latestHintIds.length
        ? me.latestHintIds
        : (me.latestHintId ? [me.latestHintId] : []);
    return ids.join('|');
    }

    function pulseActive() {
        return !!(ui.pulseHintId && state && state.me && latestHintSig(state.me) === ui.pulseHintId);
    }


    function clearLatestPulse() {
        ui.pulseHintId = '';
        var els = viewRoot.querySelectorAll('.is-latest');
        for (var i = 0; i < els.length; i++) els[i].classList.remove('is-latest');
    }

    function startLatestPulse(hintId) {
        if (ui.pulseTimer) { clearTimeout(ui.pulseTimer); ui.pulseTimer = null; }
        ui.pulseHintId = hintId;
        ui.pulseTimer = setTimeout(function () {
            ui.pulseTimer = null;
            clearLatestPulse();
        }, 3900);
    }

    function attrChips(keys, labels) {
        keys = keys || [];
        return keys.map(function (k, i) {
            var lbl = (labels && labels[i]) || ATTR_LABEL[k] || k;
            return '<span class="attr-chip ' + (ATTR_CLASS[k] || '') + '">' + esc(lbl) + '</span>';
        }).join('');
    }

    function hintCard(h, opts) {
        opts = opts || {};
        var src = h.source || 'public';
        var isNew = false;
        if (h.id) {
            if (seenHintsReady && !seenHints[h.id]) isNew = true;
            seenHints[h.id] = true;
        }
        var foot = [];
        if (h.paid > 0) foot.push('<span>Phí: <b>' + fmtVnd(h.paid) + '</b></span>');
        if (h.groupMax > 0) foot.push('<span>Nhóm đã biết: <b>' + fmtRangeShort(h.groupMin, h.groupMax) + '</b></span>');
        if (h.acquiredAt) foot.push('<span>' + clockAt(h.acquiredAt) + '</span>');
        return '<article class="hint-card' + (isNew ? ' new' : '') + '" style="' + tierStyle(h.tier) + '">' +
            '<div class="hint-top">' +
            '<span class="hint-stars" title="' + esc(h.tierName || '') + '">' + stars(h.stars || h.tier) + '</span>' +
            '<span class="hint-source ' + esc(src) + '">' + esc(hintSourceLabel(src)) + (h.round ? ' • V' + esc(h.round) : '') + '</span>' +
            '</div>' +
            '<div class="hint-scope">' + esc(h.scopeLabel || '') + '</div>' +
            '<div class="hint-attrs">' + attrChips(h.attrKeys, h.attrLabels) + '</div>' +
            (foot.length ? '<div class="hint-foot">' + foot.join('') + '</div>' : '') +
            '</article>';
    }

    function bigHintCard(h) {
        var foot = [];
        if (h.targetCount) foot.push('<span>Số món: <b>' + esc(h.targetCount) + '</b></span>');
        if (h.tier) foot.push('<span>Cấp: <b>' + esc(h.tierName || ('★' + h.tier)) + '</b></span>');
        return '<div class="big-hint-card" style="' + tierStyle(h.tier) + '">' +
            '<div class="bh-stars">' + stars(h.stars || h.tier) + '</div>' +
            '<div class="bh-scope">' + esc(h.scopeLabel || '') + '</div>' +
            '<div class="bh-attrs">' + attrChips(h.attrKeys, h.attrLabels) + '</div>' +
            (foot.length ? '<div class="bh-foot">' + foot.join('') + '</div>' : '') +
            '</div>';
    }

    function boardLegend() {
        return '<div class="board-legend">' +
            '<span><i class="lg-line"></i> Đường nét: khung kích thước</span>' +
            '<span><i class="lg-cat"></i> Chủng loại: ô 1×1 viền đứt (lên khung khi rõ đường nét)</span>' +
            '<span><i class="lg-q-dash"></i> Phẩm chất: ô 1×1 viền đứt</span>' +
            '<span><i class="lg-full"></i> Đầy đủ: đúng món + giá</span>' +
            '<span>Chạm / rê chuột lên ô để xem chi tiết</span>' +
            '</div>';
    }


    function renderBoard(board, opts) {
        boardCellMap = {};
        opts = opts || {};
        var cols = board.cols || 10;
        var rows = board.rows || 12;
        var items = board.items || [];
        var qualityCells = board.qualityCells || [];
        var animate = pulseActive();
        var tiles = items.map(function (it) {
            var full = !!it.full;
            var typeId = full ? (it.typeId || '') : '';
            var cat = it.category || '';
            var qual = it.quality || '';
            var lineOnly = !full && !cat;
            var cls = ['tile'];
            if (full) cls.push('is-full', 'q-' + (qual || 'green'));
            else if (cat) cls.push('has-cat', 'cat-' + cat);
            else cls.push('line-only', 'has-line');
            if (it.latest && animate) cls.push('is-latest');

            var inner = '';
            if (full && typeId) {
                inner += icon(typeId, 'tile-icon');
            } else if (cat) {
                inner += '<span class="tile-cat-ico">' + icon('cat-' + cat) + '</span>';
            } else if (lineOnly) {
                /* Đường nét chỉ cho biết kích thước: tuyệt đối không hiện icon món đồ. */
                inner += '<span class="tile-size-main">' + esc(it.w) + '×' + esc(it.h) + '</span>';
            }
            if (!full && !lineOnly) inner += '<span class="size-tag">' + esc(it.w) + '×' + esc(it.h) + '</span>';
            if (full && typeof it.price === 'number') {
                inner += '<span class="price-tag">' + fmtShort(it.price) + '</span>';
            }

            var desc = [];
            if (full && CATALOG[typeId]) {
                desc.push(CATALOG[typeId].name);
                desc.push(qualName(qual) + ' · ' + catName(cat));
                if (typeof it.price === 'number') desc.push('Giá: ' + fmtVnd(it.price));
            } else if (cat) {
                desc.push('Chủng loại ' + catName(cat));
                if (qual) desc.push('Phẩm chất ' + qualName(qual));
                desc.push('chưa rõ món');
            } else {
                desc.push('Đường nét (chỉ rõ kích thước)');
                if (qual) desc.push('Phẩm chất ' + qualName(qual));
                desc.push('chưa rõ món');
            }
            desc.push('Kích thước ' + it.w + '×' + it.h);
            desc.push('Ô (' + (it.row + 1) + ',' + (it.col + 1) + ')');

            var style = 'grid-column:' + (it.col + 1) + ' / span ' + it.w + ';grid-row:' + (it.row + 1) + ' / span ' + it.h + ';';
            
            var tkey = registerBoardCell('t:' + (it.idx !== undefined ? it.idx : (it.row + ':' + it.col)), {
                idx: it.idx,
                full: !!it.full,
                hasLine: true,
                typeId: it.typeId || '',
                category: it.category || '',
                quality: it.quality || '',
                row: it.row,
                col: it.col,
                w: it.w,
                h: it.h,
                price: it.price !== undefined ? it.price : null
            });

            return '<div class="' + cls.join(' ') + '" style="' + style + '" data-cell-key="' + esc(tkey) + '" tabindex="0" role="button" aria-label="' + esc(desc.join(', ')) + '">' + inner + '</div>';
        }).join('');

        var overlays = qualityCells.map(function (qc) {
            var q = qc.quality || '';
            var c = qc.category || '';
            var qcls = 'qcell'
                + (q ? ' q-' + q : '')
                + (c ? ' has-cat' : '')
                + (c && !q ? ' cat-only' : '')
                + (qc.latest && animate ? ' is-latest' : '');
            var desc = [];
            if (c) desc.push('Chủng loại ' + catName(c));
            if (q) desc.push('Phẩm chất ' + qualName(q));
            desc.push('chưa rõ kích thước', 'ô 1×1 ngẫu nhiên', 'Ô (' + (qc.row + 1) + ',' + (qc.col + 1) + ')');
            var qdesc = desc.join(' • ');
            var qstyle = 'grid-column:' + (qc.col + 1) + ' / span 1;grid-row:' + (qc.row + 1) + ' / span 1;'
                + (c ? '--cc:' + esc(catColor(c)) + ';' : '');
            var inner = c ? '<span class="qcell-cat-ico">' + icon('cat-' + c) + '</span>' : '';
            
            var qkey = registerBoardCell('q:' + qc.row + ':' + qc.col, {
                full: false,
                hasLine: false,
                category: c,
                quality: q,
                row: qc.row,
                col: qc.col
            });
            return '<div class="' + qcls + '" style="' + qstyle + '" data-cell-key="' + esc(qkey) + '" tabindex="0" role="button" aria-label="' + esc(qdesc) + '">' + inner + '</div>';
        }).join('');

        return '<div class="board-frame"><div class="board-grid" style="--cols:' + cols + ';--rows:' + rows + '">' + tiles + overlays + '</div></div>';
    }

    /* ---------------------------------------------------------------------- */
    /*  Trang chủ                                                             */
    /* ---------------------------------------------------------------------- */

    function levelById(id) {
        for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === Number(id)) return LEVELS[i];
        return LEVELS[0] || { id: 1, name: 'Sảnh', tier: '', tagline: '', accent: '#e8bd6c', bandMin: 0, bandMax: 0, entryFee: 0, hintPrice: 0, finalStart: 0, finalStep: 0, earlyFees: {} };
    }

    function heroBlocks() {
        /* Một chiếc vali trang trí: các khối món đồ xếp thủ công trên lưới 10 cột */
        var layout = [
            ['apple', 0, 0, 2, 1, 'q-green'], ['milk', 0, 2, 1, 2, 'q-green'], ['mystery', 0, 3, 2, 1],
            ['cookie', 0, 5, 2, 2, 'q-blue'], ['headphones', 0, 7, 2, 1, 'q-blue'], ['mystery', 0, 9, 1, 2],
            ['bubbletea', 1, 3, 1, 2, 'q-green'], ['mystery', 1, 7, 2, 1], ['mystery', 2, 0, 2, 2],
            ['perfume', 2, 2, 2, 2, 'q-gold'], ['vr', 2, 8, 2, 1, 'q-red'],
            ['mystery', 3, 8, 2, 1], ['tv', 4, 0, 4, 3, 'q-gold'],
            ['mystery', 4, 6, 2, 2], ['birdsnest', 4, 8, 2, 2, 'q-gold'],
            ['mystery', 6, 2, 2, 2], ['phone', 7, 0, 1, 2, 'q-purple'], ['camera', 6, 8, 2, 2, 'q-gold'],
            ['dress', 8, 0, 2, 2, 'q-purple'], ['boombox', 8, 2, 4, 2, 'q-red'],
            ['laptop', 10, 2, 2, 2, 'q-gold'],
            ['handbag', 6, 4, 3, 2, 'q-red'], ['hotpot', 10, 0, 2, 2, 'q-purple']
        ];
        return layout.map(function (b) {
            var id = b[0], r = b[1], c = b[2], w = b[3], h = b[4], q = b[5] || 'mystery';
            var inner = id === 'mystery' ? '' : icon(id);
            return '<i class="' + (id === 'mystery' ? 'mystery' : q) + '" style="grid-column:' + (c + 1) + ' / span ' + w + ';grid-row:' + (r + 1) + ' / span ' + h + '">' + inner + '</i>';
        }).join('');
    }

    function renderLanding() {
        var lv = levelById(ui.levelId);
        var quick = LEVELS.map(function (l) {
            return '<button type="button" class="level-quick-btn' + (l.id === ui.levelId ? ' active' : '') + '" data-action="pickLevel" data-level="' + l.id + '" style="--lvl-color:' + esc(l.accent) + '" title="' + esc(l.name + ' — ' + l.tagline) + '">' +
                '<span class="lvl-gem"></span>' + esc(l.tier) + '</button>';
        }).join('');

        return '<div class="landing">' +
            '<nav class="landing-nav">' +
            '<a class="brand" href="./" aria-label="AuctionTheVali">' +
            '<span class="brand-mark">' + icon('bag') + '</span>' +
            '<span class="brand-name">Auction<span>TheVali</span></span>' +
            '</a>' +
            '<div class="landing-nav-actions">' +
            '<button type="button" class="btn-atv-ghost btn-sm-atv" data-action="openCatalog">' + icon('tag') + ' Danh mục &amp; giá</button>' +
            '<button type="button" class="btn-atv-ghost btn-sm-atv" data-action="openRules">' + icon('help') + ' Luật chơi</button>' +
            '</div>' +
            '</nav>' +

            '<div class="landing-hero">' +
            '<div class="hero-copy">' +
            '<div class="eyebrow">Trùm đấu giá vali • 1–4 người chơi</div>' +
            '<h1 class="hero-title">Soi vali bí ẩn.<br><em class="gold-text">Đoán đúng giá trị.</em></h1>' +
            '<p class="hero-lead">Bốn vòng đấu trí: mua gợi ý, đọc đường nét món đồ, đấu giá từng manh mối và cuối cùng — trả giá để giành cả chiếc vali 10×12 ô đầy báu vật.</p>' +
            '<div class="hero-pills">' +
            '<span class="hero-pill">' + icon('bag') + ' Vali 10×12 ô</span>' +
            '<span class="hero-pill">' + icon('clock') + ' 4 vòng × 3 giai đoạn 15 giây</span>' +
            '<span class="hero-pill">' + icon('bolt') + ' Đấu giá sớm từ vòng 2</span>' +
            '<span class="hero-pill">' + icon('users') + ' Tối đa ' + MAX_PLAYERS + ' người</span>' +
            '</div>' +
            '</div>' +
            '<div class="hero-visual" aria-hidden="true">' +
            '<div class="hero-suitcase"><div class="hero-blocks">' + heroBlocks() + '</div></div>' +
            '<div class="hero-float f1">' + icon('spark') + ' 35 món đồ • 5 phẩm chất</div>' +
            '<div class="hero-float f2">' + icon('tag') + ' Gợi ý ★ → ★★★★★</div>' +
            '<div class="hero-float f3">' + icon('crown') + ' Một người thắng vali</div>' +
            '</div>' +
            '</div>' +

            '<div class="landing-card panel" style="max-width:1220px;margin:0 auto;width:100%">' +
            '<div class="row g-4">' +
            '<div class="col-lg-6">' +
            '<div class="eyebrow">Bước 1</div>' +
            '<h2>Tạo phòng mới</h2>' +
            '<p class="card-sub">Bạn sẽ là chủ phòng, nhận mã 6 ký tự để rủ bạn bè.</p>' +
            '<div class="credit-banner">' +
            '<span class="cb-ico">' + icon('coin') + '</span>' +
            '<div><strong>' + fmtVnd(BOOT.startCredit || 0) + ' tín dụng khởi đầu</strong><span>Mỗi người chơi nhận khi ván bắt đầu; phí vào sảnh bị trừ ngay.</span></div>' +
            '</div>' +
            '<label class="atv-label" for="nameInput">Tên hiển thị của bạn</label>' +
            '<input class="atv-input" id="nameInput" data-input="name" type="text" maxlength="20" autocomplete="nickname" placeholder="VD: Trùm Đấu Giá" value="' + esc(ui.name) + '">' +
            '<div class="field-hint">Không cần tài khoản. Tối đa 20 ký tự, không trùng người khác trong phòng.</div>' +
            '<label class="atv-label" style="margin-top:0.85rem">Cấp độ sảnh</label>' +
            '<div class="level-quick" role="group" aria-label="Chọn cấp độ sảnh">' + quick + '</div>' +
            '<div class="level-quick-info">' +
            '<span><b>' + esc(lv.name) + '</b> — ' + esc(lv.tagline) + '</span>' +
            '<span>Giá trị vali: <b>' + fmtShort(lv.bandMin) + ' – ' + fmtShort(lv.bandMax) + '</b></span>' +
            '<span>Phí vào: <b>' + fmtVnd(lv.entryFee) + '</b></span>' +
            '<span>Gợi ý: <b>' + fmtVnd(lv.hintPrice) + '</b></span>' +
            '<span>Giá sàn vali: <b>' + fmtVnd(lv.finalStart) + '</b></span>' +
            '</div>' +
            (ui.landingError ? '<div class="field-error" role="alert">' + esc(ui.landingError) + '</div>' : '') +
            '<div class="landing-actions">' +
            '<button type="button" class="btn-atv-gold btn-lg-atv btn-block-atv" data-action="createRoom"' + (ui.landingBusy ? ' disabled' : '') + '>' + icon('play') + ' Tạo phòng &amp; vào sảnh chờ</button>' +
            '</div>' +
            '</div>' +

            '<div class="col-lg-6">' +
            '<div class="eyebrow">Bước 2</div>' +
            '<h2>Hoặc vào phòng có sẵn</h2>' +
            '<p class="card-sub">Nhập mã phòng 6 ký tự mà chủ phòng gửi cho bạn.</p>' +
            '<label class="atv-label" for="joinCodeInput">Mã phòng</label>' +
            '<div class="join-row">' +
            '<input class="atv-input code-input" id="joinCodeInput" data-input="code" type="text" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC123" value="' + esc(ui.joinCode) + '">' +
            '<button type="button" class="btn-atv-teal btn-lg-atv" data-action="joinRoom"' + (ui.landingBusy ? ' disabled' : '') + '>' + icon('logout') + ' Vào phòng</button>' +
            '</div>' +
            '<div class="field-hint">Mẹo: mở thẳng liên kết mời dạng <code>?room=ABC123</code> để tự điền mã.</div>' +
            '<hr class="divider-gold">' +
            '<div class="tiny muted" style="line-height:1.7">' +
            '<strong style="color:var(--cream)">Trong mỗi ván:</strong> mọi người nhận gợi ý riêng và chung, có thể mua 1 gợi ý mỗi vòng, đấu giá 3 gợi ý mỗi vòng. Từ vòng 2 ai cũng có thể trả phí <em>Đấu giá sớm</em> để nhận thêm gợi ý riêng và kéo cả phòng vào vòng đấu giá vali. Cuối cùng: ai trả giá cao nhất sẽ thắng vali và trả đúng số tiền đã trả — lãi lỗ tính theo tổng giá trị các món bên trong.<br>' +
            '<span style="color:var(--muted-2)">Chơi thử một mình vẫn được: bấm bắt đầu rồi lần lượt bấm “Tiếp tục”.</span>' +
            '</div>' +
            '</div>' +
            '</div>' +
            '</div>' +

            '<footer class="landing-foot">AuctionTheVali — trò chơi giải trí phi thương mại, lấy cảm hứng từ sự kiện “Trùm đấu giá”. Không liên kết với HoYoverse.</footer>' +
            '</div>';
    }

    /* ---------------------------------------------------------------------- */
    /*  Phòng chờ                                                             */
    /* ---------------------------------------------------------------------- */

    function inviteLink(code) {
        var base = window.location.href.split('?')[0].split('#')[0];
        return base + '?room=' + encodeURIComponent(code);
    }

    function renderLobby() {
        var room = state.room;
        var lv = room.level || levelById(room.levelId);
        var me = state.me;
        var players = state.players || [];
        var isHost = !!me.isHost;

        var slots = '';
        for (var i = 0; i < MAX_PLAYERS; i++) {
            (function (idx) {
                var p = players[idx];
                if (!p) {
                    slots += '<div class="player-slot empty"><span>+ Đang chờ người chơi ' + (idx + 1) + '</span></div>';
                    return;
                }
                var tags = '';
                if (p.isHost) tags += '<span class="tag-mini host">Chủ phòng</span>';
                if (p.isMe) tags += '<span class="tag-mini me">Bạn</span>';
                if (!p.online) tags += '<span class="tag-mini off">Chưa vào lại</span>';
                slots += '<div class="player-slot">' +
                    '<span class="avatar ' + avatarClass(p.id) + '">' + esc(initialOf(p.name)) + '</span>' +
                    '<div class="player-meta"><div class="player-name" title="' + esc(p.name) + '">' + esc(p.name) + '</div><div class="player-tags">' + tags + '</div></div>' +
                    (isHost && !p.isMe ? '<div class="slot-actions"><button type="button" class="btn-atv-danger btn-sm-atv" data-action="kick" data-player="' + esc(p.id) + '" data-name="' + esc(p.name) + '" title="Mời ' + esc(p.name) + ' ra khỏi phòng" aria-label="Mời ' + esc(p.name) + ' ra khỏi phòng">' + icon('kick') + '</button></div>' : '') +
                    '</div>';
            })(i);
        }

        var levelCards = LEVELS.map(function (l) {
            var active = Number(room.levelId) === l.id;
            return '<button type="button" class="level-card' + (active ? ' active' : '') + '" style="--lvl-accent:' + esc(l.accent) + '" data-action="setLevel" data-level="' + l.id + '"' + (!isHost || active ? ' disabled' : '') + ' aria-pressed="' + (active ? 'true' : 'false') + '">' +
                '<div class="lv-top"><span class="lv-gem"></span><span class="lv-tier">' + esc(l.tier) + '</span></div>' +
                '<div class="lv-name">' + esc(l.name) + '</div>' +
                '<div class="lv-tag">' + esc(l.tagline) + '</div>' +
                '<div class="lv-stats">' +
                '<div><span>Giá trị vali</span><b>' + fmtShort(l.bandMin) + '–' + fmtShort(l.bandMax) + '</b></div>' +
                '<div><span>Phí vào sảnh</span><b>' + fmtShort(l.entryFee) + '</b></div>' +
                '<div><span>Giá gợi ý</span><b>' + fmtShort(l.hintPrice) + '</b></div>' +
                '<div><span>Giá sàn vali</span><b>' + fmtShort(l.finalStart) + '</b></div>' +
                '</div>' +
                '</button>';
        }).join('');

        var link = inviteLink(room.code);
        var count = players.length;

        return '<div class="page-shell">' +
            '<div class="topbar">' +
            '<div class="topbar-left">' +
            '<a class="brand" href="./" aria-label="AuctionTheVali"><span class="brand-mark">' + icon('bag') + '</span><span class="brand-name">Auction<span>TheVali</span></span></a>' +
            '<span class="badge-atv teal">Phòng chờ</span>' +
            '</div>' +
            '<div class="topbar-right">' +
            '<button type="button" class="btn-atv-ghost btn-sm-atv" data-action="openCatalog">' + icon('tag') + ' Danh mục &amp; giá</button>' +
            '<button type="button" class="btn-atv-ghost btn-sm-atv" data-action="openRules">' + icon('help') + ' Luật chơi</button>' +
            '<button type="button" class="btn-atv-danger btn-sm-atv" data-action="leaveRoom">' + icon('logout') + ' Rời phòng</button>' +
            '</div>' +
            '</div>' +

            '<div class="lobby-hero">' +
            '<section class="panel room-code-card">' +
            '<div>' +
            '<div class="eyebrow">Mã phòng</div>' +
            '<div class="room-code-row">' +
            '<div class="room-code-value" id="roomCodeText">' + esc(room.code) + '</div>' +
            '<button type="button" class="btn-atv-outline btn-sm-atv" data-action="copyCode">' + icon('copy') + ' Sao chép mã</button>' +
            '</div>' +
            '<p class="phase-sub">Chia sẻ mã hoặc liên kết dưới đây để bạn bè vào phòng. Tối đa ' + MAX_PLAYERS + ' người.</p>' +
            '<div class="invite-link-box"><code id="inviteLinkText">' + esc(link) + '</code><button type="button" class="btn-atv-ghost btn-sm-atv" data-action="copyLink">' + icon('link') + ' Chép liên kết</button></div>' +
            '</div>' +
            '<div class="tiny muted" style="margin-top:0.85rem;line-height:1.6">Sảnh đang chọn: <b style="color:var(--gold-bright)">' + esc(lv.name) + '</b> — ' + esc(lv.tagline) + '.<br>Người chơi nhận <b style="color:var(--cream)">' + fmtVnd(BOOT.startCredit || 0) + '</b> tín dụng; phí vào sảnh <b style="color:var(--cream)">' + fmtVnd(lv.entryFee) + '</b> trừ khi bắt đầu.</div>' +
            '</section>' +

            '<section class="panel">' +
            '<div class="panel-head"><h2 class="panel-title">' + icon('users') + ' Người chơi (' + count + '/' + MAX_PLAYERS + ')</h2><span class="badge-atv dim">Chờ bắt đầu</span></div>' +
            '<div class="player-slots">' + slots + '</div>' +
            '</section>' +
            '</div>' +

            '<section class="panel" style="margin-bottom:1rem">' +
            '<div class="panel-head"><h2 class="panel-title">' + icon('crown') + ' Cấp độ sảnh</h2><span class="tiny muted">' + (isHost ? 'Chủ phòng có thể đổi cấp độ' : 'Chỉ chủ phòng được đổi cấp độ') + '</span></div>' +
            '<div class="level-grid">' + levelCards + '</div>' +
            '<div class="lobby-actions">' +
            '<div class="lobby-note">Cấp càng cao, vali càng đắt giá và mọi khoản phí, bước giá cũng lớn hơn. ' + (count === 1 ? 'Bạn có thể bắt đầu ngay để chơi thử một mình.' : 'Khi mọi người đã vào đủ, chủ phòng bấm bắt đầu.') + '</div>' +
            (isHost
                ? '<button type="button" class="btn-atv-gold btn-lg-atv" data-action="startGame"' + (ui.landingBusy ? ' disabled' : '') + '>' + icon('play') + ' Bắt đầu ván đấu</button>'
                : '<span class="badge-atv">' + icon('clock') + ' Đang chờ chủ phòng bắt đầu…</span>') +
            '</div>' +
            '</section>' +

            '<p class="lobby-note tiny" style="text-align:center">Không cần tài khoản — tiến độ ván được giữ trên máy chủ. Nếu vô tình đóng tab, hãy mở lại liên kết phòng để vào lại đúng chỗ.</p>' +
            '</div>';
    }

    /* ---------------------------------------------------------------------- */
    /*  Màn hình ván đấu                                                      */
    /* ---------------------------------------------------------------------- */

    function renderGameTopbar() {
        var g = state.game, room = state.room, me = state.me;
        var phase = g.phase;
        var lv = room.level;

        var pips = '';
        for (var r = 1; r <= ROUNDS; r++) {
            var cls = 'round-pip';
            if (phase === 'final' || phase === 'finished') cls += ' done';
            else if (r === g.round) cls += ' current';
            else if (r < g.round) cls += ' done';
            pips += '<span class="' + cls + '">Vòng ' + r + '</span>';
        }
        if (phase === 'final' || phase === 'finished') {
            pips += '<span class="round-pip final current">' + icon('bolt') + ' Vali</span>';
        }

        var phaseOrder = { hint_buy: 0, 'public': 1, auction: 2 };
        var steps = '';
        if (phase !== 'final' && phase !== 'finished') {
            steps = '<div class="phase-steps" aria-label="Giai đoạn trong vòng">' +
                ['hint_buy', 'public', 'auction'].map(function (ph) {
                    var cur = phaseOrder[phase] || 0;
                    var mine = phaseOrder[ph];
                    var c = 'phase-step' + (mine === cur ? ' active' : (mine < cur ? ' done' : ''));
                    return '<span class="' + c + '">' + phaseLabel(ph) + '</span>';
                }).join('<span class="tiny" style="color:var(--muted-2)">›</span>') +
                '</div>';
        }

        return '<header class="game-topbar panel" id="slotTopbar">' +
            '<div class="gt-left">' +
            '<span class="brand"><span class="brand-mark">' + icon('bag') + '</span><span class="brand-name d-none d-md-inline">Auction<span>TheVali</span></span></span>' +
            '<span class="badge-atv teal">' + escapeOr(room.code, '') + '</span>' +
            '<span class="badge-atv" style="color:' + esc(lv.accent) + ';border-color:color-mix(in srgb, ' + esc(lv.accent) + ' 45%, transparent)">' + esc(lv.name) + '</span>' +
            '</div>' +
            '<div class="gt-center">' +
            '<div class="round-track">' + pips + '</div>' + steps +
            '</div>' +
            '<div class="gt-right">' +
            '<span class="credits-pill" title="Tín dụng khả dụng của bạn"><span class="cp-label">Tín dụng</span>' + fmtVnd(me.credits) + '</span>' +
            '<div class="timer-box" id="timerBox" role="timer" aria-label="Thời gian còn lại">' +
            '<div class="timer-ring" id="timerRing" style="--p:1"><span class="timer-num" id="timerNum"></span></div>' +
            '<div class="timer-meta"><b id="timerPhase">' + esc(phase === 'final' ? 'Đấu giá vali' : phaseLabel(phase)) + '</b><span id="timerHint">Còn lại</span></div>' +
            '</div>' +
            '<button type="button" class="btn-atv-ghost btn-sm-atv" data-action="openCatalog" aria-label="Danh mục món đồ và bảng giá" title="Danh mục món đồ &amp; bảng giá">' + icon('tag') + '<span class="d-none d-lg-inline"> Danh mục</span></button>' +
            '<button type="button" class="btn-atv-ghost btn-sm-atv" data-action="openRules" aria-label="Luật chơi">' + icon('help') + '</button>' +
            '</div>' +
            '</header>';
    }

    function escapeOr(v, fallback) { return v ? esc(v) : fallback; }

    function renderBoardEstimate() {
        var me = state.me;
        var est = me.estimate || { min: 0, max: 0, knownMin: 0, knownMax: 0, bandMin: 0, bandMax: 0 };
        var tip = 'Ước tính tự động từ các gợi ý bạn đang có. Vali nằm trong khoảng công bố của sảnh: '
            + fmtShort(est.bandMin) + ' – ' + fmtShort(est.bandMax) + '.';
        return '<div class="d-flex flex-row w-100 gap-1"><div class="board-estimate">' +
                '<div class="be-label">' + ' Giá trị vali tham khảo</div>' +
                '<div class="be-range">' + fmtRangeVnd(est.knownMin, est.knownMax) + '</div>' +
                '</div>' + 
                renderEarlyCard() + 
            '</div>';
    }

    function renderBoardPanel() {
        var g = state.game, room = state.room, me = state.me;
        var lv = room.level;
        var knownCount = num(me.knownCount);
        return '<section class="panel board-panel" id="slotBoard">' +
            '<div class="board-head">' +
            renderBoardEstimate() +
            '</div>' +
            renderBoard(g.board) +
            boardLegend() +
            (knownCount === 0 ? '<div class="board-empty-note">Chưa có manh mối nào — hãy mua gợi ý hoặc chờ gợi ý chung để bắt đầu lộ viền các món đồ.</div>' : '') +
            '</section>';
    }

    function renderReadyBar(g) {
        var dots = (state.players || []).map(function (p) {
            return '<i class="ready-dot' + (p.ready ? ' on' : '') + '" title="' + esc(p.name) + '"></i>';
        }).join('');
        var earlyLock = g.early && g.early.used && g.phase !== 'hint_buy';
        return '<div class="ready-bar">' +
            '<div class="ready-info">' +
            '<span>Đã sẵn sàng: <b style="color:var(--cream)">' + g.ready.count + '/' + g.ready.total + '</b></span>' +
            '<span class="ready-dots">' + dots + '</span>' +
            (earlyLock ? '' : '<span class="tiny">Bấm Tiếp tục để rút ngắn giai đoạn</span>') +
            '</div>' +
            (earlyLock
                ? '<span class="badge-atv">' + icon('bolt') + ' Đang chuyển sang đấu giá vali…</span>'
                : '<button type="button" class="btn-atv-' + (g.ready.iAmReady ? 'ghost' : 'teal') + ' btn-sm-atv" data-action="continue"' + (g.ready.iAmReady ? ' disabled' : '') + '>' +
                (g.ready.iAmReady ? icon('check') + ' Đã sẵn sàng' : 'Tiếp tục →') + '</button>') +
            '</div>';
    }

    function renderEarlyCard() {
        var g = state.game, me = state.me;
        var early = g.early || {};
        if (early.used) {
            var mine = early.byId === me.id;
            return '<div class="early-active-banner" role="status">' + icon('bolt') +
                '<div><b>' + esc(early.byName || 'Một người chơi') + '</b> đã kích hoạt đấu giá sớm ở vòng ' + esc(early.round) + ' (phí ' + fmtVnd(early.fee) + '). ' +
                (mine ? 'Bạn đã nhận <b>' + esc(early.hintCount) + ' gợi ý riêng tư</b>. ' : '') +
                'Giai đoạn hiện tại khép lại sau ít giây nữa — cả phòng vào thẳng <b>vòng đấu giá vali</b>.</div></div>';
        }
        if (!early.available) return '';
        var fee = num(early.feeNow), hintsN = num(early.hintsNow);
        return (early.canAfford
                ? '<button type="button" class="btn-atv-gold" data-action="earlyAsk">' + icon('bolt') + ' Chốt sổ trước ' + fmtVnd(fee) + '</button>'
                : '<button type="button" class="btn-atv-gold" disabled>' + icon('bolt') + ' Kích hoạt • ' + fmtVnd(fee) + '</button>');
    }

    function renderHintBuyPanel() {
        var g = state.game;
        var hb = g.hintBuy || { candidates: [], price: 0, bought: false };
        var cards = (hb.candidates || []).map(function (c) {
            var isBought = hb.bought && hb.boughtHintId === c.id;
            var locked = hb.bought && !isBought;
            var cls = 'offer-card' + (isBought ? ' is-bought' : '') + (locked ? ' is-locked' : '');
            var action;
            if (isBought) {
                action = '<span class="offer-bought-tag">' + icon('check') + ' Đã mua</span>';
            } else if (locked) {
                action = '<span class="tiny muted">Đã chọn gợi ý khác</span>';
            } else if (!hb.canAfford) {
                action = '<button type="button" class="btn-atv-ghost btn-sm-atv" disabled>Thiếu tín dụng</button>';
            } else {
                action = '<button type="button" class="btn-atv-gold btn-sm-atv" data-action="buyHint" data-hint="' + esc(c.id) + '" data-tier="' + esc(c.tier) + '">Mua • ' + fmtShort(hb.price) + '</button>';
            }
            return '<article class="' + cls + '" style="' + tierStyle(c.tier) + '">' +
                '<div class="offer-main">' +
                '<div class="offer-stars" title="' + esc(c.tierName || '') + '">' + stars(c.stars || c.tier) + '</div>' +
                '<div class="offer-title">' + esc(c.scopeLabel) + '</div>' +
                '<div class="offer-meta">' + attrChips(c.attrKeys, c.attrLabels) + '<span class="attr-chip solid">' + esc(c.targetCount) + ' món</span></div>' +
                '</div>' +
                '<div class="offer-btn-wrap">' + action + '</div>' +
                '</article>';
        }).join('');

        return '<section class="panel phase-panel" id="slotPhase" data-phase-panel="hint_buy">' +
            '<div class="phase-head"><div class="w-100 d-flex flex-column gap-1">' +
            '<h2 class="phase-title">Mua gợi ý riêng</h2>' +
            '<p class="phase-sub">Chọn tối đa <b>1</b> trong 3 gợi ý đề xuất. Gợi ý đã mua chỉ mình bạn nhìn thấy.</p>' +
            '<div class="offer-list">' + cards + '</div>' +
            (hb.bought ? '<div class="tiny muted" style="margin-top:0.65rem">Bạn đã mua gợi ý trong vòng này. Gợi ý được thêm vào danh sách bên phải và các ô liên quan đã được đánh dấu trên vali.</div>' : '') +
            renderReadyBar(g) +
            '</section>';
    }

    function findRoundPublicHint() {
        var g = state.game, hints = state.me.hints || [];
        for (var i = hints.length - 1; i >= 0; i--) {
            if (hints[i].source === 'public' && Number(hints[i].round) === Number(g.round)) return hints[i];
        }
        return null;
    }

    function renderPublicPanel() {
        var g = state.game;
        var pub = g.publicHint || findRoundPublicHint();
        var logged = findRoundPublicHint();
        var rangeLine = '';
        if (logged && logged.groupMax > 0) {
            rangeLine = '<div class="tiny muted" style="margin-top:0.55rem">Theo các gợi ý bạn đang có, nhóm món này có giá trị <b style="color:var(--gold-bright)">' + fmtRangeVnd(logged.groupMin, logged.groupMax) + '</b>.</div>';
        }
        return '<section class="panel phase-panel" id="slotPhase" data-phase-panel="public">' +
            '<div class="phase-head"><div class="w-100 d-flex flex-column gap-1">' +
            '<h2 class="phase-title">Gợi ý chung</h2>' +
            '<p class="phase-sub">Một gợi ý miễn phí vừa được hé lộ cho <b>tất cả</b> người chơi.</p>' +
            '</div></div>' +
            (pub ? bigHintCard(pub) : '<div class="empty-note">Đang phát gợi ý chung…</div>') +
            rangeLine +
            renderReadyBar(g) +
            '</section>';
    }

    function renderAuctionPanel() {
        var g = state.game;
        var au = g.auction || { lots: [], start: 0, step: 0, extensions: 0, maxExtensions: MAX_EXT };
        var earlyUsed = !!(g.early && g.early.used);
        var auExts = num(au.extensions), auMaxExt = num(au.maxExtensions) || MAX_EXT;
        var auPips = '';
        var lotsHtml = (au.lots || []).map(function (lot, idx) {
            var p = lot.preview;
            var hasBid = num(lot.currentBid) > 0;
            var canBid = lot.canBid && !earlyUsed;
            var btn;
            if (earlyUsed) {
                btn = '<button type="button" class="btn-atv-ghost btn-sm-atv" disabled>Đã khoá</button>';
            } else if (lot.isLeader) {
                btn = '<span class="badge-atv">' + icon('check') + ' Bạn giữ giá</span>';
            } else if (!canBid) {
                btn = '<button type="button" class="btn-atv-ghost btn-sm-atv" disabled>Thiếu tín dụng</button>';
            } else {
                btn = '<button type="button" class="btn-atv-gold btn-sm-atv lot-bid-btn" data-action="bidLot" data-lot="' + esc(lot.id) + '">' +
                    (hasBid ? 'Vượt giá • ' : 'Trả giá • ') + fmtShort(lot.minNext) + '</button>';
            }
            var hist = (lot.history || []).slice(-3).map(function (h) {
                return '<span><b>' + esc(h.name) + '</b> ' + fmtShort(h.amount) + '</span>';
            }).join('');
            return '<article class="lot-card' + (lot.isLeader ? ' leading' : '') + '" style="' + tierStyle(p.tier) + '">' +
                '<div class="lot-head"><span class="lot-no">Gợi ý #' + (idx + 1) + '</span><span class="lot-stars" title="' + esc(p.tierName) + '">' + stars(p.stars || p.tier) + '</span></div>' +
                '<div class="lot-title">' + esc(p.scopeLabel) + '</div>' +
                '<div class="lot-attrs">' + attrChips(p.attrKeys, p.attrLabels) + '</div>' +
                '<div class="lot-auction-row">' +
                '<div class="lot-status">' +
                '<span class="lot-price-label">' + (hasBid ? 'Giá cao nhất' : 'Giá khởi điểm') + '</span>' +
                '<span class="lot-price">' + fmtVnd(hasBid ? lot.currentBid : au.start) + '</span>' +
                (hasBid
                    ? '<div class="lot-leader' + (lot.isLeader ? ' me' : '') + '">' + (lot.isLeader ? 'Bạn đang dẫn đầu' : 'Dẫn đầu: <b>' + esc(lot.leaderName || '—') + '</b>') + '</div>'
                    : '<div class="lot-leader">Chưa có ai trả giá • Bước giá ' + fmtShort(au.step) + '</div>') +
                '</div>' +
                '<div>' + btn + '</div>' +
                '</div>' +
                (hist ? '<div class="lot-history">' + hist + '</div>' : '') +
                '</article>';
        }).join('');

        return '<section class="panel phase-panel" id="slotPhase" data-phase-panel="auction">' +
            '<div class="phase-head"><div class="w-100 d-flex flex-column gap-1">' +
            '<h2 class="phase-title">Đấu giá gợi ý</h2>' +
            '<div class="lot-list">' + lotsHtml + '</div>' +
            '<span class="ext-pips" title="Đã dùng ' + auExts + '/' + auMaxExt + ' lần gia hạn">' + auPips + '</span></div>' +
            renderReadyBar(g) +
            '</section>';
    }

    function renderHintsPanel() {
        var hints = (state.me.hints || []).slice().reverse();
        var list = hints.length
            ? '<div class="hint-list">' + hints.map(function (h) { return hintCard(h); }).join('') + '</div>'
            : '<div class="empty-note">Chưa có gợi ý nào. Hãy mua gợi ý hoặc chờ gợi ý chung.</div>';
        return '<section class="panel" id="slotHints">' +
            '<div class="panel-head"><h3 class="panel-title">' + icon('spark') + ' Gợi ý của bạn (' + hints.length + ')</h3><span class="badge-atv dim">Riêng tư</span></div>' +
            list +
            '</section>';
    }

        function renderKnownPanel() {
        var me = state.me;
        var known = me.knownItems || [];
        var animate = pulseActive();
        var rows = known.map(function (k) {
            var kind = k.kind || (k.full ? 'full' : (k.typeId ? 'line' : (k.category ? 'category' : 'quality')));
            var q = k.quality || '';
            var hasLine = !!k.hasLine;
            var ico, name, sub, range, rangeLabel;
            if (kind === 'full' && CATALOG[k.typeId]) {
                var cat = CATALOG[k.typeId];
                ico = '<span class="known-ico q-' + esc(cat.quality || q) + '">' + icon(cat.icon) + '</span>';
                name = cat.name;
                sub = [catName(cat.category), qualName(cat.quality), k.w + '×' + k.h].join(' • ');
                range = fmtShort(k.min);
                rangeLabel = 'giá chính xác';
            } else if (kind === 'category') {
                ico = '<span class="known-ico cat-ico" style="--kc:' + esc(catColor(k.category)) + '">' + icon('cat-' + k.category) + '</span>';
                name = 'Món ' + catName(k.category);
                sub = hasLine
                    ? [k.w + '×' + k.h, (q ? 'phẩm chất ' + qualName(q) : 'chưa rõ phẩm chất'), 'chưa rõ món'].join(' • ')
                    : ['ô (' + (num(k.row) + 1) + ',' + (num(k.col) + 1) + ')', (q ? 'phẩm chất ' + qualName(q) : 'chưa rõ phẩm chất'), 'chưa rõ kích thước', 'chưa rõ món'].join(' • ');
                range = fmtRangeShort(k.min, k.max);
                rangeLabel = k.min === k.max ? 'giá' : 'khoảng giá';
            } else if (kind === 'line') {
                ico = '<span class="known-ico line-ico">' + esc(k.w) + '×' + esc(k.h) + '</span>';
                name = 'Món đường nét ' + k.w + '×' + k.h;
                sub = ['chỉ rõ kích thước', (q ? 'phẩm chất ' + qualName(q) : 'chưa rõ chủng loại'), 'chưa rõ món'].join(' • ');
                range = fmtRangeShort(k.min, k.max);
                rangeLabel = k.min === k.max ? 'giá' : 'khoảng giá';
            } else {
                ico = '<span class="known-ico qual-cell" style="--kc:' + esc(qualColor(q)) + '">1×1</span>';
                name = 'Món phẩm chất ' + qualName(q);
                sub = ['ô (' + (num(k.row) + 1) + ',' + (num(k.col) + 1) + ')', 'chưa rõ kích thước', 'chưa rõ món'].join(' • ');
                range = fmtRangeShort(k.min, k.max);
                rangeLabel = k.min === k.max ? 'giá' : 'khoảng giá';
            }
            return '<div class="known-row' + (k.latest && animate ? ' is-latest' : '') + '">' + ico +
                '<div class="known-info"><div class="known-name">' + esc(name) + '</div><div class="known-sub">' + esc(sub) + '</div></div>' +
                '<div class="known-range" title="' + esc(fmtRangeVnd(k.min, k.max)) + '">' + esc(range) + '<small>' + esc(rangeLabel) + '</small></div>' +
                '</div>';
        }).join('');

        return '<section class="panel known-panel" id="slotKnown">' +
            '<div class="panel-head"><h3 class="panel-title">' + icon('bag') + ' Danh sách món đã biết</h3><span class="badge-atv dim">' + known.length + ' món</span></div>' +
            (known.length ? '<div class="known-list">' + rows + '</div>' : '<div class="empty-note">Chưa biết món nào. Mỗi gợi ý sẽ mở khóa một phần thông tin: khung kích thước (đường nét), icon chủng loại, ô 1×1 phẩm chất hoặc đầy đủ thông tin món.</div>') +
            '</section>';
    }

    /* ---------------------------------------------------------------------- */
    /*  Vòng đấu giá vali                                                     */
    /* ---------------------------------------------------------------------- */

    function renderLeaderboard() {
        var g = state.game, f = g.final || {};
        var bids = f.bids || [];
        var latest = {};
        bids.forEach(function (b) { latest[b.playerId] = b; });
        var rows = Object.keys(latest).map(function (k) { return latest[k]; });
        rows.sort(function (a, b) { return (b.amount - a.amount) || (b.seq - a.seq); });

        var rowsHtml = rows.map(function (b, i) {
            return '<li class="bid-row' + (i === 0 ? ' top' : '') + (b.isMe ? ' me' : '') + '">' +
                '<span class="bid-rank">' + (i + 1) + '</span>' +
                '<span class="avatar ' + avatarClass(b.playerId) + '">' + esc(initialOf(b.name)) + '</span>' +
                '<div class="bid-main">' +
                '<div class="bid-name">' + esc(b.name) +
                (b.isMe ? ' <span class="tag-mini me">Bạn</span>' : '') +
                (b.isHighest ? ' <span class="tag-mini host">Cao nhất</span>' : '') +
                '</div>' +
                '<div class="bid-time">Lượt #' + esc(b.seq) + ' • ' + clockAt(b.at) + (b.isHighest ? ' • đang dẫn đầu' : '') + '</div>' +
                '</div>' +
                '<div class="bid-amount">' + fmtVnd(b.amount) + '</div>' +
                '</li>';
        }).join('');

        var feed = bids.slice().reverse().slice(0, 8).map(function (b) {
            return '<div><span><b>' + esc(b.name) + '</b> trả ' + esc(clockAt(b.at)) + '</span><span>' + fmtVnd(b.amount) + '</span></div>';
        }).join('');

        return '<section class="panel leaderboard-panel" id="leaderboardPanel" data-phase-panel="final" aria-live="polite">' +
            '<div class="panel-head"><h3 class="panel-title">' + icon('crown') + ' Bảng xếp hạng trả giá</h3><span class="badge-atv dim">' + bids.length + ' lượt</span></div>' +
            '<p class="tiny muted" style="margin:-0.35rem 0 0.7rem">Ai trả giá cao nhất khi đồng hồ về 0 sẽ thắng vali. Mỗi mức giá hợp lệ đưa tên người trả lên bảng.</p>' +
            (rows.length
                ? '<ol class="bid-board">' + rowsHtml + '</ol>'
                : '<div class="empty-note">Chưa có ai trả giá.<br>Hãy là người mở màn bằng giá sàn hoặc cao hơn!</div>') +
            (feed ? '<div class="bid-feed"><div class="bid-feed-title">Diễn biến gần đây</div><div class="bid-feed-list">' + feed + '</div></div>' : '') +
            '<p class="board-preview-note">Giá trị thật của vali nằm trong khoảng công bố <b style="color:var(--gold-bright)">' + fmtShort(state.room.level.bandMin) + ' – ' + fmtShort(state.room.level.bandMax) + '</b>. Dùng bảng gợi ý &amp; định giá bên dưới để cân nhắc mức trả.</p>' +
            '</section>';
    }

    function renderBidPanel() {
        var g = state.game, f = g.final || {}, me = state.me;
        var key = g.stageKey + '|' + f.highestBid + '|' + f.minNext + '|' + (f.highestBidderId || '');
        if (ui.bidDraftFor !== key) {
            var cur = Number(digitsOnly(ui.bidDraft) || 0);
            if (!(cur >= num(f.minNext))) ui.bidDraft = String(num(f.minNext));
            ui.bidDraftFor = key;
        }
        var draftNum = Number(digitsOnly(ui.bidDraft) || 0);
        var draftText = ui.bidDraft === '' ? '' : groupDigits(ui.bidDraft);
        var locked = !!f.isLeader || num(me.credits) < num(f.minNext) || g.phase !== 'final';
        var insufficient = num(me.credits) < num(f.minNext);
        var hasBid = num(f.highestBid) > 0;

        var inline = '';
        var inlineCls = 'bid-help';
        if (locked) {
            inlineCls += ' warn';
            inline = f.isLeader
                ? 'Bạn đang giữ giá cao nhất — không thể tự vượt giá của chính mình.'
                : (insufficient ? 'Tín dụng còn lại không đủ cho mức tối thiểu kế tiếp (' + fmtVnd(f.minNext) + ').' : 'Vòng đấu giá vali đã kết thúc.');
        } else if (!draftNum) {
            inline = 'Nhập mức giá muốn trả, hoặc dùng nút gợi ý bên dưới.';
        } else if (draftNum < num(f.minNext)) {
            inlineCls += ' warn';
            inline = 'Thấp hơn mức tối thiểu ' + fmtVnd(f.minNext) + ' — hãy tăng thêm ' + fmtVnd(num(f.minNext) - draftNum) + '.';
        } else if (draftNum > num(me.credits)) {
            inlineCls += ' warn';
            inline = 'Vượt quá tín dụng khả dụng (' + fmtVnd(me.credits) + ') một khoản ' + fmtVnd(draftNum - num(me.credits)) + '.';
        } else {
            inline = 'Hợp lệ: cao hơn mức tối thiểu ' + fmtVnd(draftNum - num(f.minNext)) + '. Bấm “Trả giá” để ghi tên lên bảng.';
        }

        var exts = num(f.extensions), maxExt = num(f.maxExtensions) || MAX_EXT;
        var pips = '';

        return '<section class="panel bid-panel" id="slotBid" data-phase-panel="final" aria-live="polite">' +
            '<div class="phase-head" style="margin-bottom:0.5rem"><div class="w-100 d-flex flex-column gap-1">' +
            '<div class="eyebrow">Vòng cuối • Tất cả người chơi</div>' +
            '<h2 class="phase-title">Đấu giá vali</h2>' +
            '</div></div>' +

            '<div class="final-hero-line">' +
            '<span class="final-current-label">' + (hasBid ? 'Giá cao nhất hiện tại' : 'Chưa có giá — giá sàn') + '</span>' +
            '</div>' +
            '<div class="final-current-amount" id="finalCurrentAmount">' + (hasBid ? fmtVnd(f.highestBid) : fmtVnd(f.startPrice)) + '</div>' +
            '<div class="final-current-holder">' + (hasBid
                ? (f.isLeader ? 'Bạn đang dẫn đầu! Hãy cảnh giác.' : 'Dẫn đầu: <b>' + esc(f.highestBidderName || '—') + '</b>')
                : 'Chưa ai trả giá. Mức khởi điểm là <b>' + fmtVnd(f.startPrice) + '</b>.') + '</div>' +

            '<div class="final-facts">' +
            '<div class="fact-box"><b>' + fmtVnd(f.startPrice) + '</b><span>Giá sàn</span></div>' +
            '<div class="fact-box"><b>+' + fmtVnd(f.increment) + '</b><span>Bước giá</span></div>' +
            '<div class="fact-box hot"><b>' + fmtVnd(me.credits) + '</b><span>Tín dụng của bạn</span></div>' +
            '</div>' +

            (f.isLeader
                ? '<div class="bid-leader-note ok" style="margin-bottom:0.6rem">' + icon('crown') + '<div>Bạn đang giữ giá cao nhất. Chờ đối thủ vượt giá để trả tiếp — mức kế tiếp tối thiểu sẽ là <b>' + fmtVnd(f.minNext) + '</b>.</div></div>'
                : '') +

            '<form id="finalBidForm" class="bid-form" autocomplete="off" novalidate>' +
            '<label class="atv-label" for="bidAmount">Mức giá của bạn (tối thiểu ' + fmtVnd(f.minNext) + ')</label>' +
            '<div class="bid-input-wrap">' +
            '<input class="atv-input" id="bidAmount" data-input="bid" type="text" inputmode="numeric" maxlength="17" placeholder="' + esc(String(num(f.minNext))) + '" value="' + esc(draftText) + '"' + (locked ? ' disabled' : '') + ' aria-describedby="bidInlineHint">' +
            '<span class="bid-currency">₫</span>' +
            '</div>' +
            '<div class="bid-quick-row">' +
            '<button type="button" class="btn-atv-ghost btn-sm-atv" data-action="bidMin"' + (locked ? ' disabled' : '') + ' title="Điền đúng mức giá tối thiểu hợp lệ">Giá thấp nhất</button>' +
            '<button type="button" class="btn-atv-ghost btn-sm-atv" data-action="bidPlus"' + (locked ? ' disabled' : '') + ' title="Cộng thêm một bước giá vào mức đang nhập">+ Bước giá</button>' +
            '</div>' +
            '<button type="submit" id="finalSubmitBtn" class="btn-atv-gold btn-lg-atv btn-block-atv"' + (locked ? ' disabled' : '') + '>' + icon('send') + ' ' + (f.isLeader ? 'Bạn đang dẫn đầu' : 'Trả giá ' + (draftNum > 0 ? fmtVnd(draftNum) : fmtVnd(f.minNext))) + '</button>' +
            '<div class="' + inlineCls + '" id="bidInlineHint" role="status">' + inline + '</div>' +
            '</form>' +
            '<span class="ext-pips" title="Đã dùng ' + exts + '/' + maxExt + ' lần gia hạn">' + pips + '</span></div>' +
            '</section>';
    }

    function renderFinalLayout() {
        return '<div class="game-shell">' + renderGameTopbar() +
            '<div class="game-grid final-mode">' +
            '<section class="area-board">' + renderBoardPanel() + '</section>' +
            '<aside class="area-side">' + renderBidPanel() + renderLeaderboard() + renderHintsPanel() + renderKnownPanel() + '</aside>' +
            '</div></div>';
    }

    /* ---------------------------------------------------------------------- */
    /*  Màn hình kết quả                                                      */
    /* ---------------------------------------------------------------------- */

    function renderResults() {
        var fin = state.finished;
        var g = state.game || {};
        var room = state.room;
        var me = state.me;
        var lv = room.level || levelById(room.levelId);
        var isHost = !!me.isHost;

        if (!fin) {
            return '<div class="results-shell"><section class="panel"><div class="empty-note">Đang tổng kết ván đấu…</div></section></div>';
        }

        var sold = !!fin.sold;
        var myCredits = num(me.credits);
        (state.players || []).forEach(function (p) { if (p.isMe) myCredits = num(p.credits); });

        var heroTitle = sold
            ? 'Chúc mừng <span>' + esc(fin.winnerName || 'người chơi') + '</span> đã thắng vali!'
            : 'Vali ế — không ai trả giá!';
        var heroSub = sold
            ? 'Chiếc vali trị giá <b>' + fmtVnd(fin.boxValue) + '</b> đã thuộc về <b>' + esc(fin.winnerName || 'người chơi') + '</b> với mức trả giá <b>' + fmtVnd(fin.winningBid) + '</b>. Toàn bộ món đồ bên trong đã được mở.'
            : 'Không ai đưa ra mức giá hợp lệ trong vòng cuối, nên vali vẫn nằm trong két. Mọi người chỉ mất phần chi phí đã dùng.';

        var myNetCls = fin.myNet > 0 ? 'good' : (fin.myNet < 0 ? 'bad' : '');
        var hero = '<section class="results-hero">' +
            '<div class="rh-eyebrow eyebrow">' + icon('spark') + ' Ván đấu kết thúc • ' + esc(lv.name) + '</div>' +
            '<h1>' + heroTitle + '</h1>' +
            '<p class="rh-sub">' + heroSub + '</p>' +
            '<div class="rh-stats">' +
            '<div class="rh-stat gold"><span>Giá trị vali</span><b>' + fmtVnd(fin.boxValue) + '</b></div>' +
            '<div class="rh-stat"><span>Giá trúng</span><b>' + (sold ? fmtVnd(fin.winningBid) : 'Không bán') + '</b></div>' +
            '<div class="rh-stat ' + myNetCls + '"><span>Lãi / lỗ ròng của bạn</span><b>' + fmtVndSigned(fin.myNet) + '</b></div>' +
            '<div class="rh-stat"><span>Tín dụng còn lại của bạn</span><b>' + fmtVnd(myCredits) + '</b></div>' +
            '</div>' +
            '<div class="rh-actions">' +
            (isHost
                ? '<button type="button" class="btn-atv-gold btn-lg-atv" data-action="rematch">' + icon('play') + ' Ván mới (tái đấu)</button>' +
                  '<button type="button" class="btn-atv-ghost" data-action="toLobby">' + icon('users') + ' Về phòng chờ</button>'
                : '<span class="badge-atv">' + icon('clock') + ' Chờ chủ phòng chọn ván mới hoặc về phòng chờ…</span>') +
            '<button type="button" class="btn-atv-danger" data-action="leaveRoom">' + icon('logout') + ' Rời phòng</button>' +
            '</div>' +
            (sold ? '<div class="confetti-strip" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>' : '') +
            '</section>';

        var settle = (fin.players || []).slice().sort(function (a, b) {
            if (a.isWinner !== b.isWinner) return a.isWinner ? -1 : 1;
            return (b.net - a.net);
        }).map(function (p) {
            var tags = '';
            if (p.isWinner) tags += '<span class="tag-mini host">Người thắng</span>';
            if (p.isMe) tags += '<span class="tag-mini me">Bạn</span>';
            if (p.isHost) tags += '<span class="tag-mini">Chủ phòng</span>';
            if (!p.isWinner) tags += '<span class="tag-mini">Không thắng</span>';
            var cls = 'settle-card' + (p.isWinner ? ' winner' : '') + (p.isMe ? ' me' : '');
            return '<div class="' + cls + '">' +
                '<div class="settle-head">' +
                '<span class="avatar ' + avatarClass(p.playerId) + '">' + esc(initialOf(p.name)) + '</span>' +
                '<div class="player-meta"><div class="player-name">' + esc(p.name) + '</div><div class="player-tags">' + tags + '</div></div>' +
                '<div class="settle-net ' + (p.net > 0 ? 'pos' : (p.net < 0 ? 'neg' : '')) + '">' + fmtVndSigned(p.net) + '<small>Lãi / lỗ ròng</small></div>' +
                '</div>' +
                '<div class="settle-rows">' +
                '<div><span>Phí vào sảnh</span><b>' + fmtVnd(p.entryFee) + '</b></div>' +
                '<div><span>Gợi ý đã mua</span><b>' + fmtVnd(p.hintsCost) + '</b></div>' +
                '<div><span>Gợi ý thắng đấu giá</span><b>' + fmtVnd(p.auctionCost) + '</b></div>' +
                '<div><span>Phí đấu giá sớm</span><b>' + fmtVnd(p.earlyCost) + '</b></div>' +
                '<div class="row-strong"><span>Tổng chi phí</span><b>' + fmtVnd(p.totalExpenses) + '</b></div>' +
                '<div><span>Giá trúng vali</span><b>' + (p.isWinner ? fmtVnd(p.winningBid) : '—') + '</b></div>' +
                '<div><span>Giá trị vali nhận</span><b>' + (p.isWinner ? fmtVnd(p.valueWon) : '—') + '</b></div>' +
                '<div><span>Tín dụng còn lại</span><b>' + fmtVnd(p.credits) + '</b></div>' +
                '</div>' +
                '</div>';
        }).join('');

        var items = (fin.items || []).slice().sort(function (a, b) { return b.price - a.price; }).map(function (it) {
            var cat = CATALOG[it.typeId] || {};
            return '<div class="item-reveal-row">' +
                '<span class="known-ico q-' + esc(it.quality) + '">' + icon(cat.icon || it.typeId) + '</span>' +
                '<div class="known-info"><div class="ir-name">' + esc(it.name || cat.name || it.typeId) + '</div>' +
                '<div class="ir-sub">' + esc(catName(it.category)) + ' • ' + esc(qualName(it.quality)) + ' • ' + esc(it.w) + '×' + esc(it.h) + ' • ô (' + (it.row + 1) + ',' + (it.col + 1) + ')</div></div>' +
                '<div class="ir-price">' + fmtVnd(it.price) + '</div>' +
                '</div>';
        }).join('');

        var boardData = g.board || { cols: BOOT.cols || 10, rows: BOOT.rows || 12, items: [] };

        return '<div class="results-shell">' +
            '<div class="topbar">' +
            '<div class="topbar-left">' +
            '<a class="brand" href="./"><span class="brand-mark">' + icon('bag') + '</span><span class="brand-name">Auction<span>TheVali</span></span></a>' +
            '<span class="badge-atv teal">' + esc(room.code) + '</span>' +
            '<span class="badge-atv" style="color:' + esc(lv.accent) + ';border-color:color-mix(in srgb, ' + esc(lv.accent) + ' 45%, transparent)">' + esc(lv.name) + '</span>' +
            '</div>' +
            '<div class="topbar-right">' +
            '<button type="button" class="btn-atv-ghost btn-sm-atv" data-action="openCatalog">' + icon('tag') + ' Danh mục &amp; giá</button>' +
            '<button type="button" class="btn-atv-ghost btn-sm-atv" data-action="openRules">' + icon('help') + ' Luật chơi</button>' +
            '</div>' +
            '</div>' +

            hero +

            '<div class="results-grid">' +
            '<section class="panel board-panel">' +
            '<div class="board-head"><div><div class="eyebrow">Toàn bộ vali ' + esc(boardData.cols) + '×' + esc(boardData.rows) + '</div><h2 class="panel-title" style="margin-top:0.25rem">' + icon('bag') + ' Vali đã mở</h2></div><span class="badge-atv">' + (fin.items || []).length + ' món</span></div>' +
            renderBoard(boardData) + boardLegend() +
            '</section>' +
            '<section class="panel">' +
            '<div class="panel-head"><h2 class="panel-title">' + icon('coin') + ' Quyết toán người chơi</h2><span class="badge-atv dim">' + fin.players.length + ' người</span></div>' +
            '<div class="settle-list">' + settle + '</div>' +
            '</section>' +
            '</div>' +

            '<section class="panel">' +
            '<div class="panel-head"><h2 class="panel-title">' + icon('tag') + ' Danh sách món đồ trong vali</h2><span class="badge-atv dim">' + (fin.items || []).length + ' món</span></div>' +
            '<div class="items-reveal-grid">' + items + '</div>' +
            '<div class="items-total-line"><span>Tổng giá trị các món bên trong (đúng bằng số tiền người thắng nhận được)</span><b>' + fmtVnd(fin.boxValue) + '</b></div>' +
            '</section>' +

            '<p class="tiny muted" style="text-align:center;margin:0.95rem 0 0;line-height:1.6">' +
            '<b style="color:var(--cream)">Cách tính lãi/lỗ ròng:</b> Giá trị vali nhận được − Giá trúng − (Phí vào sảnh + Gợi ý đã mua + Gợi ý thắng đấu giá + Phí đấu giá sớm). Người không thắng lỗ đúng số chi phí đã chi.<br>' +
            'Tín dụng cuối cùng = ' + fmtVnd(BOOT.startCredit || 0) + ' − tổng chi phí − giá trúng (nếu thắng). Giá trị vali là phần thưởng riêng, không cộng vào tín dụng.</p>' +
            '</div>';
    }

    /* ---------------------------------------------------------------------- */
    /*  Vẽ giao diện & giữ tiêu điểm                                          */
    /* ---------------------------------------------------------------------- */

    function patchSlot(id, html) {
        if (ui.slotHtml[id] === html) return;
        var el = document.getElementById(id);
        if (!el) return;
        var scrollMap = {};
        var oldScrollers = el.querySelectorAll('.hint-list, .known-list, .bid-feed-list');
        for (var i = 0; i < oldScrollers.length; i++) {
            scrollMap[oldScrollers[i].className] = oldScrollers[i].scrollTop;
        }
        var tmp = document.createElement('div');
        tmp.innerHTML = html;
        var next = tmp.firstElementChild;
        if (!next) return;
        el.replaceWith(next);
        ui.slotHtml[id] = html;
        var newScrollers = next.querySelectorAll('.hint-list, .known-list, .bid-feed-list');
        for (var j = 0; j < newScrollers.length; j++) {
            var top = scrollMap[newScrollers[j].className];
            if (top) newScrollers[j].scrollTop = top;
        }
    }

    function renderPlaying() {
        var g = state.game;
        var phase = g.phase;
        var isFinal = phase === 'final';
        var mode = state.room.code + '|' + (isFinal ? 'final' : 'normal');

        if (ui.shellMode !== mode || !document.getElementById('slotBoard')) {
            viewRoot.innerHTML = '<div class="game-shell">' +
                '<header class="game-topbar panel" id="slotTopbar"></header>' +
                '<div class="game-grid' + (isFinal ? ' final-mode' : '') + '">' +
                '<section class="area-board"><section class="panel board-panel" id="slotBoard"></section></section>' +
                '<aside class="area-side">' +
                (isFinal
                    ? '<section class="panel bid-panel" id="slotBid"></section><section class="panel leaderboard-panel" id="leaderboardPanel"></section>'
                    : '<section class="panel phase-panel" id="slotPhase"></section>') +
                '</aside></div>' +
                '<div class="info-backdrop" id="infoBackdrop" data-action="closeInfo" aria-hidden="true"></div>' +
                '<button type="button" class="info-edge-tab" id="infoEdgeTab" data-action="toggleInfo" aria-controls="infoDrawer" aria-expanded="false">' +
                icon('spark') +
                '<span class="info-edge-label">Thông tin đã có</span>' +
                '<span class="info-edge-count" id="infoEdgeCount" hidden></span>' +
                '</button>' +
                '<aside class="info-drawer" id="infoDrawer" aria-label="Thông tin đã có" aria-hidden="true">' +
                '<div class="info-drawer-head">' +
                '<h3 class="panel-title">' + icon('spark') + ' Thông tin đã có</h3>' +
                '<button type="button" class="btn-atv-ghost btn-sm-atv info-drawer-close" data-action="closeInfo" aria-label="Đóng thông tin đã có">×</button>' +
                '</div>' +
                '<div class="info-drawer-body">' +
                '<section class="panel" id="slotHints"></section>' +
                '<section class="panel known-panel" id="slotKnown"></section>' +
                '</div>' +
                '</aside>' +
                '</div>';
            ui.shellMode = mode;
            ui.slotHtml = {};
        }

        patchSlot('slotTopbar', renderGameTopbar());
        patchSlot('slotBoard', renderBoardPanel());
        if (isFinal) {
            patchSlot('slotBid', renderBidPanel());
            patchSlot('leaderboardPanel', renderLeaderboard());
        } else {
            var center = phase === 'hint_buy' ? renderHintBuyPanel()
                : (phase === 'public' ? renderPublicPanel() : renderAuctionPanel());
            patchSlot('slotPhase', center);
        }
        patchSlot('slotHints', renderHintsPanel());
        patchSlot('slotKnown', renderKnownPanel());
        seenHintsReady = true;
        syncTimerDom();
        syncInfoDrawerDom();
        refreshBoardTooltip();
    }

    function syncInfoDrawerDom() {
        var drawer = document.getElementById('infoDrawer');
        var tab = document.getElementById('infoEdgeTab');
        var backdrop = document.getElementById('infoBackdrop');
        var open = !!ui.infoOpen;
        if (drawer) {
            drawer.classList.toggle('is-open', open);
            drawer.setAttribute('aria-hidden', open ? 'false' : 'true');
        }
        if (backdrop) {
            backdrop.classList.toggle('is-open', open);
            backdrop.setAttribute('aria-hidden', open ? 'false' : 'true');
        }
        if (tab) {
            tab.classList.toggle('is-open', open);
            tab.setAttribute('aria-expanded', open ? 'true' : 'false');
            var hCount = (state && state.me && state.me.hints) ? state.me.hints.length : 0;
            var kCount = (state && state.me && state.me.knownItems) ? state.me.knownItems.length : 0;
            var meta = 'Thông tin đã có (' + hCount + ' gợi ý, ' + kCount + ' món đã biết)';
            tab.setAttribute('aria-label', meta);
            tab.setAttribute('title', meta);
            var badge = document.getElementById('infoEdgeCount');
            if (badge) {
                badge.textContent = String(hCount);
                badge.hidden = hCount === 0;
            }
        }
    }

    function render() {
        if (!roomCode || !state) {
            ui.shellMode = '';
            ui.slotHtml = {};
            viewRoot.innerHTML = renderLanding();
            restoreFocus();
            return;
        }
        var status = state.room && state.room.status;
        if (status === 'lobby') {
            ui.shellMode = '';
            ui.slotHtml = {};
            viewRoot.innerHTML = renderLobby();
        } else if (state.game && (state.game.phase === 'finished' || status === 'finished')) {
            ui.shellMode = '';
            ui.slotHtml = {};
            viewRoot.innerHTML = renderResults();
        } else {
            renderPlaying();
        }
        document.title = (state.room && state.room.code ? state.room.code + ' • ' : '') + 'AuctionTheVali — Trùm đấu giá vali';
        afterRender();
        restoreFocus();
    }


    /* Chỉ chạy hiệu ứng xuất hiện khi bảng hành động thực sự đổi giai đoạn */
    function afterRender() {
        if (state && state.room && state.room.status === 'playing' && state.game) {
            var g = state.game;
            var key = state.room.code + '|' + g.stageKey + '|' + (g.early && g.early.used ? 'e' : '');
            if (key !== ui.lastPanelKey) {
                var panels = viewRoot.querySelectorAll('[data-phase-panel]');
                for (var i = 0; i < panels.length; i++) panels[i].classList.add('reveal-flash');
                ui.lastPanelKey = key;
            }
        } else {
            ui.lastPanelKey = '';
        }
    }

    function restoreFocus() {
        if (!lastFocusId) return;
        var el = document.getElementById(lastFocusId);
        if (!el || el.disabled) { lastFocusId = ''; lastBidFocus = null; return; }
        try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) { /* bỏ qua */ } }
        if (lastBidFocus && lastFocusId === lastBidFocus.id) {
            try { el.setSelectionRange(lastBidFocus.pos, lastBidFocus.pos); } catch (e3) { /* bỏ qua */ }
        }
    }

    viewRoot.addEventListener('focusin', function (ev) {
        var el = ev.target;
        if (!el || !el.id) return;
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
            lastFocusId = el.id;
            if (el.dataset && el.dataset.input === 'bid') {
                lastBidFocus = { id: el.id, pos: el.selectionStart == null ? el.value.length : el.selectionStart };
            }
        }
    });

    viewRoot.addEventListener('focusout', function (ev) {
        var el = ev.target;
        if (el && el.id && el.id === 'bidAmount') {
            lastBidFocus = { id: el.id, pos: el.selectionStart == null ? el.value.length : el.selectionStart };
        }
    });

    /* ---------------------------------------------------------------------- */
    /*  Đồng hồ đếm ngược (chạy mỗi khung hình)                               */
    /* ---------------------------------------------------------------------- */

    function syncTimerDom() {
        if (!state || !state.room || state.room.status !== 'playing' || !state.game) return;
        var g = state.game;
        var ended = g.phaseEndsAt;
        var rem = ended - serverNowEst();
        var total = (g.phase === 'final' && g.final)
            ? (ended - num(g.final.startedAt || g.phaseStartedAt))
            : (ended - num(g.phaseStartedAt));
        total = Math.max(1, total);
        var ratio = Math.max(0, Math.min(1, rem / total));
        var ring = document.getElementById('timerRing');
        if (ring) {
            var box = ring.parentElement;
            ring.style.setProperty('--p', ratio.toFixed(4));
            var numEl = document.getElementById('timerNum');
            if (numEl) numEl.textContent = String(rem <= 0 ? 0 : Math.min(99, Math.ceil(rem / 1000)));
            if (box) {
                var extInPhase = (g.phase === 'auction' && g.auction && num(g.auction.extensions) > 0)
                    || (g.phase === 'final' && g.final && num(g.final.extensions) > 0);
                box.classList.toggle('urgent', rem > 0 && rem <= ANTI_SNIPE_MS);
                box.classList.toggle('extended', !!(extInPhase && rem > 0));
            }
        }
        if (rem <= 60) {
            var key = g.stageKey + '|' + ended;
            if (lastExpireKey !== key) {
                lastExpireKey = key;
                pollNow(true);
            }
        }
    }

    function tick() {
        try { syncTimerDom(); } catch (e) { /* không để lỗi vẽ làm dừng đồng hồ */ }
        window.requestAnimationFrame(tick);
    }


    /* ---------------------------------------------------------------------- */
    /*  Vòng đời phòng & đồng bộ trạng thái                                   */
    /* ---------------------------------------------------------------------- */

    var resumeMode = false;

    function stopPolling() {
        if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    }

    function scheduleNext() {
        stopPolling();
        if (!roomCode || !token) return;
        var delay = (state && state.room && state.room.status === 'playing') ? 420 : 950;
        if (document.hidden) delay = Math.max(delay, 800);
        pollTimer = setTimeout(function () { pollTimer = null; pollNow(false); }, delay);
    }

    function pollNow(force) {
        if (!roomCode || !token) return Promise.resolve();
        if (polling) { if (force) pollQueued = true; return Promise.resolve(); }
        polling = true;
        var query = { code: roomCode };
        if (!force && state) query.since = state.rev;

        return apiGet('state', query).then(function (res) {
            syncClock(res);
            var data = res.data || {};
            if (res.status === 200 && data.ok) {
                setNet(true);
                if (data.unchanged) {
                    if (state && state.room && state.room.status === 'playing' && state.game && typeof data.phaseEndsAt === 'number') {
                        state.game.phaseEndsAt = data.phaseEndsAt;
                    }
                    if (state) state.serverNow = data.serverNow;
                } else {
                    applyState(data, true);
                }
            } else if (data.error && (res.status === 404 || res.status === 403 || res.status === 400)) {
                if (resumeMode && !state) {
                    resetToLanding('');
                } else {
                    resetToLanding(data.error);
                }
            } else {
                setNet(false);
            }
        }).catch(function () {
            setNet(false);
        }).then(function () {
            polling = false;
            if (pollQueued) { pollQueued = false; pollNow(true); return; }
            if (roomCode && token) scheduleNext();
        });
    }

    function resetToLanding(msg) {
        stopPolling();
        roomCode = '';
        state = null;
        resumeMode = false;
        seenHints = {};
        seenHintsReady = false;
        ui.bidDraft = '';
        ui.bidDraftFor = '';
        ui.landingBusy = false;
        ui.landingError = msg || '';
        ui.joinCode = '';
        lastFocusId = '';
        lastExpireKey = '';
        pollQueued = false;
        ui.lastPanelKey = '';
        ui.infoOpen = false;
        resetPulseTracking();
        lsDel(LS.room);
        if (msg) toast(msg, 'error', 5000);
        render();
        window.scrollTo(0, 0);
    }

    function enterRoom(code, opts) {
        opts = opts || {};
        roomCode = code;
        resumeMode = opts.resume !== false;
        lsSet(LS.room, roomCode);
        state = null;
        seenHints = {};
        seenHintsReady = false;
        ui.bidDraft = '';
        ui.bidDraftFor = '';
        ui.landingError = '';
        lastFocusId = '';
        lastExpireKey = '';
        lastBidFocus = null;
        pollQueued = false;
        ui.lastPanelKey = '';
        ui.infoOpen = false;
        resetPulseTracking();
        return pollNow(true);
    }

    function resetPulseTracking() {
        if (ui.pulseTimer) { clearTimeout(ui.pulseTimer); ui.pulseTimer = null; }
        ui.pulseHintId = '';
        ui.lastLatestHintId = '';
    }

    function applyState(data, notify) {
        var prev = state;
        if (prev && prev.room && data.room) {
            var wasFinished = prev.room.status === 'finished';
            var nowPlaying = data.room.status === 'playing';
            if (prev.room.code !== data.room.code || (wasFinished && nowPlaying)) {
                seenHints = {};
                seenHintsReady = false;
                ui.bidDraft = '';
                ui.bidDraftFor = '';
                lastFocusId = '';
                lastBidFocus = null;
                ui.infoOpen = false;
                resetPulseTracking();
            }
        }
        state = data;
        var newLatest = latestHintSig(data.me);
        if (newLatest && newLatest !== ui.lastLatestHintId) {
            ui.lastLatestHintId = newLatest;
            startLatestPulse(newLatest);
        } else if (!newLatest) {
            ui.lastLatestHintId = '';
            ui.pulseHintId = '';
        }
        if (notify !== false) {
            try { diffNotify(prev, data); } catch (e) { /* thông báo không được làm hỏng giao diện */ }
        }
        render();
    }

    function diffNotify(prev, next) {
        if (!prev || !prev.room || !next || !next.room) return;
        var me = next.me || { id: '' };

        /* Vào phòng chờ: có người mới / rời đi / đổi cấp */
        if (prev.room.status === 'lobby' && next.room.status === 'lobby') {
            var pc = (prev.players || []).length, nc = (next.players || []).length;
            if (nc > pc) {
                var np = next.players[nc - 1];
                if (np) toast(np.name + ' đã vào phòng.', 'info');
            } else if (nc < pc) {
                toast('Một người chơi đã rời phòng.', 'info');
            }
            if (prev.room.levelId !== next.room.levelId) {
                toast('Cấp độ sảnh đã đổi thành ' + next.room.level.name + '.', 'info');
            }
            return;
        }

        var pg = prev.game, ng = next.game;

        if (prev.room.status === 'lobby' && next.room.status === 'playing') {
            toast('Ván đấu bắt đầu! Chúc bạn may mắn.', 'success');
            window.scrollTo(0, 0);
            return;
        }
        if (prev.room.status === 'finished' && next.room.status === 'playing') {
            toast('Ván mới đã bắt đầu! Chúc bạn may mắn.', 'success');
            window.scrollTo(0, 0);
            return;
        }
        if (prev.room.status === 'finished' && next.room.status === 'lobby') {
            if (!(next.me && next.me.isHost)) toast('Chủ phòng đã đưa phòng về sảnh chờ.', 'info');
            window.scrollTo(0, 0);
            return;
        }

        if (!pg || !ng) {
            if (prev.room.status === 'playing' && next.room.status === 'finished' && next.finished) {
                notifyFinished(next.finished);
            }
            return;
        }

        /* Đấu giá sớm vừa được kích hoạt */
        if (!(pg.early && pg.early.used) && ng.early && ng.early.used) {
            if (ng.early.byId === me.id) {
                toast('Bạn đã kích hoạt đấu giá sớm! Nhận ' + ng.early.hintCount + ' gợi ý riêng tư, chuẩn bị vào vòng đấu giá vali.', 'success', 5200);
            } else {
                toast((ng.early.byName || 'Một người chơi') + ' đã kích hoạt đấu giá sớm — cả phòng sắp vào vòng đấu giá vali!', 'warn', 5000);
            }
        }

        /* Chuyển giai đoạn / vòng */
        if (pg.stageKey !== ng.stageKey) {
            window.scrollTo(0, 0);
            if (ng.phase === 'final' && pg.phase !== 'final') {
                toast('Vòng đấu giá vali bắt đầu! Hãy chốt mức giá của bạn.', 'warn', 4600);
            } else if (ng.phase === 'auction' && pg.phase === 'public') {
                toast('Giai đoạn đấu giá gợi ý bắt đầu — 3 gợi ý đang chờ người trả giá.', 'info');
            } else if (ng.phase === 'public' && pg.phase === 'hint_buy') {
                toast('Gợi ý chung vừa được hé lộ cho tất cả người chơi.', 'info');
            } else if (ng.phase === 'hint_buy' && Number(ng.round) > Number(pg.round)) {
                toast('Vòng ' + ng.round + ' bắt đầu: mua gợi ý trước khi hết giờ!', 'info');
            } else if (ng.phase === 'hint_buy' && Number(ng.round) === Number(pg.round) && ng.ready && ng.ready.total > 0) {
                toast('Giai đoạn mới đã bắt đầu.', 'info');
            }
        }

        /* Bị vượt giá / gia hạn thời gian trong đấu giá gợi ý */
        if (pg.phase === 'auction' && ng.phase === 'auction' && Number(pg.round) === Number(ng.round) && pg.auction && ng.auction) {
            (pg.auction.lots || []).forEach(function (pl, i) {
                var nl = (ng.auction.lots || [])[i];
                if (!nl || !pl.isLeader) return;
                if (!nl.isLeader && num(nl.currentBid) > num(pl.currentBid)) {
                    toast('Bạn bị vượt giá ở gợi ý #' + (i + 1) + ' — ' + fmtVnd(pl.currentBid) + ' đã được hoàn lại.', 'warn', 4400);
                }
            });
            if (num(ng.auction.extensions) > num(pg.auction.extensions)) {
                toast('Gia hạn chống bắn tỉa: có giá mới trong ' + Math.round(ANTI_SNIPE_MS / 1000) + ' giây cuối, đồng hồ cộng thêm ' + Math.round(EXTEND_MS / 1000) + ' giây (lần ' + ng.auction.extensions + '/' + (num(ng.auction.maxExtensions) || MAX_EXT) + ')!', 'info', 4200);
            }
        }

        /* Diễn biến trả giá vali */
        if (pg.phase === 'final' && ng.phase === 'final' && Number(pg.round) === Number(ng.round) && pg.final && ng.final) {
            var pf = pg.final, nf = ng.final;
            var pfBids = pf.bids || [], nfBids = nf.bids || [];
            if (nfBids.length > pfBids.length) {
                var lastBid = nfBids[nfBids.length - 1];
                if (lastBid.playerId === me.id) {
                    toast('Bạn đã trả ' + fmtVnd(lastBid.amount) + ' và đang dẫn đầu!', 'success');
                } else if (pf.highestBidderId === me.id) {
                    toast(lastBid.name + ' vừa vượt giá bạn với ' + fmtVnd(lastBid.amount) + '! Trả tiếp nếu bạn muốn.', 'warn', 5200);
                }
            }
            if (num(nf.extensions) > num(pf.extensions)) {
                toast('Gia hạn chống bắn tỉa: có giá mới trong ' + Math.round(ANTI_SNIPE_MS / 1000) + ' giây cuối, đồng hồ cộng thêm ' + Math.round(EXTEND_MS / 1000) + ' giây (lần ' + nf.extensions + '/' + (num(nf.maxExtensions) || MAX_EXT) + ')!', 'info', 4200);
            }
        }

        /* Kết thúc ván */
        if (prev.room.status === 'playing' && next.room.status === 'finished') {
            if (next.finished) notifyFinished(next.finished);
        }
    }

    function notifyFinished(fin) {
        if (fin.sold) {
            if (fin.isWinner) toast('Bạn đã thắng vali với giá ' + fmtVnd(fin.winningBid) + '!', 'success', 6000);
            else toast((fin.winnerName || 'Một người chơi') + ' đã thắng vali với giá ' + fmtVnd(fin.winningBid) + '.', 'info', 5200);
        } else {
            toast('Ván kết thúc: không ai trả giá nên vali ế.', 'warn', 5200);
        }
        window.scrollTo(0, 0);
    }

    function handleActionError(res) {
        var data = res.data || {};
        var msg = data.error || 'Không thực hiện được thao tác.';
        if (res.status === 404 && /Không tìm thấy phòng/i.test(msg)) { resetToLanding(msg); return; }
        if (res.status === 403 && /không còn trong phòng|Không tìm thấy người chơi/i.test(msg)) { resetToLanding(msg); return; }
        toast(msg, res.status === 409 ? 'warn' : 'error');
    }

    function actionPost(action, body, opts) {
        if (busy) return Promise.resolve(null);
        opts = opts || {};
        busy = true;
        var btn = opts.triggerBtn || null;
        if (btn && btn.isConnected) btn.classList.add('is-loading');
        var payload = Object.assign({ code: roomCode }, body || {});
        return apiPost(action, payload).then(function (res) {
            busy = false;
            if (btn && btn.isConnected) btn.classList.remove('is-loading');
            syncClock(res);
            var data = res.data || {};
            if (res.status === 200 && data.ok) {
                if (typeof opts.onOk === 'function') {
                    try { opts.onOk(data); } catch (e) { /* bỏ qua */ }
                }
                pollNow(true);
                return data;
            }
            handleActionError(res);
            pollNow(true);
            return null;
        }).catch(function () {
            busy = false;
            if (btn && btn.isConnected) btn.classList.remove('is-loading');
            setNet(false);
            toast('Không kết nối được máy chủ. Vui lòng thử lại.', 'error');
            scheduleNext();
            return null;
        });
    }

    /* ---------------------------------------------------------------------- */
    /*  Hành động người chơi                                                  */
    /* ---------------------------------------------------------------------- */

    function createRoom() {
        if (busy || ui.landingBusy) return;
        ui.landingError = '';
        var name = String(ui.name || '').trim();
        if (!name) {
            ui.landingError = 'Vui lòng nhập tên hiển thị của bạn.';
            render();
            focusEl('nameInput');
            return;
        }
        ui.name = name;
        lsSet(LS.name, name);
        ui.landingBusy = true;
        render();
        apiPost('create', { name: name, levelId: Number(ui.levelId) || 1 }).then(function (res) {
            syncClock(res);
            var data = res.data || {};
            if (res.status === 200 && data.ok) {
                ui.landingBusy = false;
                enterRoom(data.code, { resume: false });
                return;
            }
            ui.landingBusy = false;
            ui.landingError = data.error || 'Không tạo được phòng. Vui lòng thử lại.';
            render();
            focusEl(ui.joinCode ? 'joinCodeInput' : 'nameInput');
        }).catch(function () {
            ui.landingBusy = false;
            ui.landingError = 'Không kết nối được máy chủ. Kiểm tra rằng máy chủ PHP đang chạy rồi thử lại.';
            render();
        });
    }

    function joinRoom() {
        if (busy || ui.landingBusy) return;
        ui.landingError = '';
        var name = String(ui.name || '').trim();
        var code = String(ui.joinCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
        ui.joinCode = code;
        if (!/^[A-Z0-9]{6}$/.test(code)) {
            ui.landingError = 'Mã phòng gồm đúng 6 ký tự chữ và số (ví dụ ABC123).';
            render();
            focusEl('joinCodeInput');
            return;
        }
        if (!name) {
            ui.landingError = 'Vui lòng nhập tên hiển thị của bạn trước khi vào phòng.';
            render();
            focusEl('nameInput');
            return;
        }
        ui.name = name;
        lsSet(LS.name, name);
        ui.landingBusy = true;
        render();
        apiPost('join', { code: code, name: name }).then(function (res) {
            syncClock(res);
            var data = res.data || {};
            if (res.status === 200 && data.ok) {
                ui.landingBusy = false;
                enterRoom(data.code, { resume: false });
                return;
            }
            ui.landingBusy = false;
            ui.landingError = data.error || 'Không vào được phòng.';
            render();
        }).catch(function () {
            ui.landingBusy = false;
            ui.landingError = 'Không kết nối được máy chủ. Kiểm tra rằng máy chủ PHP đang chạy rồi thử lại.';
            render();
        });
    }

    function leaveNow() {
        if (busy) return;
        busy = true;
        apiPost('leave', { code: roomCode }).then(function (res) {
            syncClock(res);
            busy = false;
            if (res.status === 200 && res.data && res.data.ok) {
                resetToLanding('');
                toast('Bạn đã rời phòng.', 'info');
            } else {
                handleActionError(res);
            }
        }).catch(function () {
            busy = false;
            toast('Không kết nối được máy chủ để rời phòng. Vui lòng thử lại.', 'error');
        });
    }

    function askLeave() {
        if (!state) return;
        var isLobbyHost = state.room.status === 'lobby' && state.me.isHost;
        showConfirm({
            title: 'Rời phòng?',
            body: '<p class="confirm-body-text">Bạn sẽ rời phòng <span class="confirm-highlight">' + esc(roomCode) + '</span>.' +
                (isLobbyHost ? ' Quyền chủ phòng sẽ được giao cho người kế tiếp.' : '') +
                (state.room.status === 'finished' ? ' Kết quả ván vẫn được giữ cho những người ở lại.' : '') + '</p>',
            okText: 'Rời phòng',
            danger: true,
            onOk: function () { leaveNow(); }
        });
    }

    function askEarly() {
        var g = state && state.game;
        if (!g || !g.early) return;
        var e = g.early;
        if (!e.available || e.used) return;
        if (!e.canAfford) {
            toast('Bạn không đủ tín dụng cho phí đấu giá sớm (' + fmtVnd(e.feeNow) + ').', 'warn');
            return;
        }
        showConfirm({
            title: 'Kích hoạt đấu giá sớm?',
            body: '<p class="confirm-body-text">Bạn trả ngay <span class="confirm-highlight">' + fmtVnd(e.feeNow) + '</span> để nhận <span class="confirm-highlight">' + e.hintsNow + ' gợi ý riêng tư</span> (chỉ bạn nhìn thấy).</p>' +
                '<p class="confirm-body-text" style="margin-top:0.45rem">Sau tối đa ' + (EARLY_CUT_MS / 1000).toString().replace('.', ',') + ' giây, giai đoạn hiện tại khép lại và cả phòng vào thẳng <span class="confirm-highlight">vòng đấu giá vali</span>. Mỗi ván chỉ một người kích hoạt được.</p>',
            okText: 'Kích hoạt • ' + fmtVnd(e.feeNow),
            onOk: function () {
                var gg = state && state.game;
                if (!gg || gg.phase === 'final') return;
                actionPost('early', { stageKey: gg.stageKey });
            }
        });
    }

    function askRematch() {
        showConfirm({
            title: 'Bắt đầu ván mới?',
            body: '<p class="confirm-body-text">Một chiếc vali mới sẽ được tạo và tất cả người chơi nhận lại <span class="confirm-highlight">' + fmtVnd(BOOT.startCredit || 0) + '</span> tín dụng (trừ phí vào sảnh). Ván hiện tại sẽ kết thúc.</p>',
            okText: 'Bắt đầu ván mới',
            onOk: function () {
                actionPost('rematch', {}); /* thông báo "Ván mới đã bắt đầu!" do diffNotify hiển thị */
            }
        });
    }

    function askToLobby() {
        showConfirm({
            title: 'Về phòng chờ?',
            body: '<p class="confirm-body-text">Tất cả người chơi trở về phòng chờ để đổi cấp độ sảnh hoặc chờ thêm người. Ván hiện tại sẽ khép lại.</p>',
            okText: 'Về phòng chờ',
            onOk: function () {
                actionPost('toLobby', {}, {
                    onOk: function () { toast('Đã trở về phòng chờ.', 'info'); }
                });
            }
        });
    }

    function setBidDraft(val, focus) {
        var g = state && state.game;
        if (!g || g.phase !== 'final' || !g.final) return;
        var credits = num(state.me.credits);
        var v = Math.round(num(val));
        if (v > credits) v = credits;
        if (v > 999999999999) v = 999999999999;
        ui.bidDraft = v > 0 ? String(v) : '';
        var input = document.getElementById('bidAmount');
        if (input && !input.disabled) {
            input.value = groupDigits(ui.bidDraft);
            if (focus !== false) {
                try { input.focus({ preventScroll: true }); } catch (e) { /* bỏ qua */ }
                try { input.setSelectionRange(input.value.length, input.value.length); } catch (e2) { /* bỏ qua */ }
                lastFocusId = 'bidAmount';
                lastBidFocus = { id: 'bidAmount', pos: input.value.length };
            }
        }
        updateBidInline();
    }

    function updateBidInline() {
        var g = state && state.game;
        if (!g || g.phase !== 'final' || !g.final) return;
        var f = g.final;
        var credits = num(state.me.credits);
        var minNext = num(f.minNext);
        var locked = !!f.isLeader || credits < minNext;
        var draftNum = Number(digitsOnly(ui.bidDraft) || 0);
        var hint = document.getElementById('bidInlineHint');
        if (hint) {
            var txt, warn = false;
            if (locked) {
                warn = true;
                txt = f.isLeader
                    ? 'Bạn đang giữ giá cao nhất — không thể tự vượt giá của chính mình.'
                    : 'Tín dụng còn lại không đủ cho mức tối thiểu kế tiếp (' + fmtVnd(minNext) + ').';
            } else if (!draftNum) {
                txt = 'Nhập mức giá muốn trả, hoặc dùng nút gợi ý bên dưới.';
            } else if (draftNum < minNext) {
                warn = true;
                txt = 'Thấp hơn mức tối thiểu ' + fmtVnd(minNext) + ' — hãy tăng thêm ' + fmtVnd(minNext - draftNum) + '.';
            } else if (draftNum > credits) {
                warn = true;
                txt = 'Vượt quá tín dụng khả dụng (' + fmtVnd(credits) + ') một khoản ' + fmtVnd(draftNum - credits) + '.';
            } else {
                txt = 'Hợp lệ: cao hơn mức tối thiểu ' + fmtVnd(draftNum - minNext) + '. Bấm “Trả giá” để ghi tên lên bảng.';
            }
            hint.textContent = txt;
            hint.className = 'bid-help' + (warn ? ' warn' : '');
        }
        var btn = document.getElementById('finalSubmitBtn');
        if (btn) {
            var base = draftNum > 0 ? draftNum : minNext;
            btn.disabled = locked || (draftNum > 0 && (draftNum < minNext || draftNum > credits));
            btn.innerHTML = icon('send') + ' ' + (f.isLeader ? 'Bạn đang dẫn đầu' : 'Trả giá ' + fmtVnd(base));
        }
    }

    function handleBidInput(el) {
        var rawBefore = el.value;
        var caretPos = el.selectionStart == null ? rawBefore.length : el.selectionStart;
        var digitsBefore = digitsOnly(rawBefore.slice(0, caretPos)).length;

        var raw = digitsOnly(rawBefore).slice(0, 12);
        var trimmed = raw.charAt(0) === '0' && raw.length > 1 ? raw.replace(/^0+/, '') : raw;
        var strippedZeros = raw.length - trimmed.length;
        ui.bidDraft = trimmed;
        el.value = groupDigits(ui.bidDraft);

        var targetDigits = Math.max(0, Math.min(ui.bidDraft.length, digitsBefore - strippedZeros));
        var newPos = 0, seen = 0;
        while (newPos < el.value.length && seen < targetDigits) {
            if (/[0-9]/.test(el.value.charAt(newPos))) seen++;
            newPos++;
        }
        try { el.setSelectionRange(newPos, newPos); } catch (e) { /* bỏ qua */ }
        lastBidFocus = { id: 'bidAmount', pos: newPos };
        updateBidInline();
    }


    function submitFinalBid() {
        var g = state && state.game;
        if (!g || g.phase !== 'final' || !g.final || busy) return;
        var f = g.final;
        var credits = num(state.me.credits);
        var minNext = num(f.minNext);
        if (f.isLeader) { toast('Bạn đang là người trả giá cao nhất — hãy chờ đối thủ vượt giá.', 'warn'); return; }
        var amt = Number(digitsOnly(ui.bidDraft) || 0);
        if (!amt) {
            toast('Vui lòng nhập mức giá bạn muốn trả.', 'warn');
            focusEl('bidAmount');
            return;
        }
        if (amt < minNext) {
            toast('Giá tối thiểu kế tiếp là ' + fmtVnd(minNext) + '.', 'warn');
            setBidDraft(minNext);
            return;
        }
        if (amt > credits) {
            toast('Mức giá vượt quá tín dụng khả dụng (' + fmtVnd(credits) + ').', 'error');
            return;
        }
        actionPost('finalBid', { amount: amt, stageKey: g.stageKey });
    }

    function copyText(text, okMsg) {
        function fallback() {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', 'readonly');
            ta.style.position = 'fixed';
            ta.style.top = '-1000px';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            var ok = false;
            try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
            document.body.removeChild(ta);
            if (ok) toast(okMsg, 'success');
            else toast('Không sao chép tự động được. Hãy bôi đen và sao chép thủ công.', 'warn');
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () { toast(okMsg, 'success'); }).catch(fallback);
        } else {
            fallback();
        }
    }

    function focusEl(id) {
        var el = document.getElementById(id);
        if (!el) return;
        try { el.focus({ preventScroll: false }); } catch (e) { try { el.focus(); } catch (e2) { /* bỏ qua */ } }
    }

    /* ---------------------------------------------------------------------- */
    /*  Sự kiện giao diện                                                     */
    /* ---------------------------------------------------------------------- */

    function onClick(ev) {
        var t = ev.target;

        var cellEl = ev.target && ev.target.closest ? ev.target.closest('.board-grid [data-cell-key]') : null;
        if (cellEl) {
            hideBoardTooltip();
            openCellMatchModal(cellEl.getAttribute('data-cell-key'));
            return;
        }

        var btn = (t && t.closest) ? t.closest('[data-action]') : null;
        if (!btn || btn.disabled) return;
        var action = btn.getAttribute('data-action') || '';

        switch (action) {
            case 'openRules':
                openRules();
                break;
            case 'openCatalog':
                openCatalog();
                break;
            case 'pickLevel':
                ui.levelId = Number(btn.getAttribute('data-level')) || 1;
                ui.landingError = '';
                render();
                break;
            case 'createRoom':
                createRoom();
                break;
            case 'joinRoom':
                joinRoom();
                break;
            case 'copyCode':
                if (roomCode) copyText(roomCode, 'Đã sao chép mã phòng ' + roomCode + '.');
                break;
            case 'copyLink':
                if (roomCode) copyText(inviteLink(roomCode), 'Đã sao chép liên kết mời.');
                break;
            case 'setLevel': {
                if (!state || !state.me.isHost || state.room.status !== 'lobby') break;
                var lid = Number(btn.getAttribute('data-level'));
                if (lid && lid !== Number(state.room.levelId)) actionPost('setLevel', { levelId: lid }, { triggerBtn: btn });
                break;
            }
            case 'kick': {
                var pid = btn.getAttribute('data-player') || '';
                var pname = btn.getAttribute('data-name') || 'người chơi';
                showConfirm({
                    title: 'Mời ra khỏi phòng?',
                    body: '<p class="confirm-body-text">Mời <span class="confirm-highlight">' + esc(pname) + '</span> ra khỏi phòng chờ? Họ có thể vào lại bằng mã phòng nếu còn chỗ.</p>',
                    okText: 'Mời ra',
                    danger: true,
                    onOk: function () {
                        actionPost('kick', { playerId: pid }, {
                            onOk: function () { toast('Đã mời ' + pname + ' ra khỏi phòng.', 'info'); }
                        });
                    }
                });
                break;
            }
            case 'startGame':
                actionPost('start', {}, { triggerBtn: btn });
                break;
            case 'leaveRoom':
                askLeave();
                break;
            case 'buyHint': {
                var g = state && state.game;
                if (!g || g.phase !== 'hint_buy') break;
                var hid = btn.getAttribute('data-hint') || '';
                actionPost('buyHint', { hintId: hid, stageKey: g.stageKey } , {
                    triggerBtn: btn,
                    onOk: function (data) {
                        if (data && data.hint) toast('Đã mua gợi ý: ' + data.hint.scopeLabel + '.', 'success');
                    }
                });
                break;
            }
            case 'continue': {
                var g2 = state && state.game;
                if (!g2) break;
                actionPost('continue', { stageKey: g2.stageKey }, {
                    triggerBtn: btn,
                    onOk: function (data) {
                        if (data && data.allReady) toast('Tất cả đã sẵn sàng — chuyển giai đoạn!', 'info');
                    }
                });
                break;
            }
            case 'earlyAsk':
                askEarly();
                break;
            case 'bidLot': {
                var g3 = state && state.game;
                if (!g3 || g3.phase !== 'auction') break;
                var lotId = btn.getAttribute('data-lot') || '';
                actionPost('bidLot', { lotId: lotId, stageKey: g3.stageKey }, {
                    triggerBtn: btn,
                    onOk: function (data) {
                        if (data) toast('Bạn đã trả ' + fmtVnd(data.amount) + ' cho gợi ý và đang tạm giữ giá cao nhất.', 'success');
                    }
                });
                break;
            }
            case 'bidMin': {
                var g4 = state && state.game;
                if (g4 && g4.final) setBidDraft(num(g4.final.minNext));
                break;
            }
            case 'bidPlus': {
                var g5 = state && state.game;
                if (g5 && g5.final) {
                    var base = Number(digitsOnly(ui.bidDraft) || 0);
                    var mn = num(g5.final.minNext);
                    if (base < mn) base = mn;
                    setBidDraft(base + num(g5.final.increment));
                }
                break;
            }
            case 'rematch':
                askRematch();
                break;
            case 'toLobby':
                askToLobby();
                break;
            case 'toggleInfo':
                ui.infoOpen = !ui.infoOpen;
                syncInfoDrawerDom();
                break;
            case 'closeInfo':
                ui.infoOpen = false;
                syncInfoDrawerDom();
                break;

            default:
                break;
        }
    }

    function onInput(ev) {
        var el = ev.target;
        if (!el || !el.dataset) return;
        var kind = el.dataset.input;
        if (kind === 'name') {
            var v = el.value.slice(0, 20);
            if (v !== el.value) el.value = v;
            ui.name = v;
            if (ui.landingError) ui.landingError = '';
        } else if (kind === 'code') {
            var c = el.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
            if (c !== el.value) el.value = c;
            ui.joinCode = c;
            if (ui.landingError) ui.landingError = '';
        } else if (kind === 'bid') {
            handleBidInput(el);
        }
    }

    function onSubmit(ev) {
        var t = ev.target;
        var form = (t && t.closest) ? t.closest('#finalBidForm') : null;
        if (!form) return;
        ev.preventDefault();
        submitFinalBid();
    }

    function onKeydown(ev) {
        var activeEl = document.activeElement;
        if ((ev.key === 'Enter' || ev.key === ' ') && activeEl && activeEl.matches && activeEl.matches('.board-grid [data-cell-key]')) {
            ev.preventDefault();
            hideBoardTooltip();
            openCellMatchModal(activeEl.getAttribute('data-cell-key'));
            return;
        }


        if (ev.key === 'Escape' && ui.infoOpen) {
            ui.infoOpen = false;
            syncInfoDrawerDom();
            return;
        }

        if (ev.key !== 'Enter' || ev.altKey || ev.ctrlKey || ev.metaKey) return;
        var t = ev.target;
        if (!t || !t.dataset) return;
        if (t.dataset.input === 'name') { ev.preventDefault(); createRoom(); }
        else if (t.dataset.input === 'code') { ev.preventDefault(); joinRoom(); }
    }

    function wireEvents() {
        viewRoot.addEventListener('click', onClick);
        viewRoot.addEventListener('input', onInput);
        viewRoot.addEventListener('submit', onSubmit);
        viewRoot.addEventListener('keydown', onKeydown);
        document.addEventListener('visibilitychange', function () {
            if (!document.hidden && roomCode && token) pollNow(true);
        });
        window.addEventListener('online', function () {
            if (roomCode && token) pollNow(true);
        });
        window.addEventListener('offline', function () {
            netBanner.classList.remove('d-none');
            netBannerText.textContent = 'Thiết bị mất mạng — đang chờ có mạng trở lại…';
        });
        window.addEventListener('pageshow', function (ev) {
            if (ev.persisted && roomCode && token) pollNow(true);
        });

        document.addEventListener('pointerover', function (ev) {
            if (ev.pointerType === 'touch') return;
            var cell = ev.target && ev.target.closest ? ev.target.closest('.board-grid [data-cell-key]') : null;
            if (cell) showBoardTooltip(cell, ev.clientX, ev.clientY);
        });
        document.addEventListener('pointermove', function (ev) {
            if (ev.pointerType === 'touch' || !tipActiveEl) return;
            positionBoardTooltip(ev.clientX, ev.clientY, tipActiveEl);
        });
        document.addEventListener('pointerout', function (ev) {
            if (!tipActiveEl) return;
            var rel = ev.relatedTarget;
            if (!rel || !tipActiveEl.contains(rel)) hideBoardTooltip();
        });
        document.addEventListener('focusin', function (ev) {
            var cell = ev.target && ev.target.matches && ev.target.matches('.board-grid [data-cell-key]') ? ev.target : null;
            if (cell) showBoardTooltip(cell, null, null);
        });
        document.addEventListener('focusout', function (ev) {
            if (tipActiveEl && ev.target === tipActiveEl) hideBoardTooltip();
        });
        window.addEventListener('scroll', hideBoardTooltip, true);
        window.addEventListener('resize', hideBoardTooltip);

    }

    /* ---------------------------------------------------------------------- */
    /*  Khởi động                                                             */
    /* ---------------------------------------------------------------------- */

    function init() {
        ensureToken();
        ui.name = lsGet(LS.name) || '';
        ui.levelId = 1;
        initStaticModals();
        fillRulesLevels();
        ui.rulesReady = true;
        wireEvents();
        window.requestAnimationFrame(tick);

        var params = new URLSearchParams(window.location.search);
        var linkRoom = String(params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
        var savedRoom = String(lsGet(LS.room) || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
        var target = linkRoom.length === 6 ? linkRoom : (savedRoom.length === 6 ? savedRoom : '');

        if (target) {
            ui.joinCode = target;
            enterRoom(target, { resume: true }).then(function () {
                if (!roomCode) {
                    ui.joinCode = target;
                    ui.landingError = '';
                    render();
                }
            });
        } else {
            if (linkRoom) ui.joinCode = linkRoom;
            render();
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
