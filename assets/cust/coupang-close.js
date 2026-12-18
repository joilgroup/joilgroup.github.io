/* 쿠팡부자재 월 마감 파일 (월별 기록 화면 버튼 · 분석 권한)
   - 동방(쿠팡) 마감: 오더 1건 = 1줄 · 금액 = 번들 × 그 달 단가(엑셀 수식) · 오른쪽에 유형·출발센터별 합계 · 회차는 0번들(합계 제외) · '매출 직접 고침' 호차는 그 금액(협의·실비)
   - 다온 마감: 평택·인천 탭(부산·창원 빼고) 호차 1대 = 1줄 · 지급 = 단가표 탭(지역·차종 · 그 달 매입 단가 인상률 반영) + 경유비 + 비고(대기료·운송료지원) 엑셀 수식 · 조일배차·합차 연결 호차 빼고 · '실제 매입'을 넣은 호차는 그 금액
   2026-10 마감 때 사람이 만든 양식(26년10월_마감_조일_다온_v2 · 26년_10월_쿠팡부자재_동방마감)과 같은 칸 */
(window.JOIL_CLOSE = window.JOIL_CLOSE || {})['쿠팡부자재'] = function (H) {
  var TONS = ['1톤', '2.5톤', '3.5톤', '5톤', '8톤', '11톤', '14톤'];
  function kindOf(code) { var s = String(code || '').slice(10); return s.split('[')[0] || '부자재'; } // 마감코드 '2026-11-02부자재[평택]3호차' → '부자재'
  function dt(ymd) { var p = String(ymd).split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])); }
  function fx(f, z) { return { t: 'n', v: 0, f: f, z: z }; } // 값(v)이 없으면 SheetJS가 수식 칸을 빼고 저장해요 · 엑셀·구글시트가 열 때 다시 계산
  function num(v, z) { return { t: 'n', v: Number(v) || 0, z: z || '#,##0' }; }
  function sheetOf(X, rows, widths) { var ws = X.utils.aoa_to_sheet(rows, { cellDates: true }); ws['!cols'] = widths.map(function (w) { return { wch: w }; }); return ws; }
  function save(X, wb, name) { var data = X.write(wb, { bookType: 'xlsx', type: 'array', cellDates: true }); H.saveBlob(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name); }
  function mm(ym) { return Number(String(ym).slice(5, 7)); }
  /* 서식(음영·테두리·글꼴)은 SheetJS 무료판이 못 써서 같은 계열 xlsx-js-style 로 (window.XLSX 를 바꿔도 다른 엑셀 기능은 그대로 동작) */
  var styled = null;
  function loadStyled() {
    if (window.XLSX && window.XLSX.__styled) return Promise.resolve(window.XLSX);
    return styled || (styled = new Promise(function (res, rej) {
      var sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js';
      sc.onload = function () { window.XLSX.__styled = 1; res(window.XLSX); };
      sc.onerror = function () { styled = null; rej(new Error('엑셀 기능을 불러오지 못했어요. 인터넷 연결을 확인하세요.')); };
      document.head.appendChild(sc);
    }));
  }
  var LINE = { style: 'thin', color: { rgb: 'BFBFBF' } }, BOX = { top: LINE, bottom: LINE, left: LINE, right: LINE };
  function sty(o) { return Object.assign({ font: { name: '맑은 고딕', sz: o && o.sz || 10, bold: !!(o && o.b) }, alignment: { horizontal: o && o.h || 'center', vertical: 'center', wrapText: !!(o && o.wrap) } }, o && o.box ? { border: BOX } : {}, o && o.fill ? { fill: { patternType: 'solid', fgColor: { rgb: o.fill } } } : {}); }
  /** 범위(0부터 r1,c1~r2,c2)에 서식 — 빈 칸도 만들어서 테두리가 보이게 */
  function paint(X, ws, r1, c1, r2, c2, o) {
    for (var r = r1; r <= r2; r++) for (var c = c1; c <= c2; c++) { var a = X.utils.encode_cell({ r: r, c: c }), cell = ws[a] || (ws[a] = { t: 'z' }); cell.s = sty(typeof o === 'function' ? o(r, c, cell) : o); }
  }

  /** 동방 마감: x = { ym, price, calc(전체 탭) } */
  function dongbang(x) {
    var C = x.calc, unit = x.price ? x.price.v : 0, lines = [], memo = [];
    C.rows.forEach(function (r) {
      var kind = kindOf(r.code), stops = H.truckStops({ tab: r.tab, date: r.date, orders: r.os, trucks: [r.t] }, r.no), first = true;
      stops.forEach(function (s) {
        // 한 번 운송(같은 착지): 정수 번들 오더는 그대로, 패키지·소수점 오더만 합쳐 올림 → 그 중 첫 줄에 몰고 나머지 패키지 줄은 0 (메모에 적음)
        var odd = s.rows.filter(function (o) { var b = H.dispOrderB(o); return H.dispPkg(o.d.bundle) || b !== Math.round(b); });
        var pk = odd.reduce(function (a, o) { return a + H.dispPkg(o.d.bundle); }, 0), dec = odd.reduce(function (a, o) { return a + (H.dispPkg(o.d.bundle) ? 0 : H.dispNum(o.d.bundle)); }, 0);
        var ob = Math.ceil(dec + Math.ceil(pk / H.PKG_PER_BUNDLE) - 1e-9);
        var plain = odd.length === 1 && !dec && pk > 0 && pk <= H.PKG_PER_BUNDLE; // 오더 하나가 24패키지 이하 → 1번들은 당연해서 메모 안 함
        if (odd.length && !r.ret && !plain) memo.push(r.date.slice(5).replace('-', '/') + ' ' + s.fc + ': ' + odd.map(function (o) { return String(o.d.bundle).trim(); }).join(' + ') + ' → ' + ob + '번들 (같은 착지 합산 올림' + (pk ? ', 24패키지 = 1번들' : '') + ')');
        s.rows.forEach(function (o) {
          var isOdd = odd.indexOf(o) !== -1, b = r.ret ? 0 : !isOdd ? H.dispOrderB(o) : (o === odd[0] ? ob : 0), why = r.ret ? '회차' : r.rv != null ? '매출 직접 고침' : '';
          lines.push({ kind: kind, from: o.d.from, date: r.date, fc: o.d.fc, b: b, kg: r.ret ? 0 : H.dispNum(o.d.kg), t: r.t, why: why, amt: r.rv != null ? (first ? r.rv : 0) : null });
          first = false;
        });
      });
    });
    C.orders.forEach(function (o) { // 호차 안 잡힌 오더도 동방 청구엔 들어가요
      if (o.truck !== '' && o.truck != null) return;
      lines.push({ kind: kindOf(H.dispCode({ tab: o.tab }, o.date, o.d.from, 1)), from: o.d.from, date: o.date, fc: o.d.fc, b: Math.ceil(H.dispOrderB(o) - 1e-9), kg: H.dispNum(o.d.kg), t: {}, why: '호차 미배정', amt: null });
    });
    lines.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var N = lines.length, last = N + 2, rows = [];
    rows.push([null, null, null, null, null, fx('SUBTOTAL(9,F3:F99999)'), null, null, null, null, null, null, fx('SUBTOTAL(9,M3:M99999)', '#,##0')]);
    rows.push([null, '오더유형', '출발센터', '납품일자', '도착지', '번들', '무게(KG)', '차량정보', '운전원', '연락처', '입차시간', '톤수', '금액', '청구 사유', '■ ' + mm(x.ym) + '/1~' + mm(x.ym) + '/' + new Date(Number(x.ym.slice(0, 4)), mm(x.ym), 0).getDate()]);
    lines.forEach(function (l, i) {
      var r = i + 3;
      rows.push([null, l.kind, l.from, { t: 'd', v: dt(l.date), z: 'yyyy-mm-dd' }, l.fc, num(l.b, '0'), num(l.kg), l.t.car || '', l.t.driver || '', l.t.phone || '', l.t.time || '', l.t.ton || '', l.amt != null ? num(l.amt) : fx('F' + r + '*$O$4', '#,##0'), l.why]);
    });
    // 오른쪽 합계: 유형·출발센터별 번들(청구 사유 빈 줄만) × 단가 + 직접 고친 금액
    var combos = []; lines.forEach(function (l) { if (!l.why) { var k = l.kind + '|' + l.from; if (combos.indexOf(k) === -1) combos.push(k); } });
    var side = [['단가기준', '단가'], [num(unit), null], [], ['■ 세부내역'], ['오더유형', '출발센터', '번들', '금액']], sr0 = 3;
    combos.forEach(function (k) {
      var p = k.split('|'), r = sr0 + side.length;
      side.push([p[0], p[1], fx('SUMIFS($F$3:$F$' + last + ',$B$3:$B$' + last + ',O' + r + ',$C$3:$C$' + last + ',P' + r + ',$N$3:$N$' + last + ',"")', '#,##0'), fx('Q' + r + '*$O$4', '#,##0')]);
    });
    var rDir = sr0 + side.length; side.push(['직접 고침', '협의·실비', fx('SUMIFS($F$3:$F$' + last + ',$N$3:$N$' + last + ',"매출 직접 고침")', '#,##0'), fx('SUMIFS($M$3:$M$' + last + ',$N$3:$N$' + last + ',"매출 직접 고침")', '#,##0')]);
    var rSum = sr0 + side.length; side[1][1] = fx('R' + rSum, '#,##0'); side.push(['합계', null, fx('SUM(Q' + (sr0 + 5) + ':Q' + rDir + ')', '#,##0'), fx('SUM(R' + (sr0 + 5) + ':R' + rDir + ')', '#,##0')]);
    var memoAt = side.length + (memo.length ? 2 : 0); if (memo.length) side.push([], ['■ 메모']);
    memo.forEach(function (m) { side.push([m]); });
    side.forEach(function (s, i) { var r = rows[sr0 - 1 + i] || (rows[sr0 - 1 + i] = []); while (r.length < 14) r.push(null); s.forEach(function (v, j) { r[14 + j] = v; }); });
    return loadStyled().then(function (X) {
      var wb = X.utils.book_new(), ws = sheetOf(X, rows, [1.5, 10, 14, 12, 18, 8, 10, 14, 9, 15, 9, 8, 12, 18, 14, 16, 10, 14]);
      ws['!autofilter'] = { ref: 'B2:N' + last };
      ws['!rows'] = rows.map(function () { return { hpt: 19.5 }; });
      paint(X, ws, 0, 5, 0, 5, { b: true }); paint(X, ws, 0, 12, 0, 12, { b: true });
      paint(X, ws, 1, 1, 1, 13, { b: true, box: true, fill: 'F3F3F3', sz: 11 });
      paint(X, ws, 2, 1, last - 1, 13, function (r, c) { return { box: true, b: c === 5, h: c === 4 || c === 7 || c === 13 ? 'left' : 'center' }; });
      side.forEach(function (s0, i) {
        var r = sr0 - 1 + i, k = String(s0[0] == null || typeof s0[0] === 'object' ? '' : s0[0]); if (!s0.length) return;
        if (i >= memoAt) return paint(X, ws, r, 14, r, 14, { h: 'left' });
        if (/^■/.test(k)) return paint(X, ws, r, 14, r, 14, { b: true, h: 'left' });
        if (i === 0) return paint(X, ws, r, 14, r, 15, { b: true, box: true, fill: 'DDEBF7' });
        if (i === 1) return paint(X, ws, r, 14, r, 15, { box: true, b: true });
        if (k === '오더유형') return paint(X, ws, r, 14, r, 17, { b: true, box: true, fill: 'DDEBF7' });
        paint(X, ws, r, 14, r, 17, k === '합계' ? { b: true, box: true, fill: 'F3F3F3', sz: 11 } : { box: true });
      });
      X.utils.book_append_sheet(wb, ws, mm(x.ym) + '월');
      save(X, wb, x.ym.slice(2, 4) + '년_' + mm(x.ym) + '월_쿠팡부자재_동방마감.xlsx');
      return { n: N };
    });
  }

  /** 다온 마감: 평택·인천 탭 호차 (조일배차·합차 연결 빼고) */
  function daon(x) {
    var C = x.calc, rs = C.rows.filter(function (r) { return !/부산|창원/.test(r.tab) && r.t.status !== '조일배차' && !r.jm; });
    var rows = [[x.ym.slice(2, 4) + '년 ' + mm(x.ym) + '월 쿠팡 부자재 운송 마감 (조일 → 다온)'], ["지급 = 단가 + 경유비 + 비고(특수비용: 대기·미배차 등) · 단가는 '단가표' 탭에서 지역·차종으로 찾아요 (조일배차 제외)" + (x.up ? ' · 단가표는 매입 단가 +' + x.up + '% 반영' : '')], [],
      ['No', '요일', '일자', '상차지', '경유지', '하차지', '차량정보', '차종', '청구', '지급', '품목', '비고', '지역', '단가', '경유비', '번들', '오더코드']];
    var dests = {}, ex = function (r) { return (Number(r.t.wait) || 0) + (Number(r.t.support) || 0); };
    rs.forEach(function (r, i) {
      var n = i + 5, cx = r.cx || {}, best = cx.max && cx.max.s, fcs = r.fcs.slice(), last = best ? best.fc : fcs[fcs.length - 1];
      var via = fcs.filter(function (f, j) { return !(f === last && j === fcs.lastIndexOf(last)); });
      (cx.stops || []).forEach(function (s) { if (s.dest && s.dest.name) dests[s.fc] = s.dest.name; });
      var car = [r.t.car, r.t.driver, r.t.phone].filter(Boolean).join(' '), region = cx.origin && best ? cx.origin + best.dest.name : '';
      var price = r.real ? num(r.base) : r.ret ? num(0) : fx('IFERROR(INDEX(단가표!$E$2:$K$500,MATCH(M' + n + ',단가표!$C$2:$C$500,0),MATCH(H' + n + ',단가표!$E$1:$K$1,0)),"단가 확인")', '#,##0');
      rows.push([i + 1, fx('CHOOSE(WEEKDAY(C' + n + '),"일","월","화","수","목","금","토")'), { t: 'd', v: dt(r.date), z: 'yyyy-mm-dd' }, cx.origin || '', via.join(','), last || '', car, r.ret ? '회차' : (cx.ton || r.ton || ''), '조일',
        fx('N' + n + '+O' + n + '+L' + n, '#,##0'), kindOf(r.code), num(r.real ? 0 : r.ret ? (Number(r.t.retCost) || 0) + ex(r) : ex(r)), r.real ? '실제 매입' : region, price, num(r.real || r.ret ? 0 : H.STOP_FEE * (cx.vias || 0)), num(r.b, '0'), r.code]);
    });
    var e = rs.length + 4;
    rows.push(['합계', null, null, null, null, null, null, null, null, fx('SUM(J5:J' + e + ')', '#,##0'), null, fx('SUM(L5:L' + e + ')', '#,##0'), null, fx('SUM(N5:N' + e + ')', '#,##0'), fx('SUM(O5:O' + e + ')', '#,##0'), fx('SUM(P5:P' + e + ')', '0')]);
    // 단가표: 사이트 매입 단가표(이 업체)를 그 달 말일 기준으로 가로로 · 오른쪽에 하차지 → 단가표 도착명
    var endDay = x.ym + '-' + ('0' + new Date(Number(x.ym.slice(0, 4)), mm(x.ym), 0).getDate()).slice(-2), pick = {};
    H.rateRows().forEach(function (q) { if (q.start && q.start > endDay) return; var k = q.from + '|' + q.to + '|' + q.ton; if (!pick[k] || (q.start || '') >= (pick[k].start || '')) pick[k] = q; });
    var pairs = {}; Object.keys(pick).forEach(function (k) { var q = pick[k], pk = q.from + '|' + q.to; (pairs[pk] = pairs[pk] || { from: q.from, to: q.to, dist: q.dist, p: {} }).p[q.ton] = H.rateUpPrice(q.price, x.up || 0); }); // 그 달 매입 단가 인상률을 반영한 단가 (화면 운송비와 같게)
    var rt = [['출발', '도착', '매칭', '거리'].concat(TONS).concat([null, '하차지', '주소(권역)'])], pl = Object.keys(pairs).map(function (k) { return pairs[k]; }), dl = Object.keys(dests).sort();
    for (var i = 0; i < Math.max(pl.length, dl.length); i++) {
      var p = pl[i], r = i + 2, row = p ? [p.from, p.to, { t: 's', v: '', f: 'A' + r + '&B' + r }, p.dist || null].concat(TONS.map(function (t) { return p.p[t] != null ? num(p.p[t]) : null; })) : [null, null, null, null, null, null, null, null, null, null, null];
      row.push(null, dl[i] || null, dl[i] ? dests[dl[i]] : null); rt.push(row);
    }
    return loadStyled().then(function (X) {
      var wb = X.utils.book_new(), ws = sheetOf(X, rows, [5, 5, 11, 7, 22, 16, 30, 7, 6, 11, 8, 10, 12, 10, 9, 6, 28]);
      ws['!merges'] = [{ s: { r: e, c: 0 }, e: { r: e, c: 8 } }];
      paint(X, ws, 0, 0, 0, 0, { b: true, sz: 14, h: 'left' }); paint(X, ws, 1, 0, 1, 0, { h: 'left' });
      paint(X, ws, 3, 0, 3, 16, { b: true, box: true, fill: 'DDEBF7' });
      paint(X, ws, 4, 0, e - 1, 16, function (r, c) { return { box: true, b: c === 9, h: c === 4 || c === 5 || c === 6 || c === 16 ? 'left' : 'center' }; });
      paint(X, ws, e, 0, e, 16, { b: true, box: true, fill: 'F3F3F3' });
      X.utils.book_append_sheet(wb, ws, mm(x.ym) + '월 마감');
      var wt = sheetOf(X, rt, [8, 10, 12, 6, 10, 10, 10, 10, 10, 10, 10, 2, 18, 12]);
      paint(X, wt, 0, 0, 0, 10, { b: true, box: true, fill: 'DDEBF7' }); paint(X, wt, 0, 12, 0, 13, { b: true, box: true, fill: 'DDEBF7' });
      if (pl.length) paint(X, wt, 1, 0, pl.length, 10, { box: true });
      if (dl.length) paint(X, wt, 1, 12, dl.length, 13, { box: true });
      X.utils.book_append_sheet(wb, wt, '단가표');
      save(X, wb, x.ym.slice(2, 4) + '년' + mm(x.ym) + '월_마감_조일_다온.xlsx');
      return { n: rs.length };
    });
  }
  return [{ id: 'dpCloseDb', label: '동방 마감', title: '쿠팡(동방)에 보내는 월 마감 엑셀 — 오더별 번들 × 단가', run: dongbang },
          { id: 'dpCloseDa', label: '다온 마감', title: '다온에 보내는 월 마감 엑셀 — 평택·인천 호차별 지급(단가표·경유비·비고)', run: daon }];
};
