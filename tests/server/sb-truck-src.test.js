// 호차 '배차 업체'(src · 025, 새 서버 core.js): 직원만 보고 씀 · 협력사에는 안 보냄·못 고침 · 바뀐 칸만 저장(patch)에도 · 변경 이력 (가짜 값)
var L = require('../sb/lib.js'), ok = require('../lib/mock.js').ok;
(async function () {
  var S = await L.boot(); if (!S) { console.log('PASS (건너뜀) 시험용 Postgres 가 없어요'); return; }
  try {
    await L.users(S, [{ id: 'a', name: '관리', role: 'admin', perms: 'analysis' }, { id: 's', name: '직원', role: 'staff', perms: 'quote' }, { id: 'p', name: '협력A', role: 'partner', perms: 'none', tabs: ['쿠팡부자재/평택'] }]);
    var tok = {}; for (var u of ['a', 's', 'p']) tok[u] = (await S.call('', 'login', { id: u, password: 'test1234' })).token;
    var K = '쿠팡부자재/평택', D0 = '2026-10-01', SRC = '가짜운송 010-0000-0000';
    var r = await S.call(tok.a, 'dispatch.save', { cust: K, date: D0, orders: [], trucks: [{ no: 1, car: '11가', status: '조일배차' }, { no: 2, car: '22나' }] });
    ok('처음엔 빈 값', r.ok && r.trucks.every(function (t) { return t.src === ''; }), r);
    var tk = r.trucks[0].token;
    r = await S.call(tok.s, 'dispatch.save', { cust: K, date: D0, patch: 1, orders: [], drop: [], trucks: [{ token: tk, no: 1, set: { src: '  가짜운송\r\n010-0000-0000 ' } }] });
    ok('직원(분석 권한 없음)도 저장 · 줄바꿈은 띄어쓰기', r.ok && r.trucks[0].src === SRC && r.trucks[1].src === '', r.trucks || r);
    var p = await S.call(tok.p, 'dispatch.day', { cust: K, date: D0 });
    ok('협력사: 배차 업체 안 옴', p.ok && p.trucks.length === 2 && p.trucks.every(function (t) { return !('src' in t); }), p.trucks);
    await S.call(tok.p, 'dispatch.save', { cust: K, date: D0, patch: 1, orders: [], drop: [], trucks: [{ token: tk, no: 1, set: { src: '협력사가 고침', driver: '기사' } }] });
    await S.call(tok.p, 'dispatch.save', { cust: K, date: D0, orders: [], trucks: [{ no: 1, src: '협력사 전체 저장', driver: '기사2' }] });
    var d = await S.call(tok.a, 'dispatch.day', { cust: K, date: D0 });
    ok('협력사 저장(patch·전체): 배차 업체는 그대로 · 차량정보는 바뀜', d.trucks[0].src === SRC && d.trucks[0].driver === '기사2', d.trucks[0]);
    await S.call(tok.a, 'dispatch.save', { cust: K, date: D0, patch: 1, orders: [], drop: [], trucks: [{ token: tk, no: 1, set: { car: '11가다' } }] });
    d = await S.call(tok.a, 'dispatch.day', { cust: K, date: D0 });
    ok('다른 칸만 고친 저장에도 배차 업체 유지', d.trucks[0].src === SRC && d.trucks[0].car === '11가다', d.trucks[0]);
    var m = await S.call(tok.a, 'dispatch.monthAll', { keys: [K], ym: '2026-10' });
    ok('월별 기록(monthAll)에도 옴', m.ok && m.byKey[K].trucks.filter(function (t) { return t.no === 1; })[0].src === SRC, m);
    var long = await S.call(tok.a, 'dispatch.save', { cust: K, date: D0, patch: 1, orders: [], drop: [], trucks: [{ token: tk, no: 1, set: { src: new Array(80).join('가나') } }] });
    ok('100자까지', long.trucks[0].src.length === 100, long.trucks[0].src.length);
    var h = await S.call(tok.s, 'dispatch.history', { cust: K, date: D0, tk: tk });
    ok('변경 이력에 남음 · 금액 칸 아님(분석 권한 없는 직원도 봄)', h.ok && h.list.some(function (x) { return x.chg.src; }), h);
    r = await S.call(tok.a, 'dispatch.save', { cust: K, date: D0, patch: 1, orders: [], drop: [], trucks: [{ token: tk, no: 1, set: { src: '' } }] });
    ok('비우면 지움', r.trucks[0].src === '', r.trucks[0]);
    var g = await S.call('', 'drv.get', { t: tk });
    ok('기사 링크 응답엔 없음', JSON.stringify(g).indexOf('src') === -1, g);
  } finally { await S.stop(); }
})().catch(function (e) { ok('실행 오류', false, e.stack || String(e)); });
