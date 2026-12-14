// 컬리 하차 상세 (새 서버 core.js): dispatch.editOrder 의 drop 칸(여러 줄) → drv.get 하차지 drop(같은 글은 한 번 · 없으면 칸 없음) · 비우면 지움 · 협력사는 못 고침 · 변경 이력 (가짜 값)
var L = require('../sb/lib.js'), ok = require('../lib/mock.js').ok;
(async function () {
  var S = await L.boot(); if (!S) { console.log('PASS (건너뜀) 시험용 Postgres 가 없어요'); return; }
  try {
    await L.users(S, [{ id: 'a', name: '관리', role: 'admin', perms: 'quote' }, { id: 'p', name: '협력A', role: 'partner', perms: 'none', tabs: ['쿠팡부자재/컬리'] }]);
    var tok = {}; for (var u of ['a', 'p']) tok[u] = (await S.call('', 'login', { id: u, password: 'test1234' })).token;
    var D0 = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), K = '쿠팡부자재/컬리';
    var o = function (fc, b) { return { from: '가상상차', fc: fc, addr: '가상시 ' + fc, hours: '09:00~17:00', dock: '도크' + b, m1: '010-0000-1111', bundle: String(b) }; };
    await S.call(tok.a, 'dispatch.import', { cust: K, rows: [{ date: D0, key: 'k1', d: o('MK_가상', 5) }, { date: D0, key: 'k2', d: o('MK_가상', 3) }, { date: D0, key: 'k3', d: o('MK_둘', 2) }] });
    var dp = await S.call(tok.a, 'dispatch.day', { cust: K, date: D0 }), id = {}; dp.orders.forEach(function (x) { id[x.key] = x.id; });
    await S.call(tok.a, 'dispatch.save', { cust: K, date: D0, orders: dp.orders.map(function (x, i) { return { id: x.id, truck: 1, seq: i + 1 }; }), trucks: [{ no: 1, car: '12가3456' }] });
    var t = (await S.call(tok.a, 'dispatch.day', { cust: K, date: D0 })).trucks[0].token;
    var g0 = await S.call('', 'drv.get', { t: t }); ok('하차 상세 없으면 drop 칸 없음 (예전 응답 그대로)', g0.ok && g0.stops.length === 2 && g0.stops.every(function (s) { return !('drop' in s); }), g0.stops);
    var TX = '냉장 2층 A동 201도크 010-0000-0000 154BOX\n상온 1층 B동 105도크 010-0000-0001 20BOX';
    var e1 = await S.call(tok.a, 'dispatch.editOrder', { cust: K, date: D0, id: id.k1, patch: { drop: TX } }); ok('직원: 하차 상세 저장', e1.ok, e1);
    await S.call(tok.a, 'dispatch.editOrder', { cust: K, date: D0, id: id.k2, patch: { drop: '  냉장 2층 A동 201도크 010-0000-0000 154BOX  \r\n\r\n상온 1층 B동 105도크 010-0000-0001 20BOX\n' } });
    var d1 = await S.call(tok.a, 'dispatch.day', { cust: K, date: D0 }), k1 = d1.orders.filter(function (x) { return x.key === 'k1'; })[0];
    ok('오더 data 에 drop · 다른 칸은 그대로', k1.d.drop === TX && k1.d.hours === '09:00~17:00' && k1.d.fc === 'MK_가상', k1.d);
    var g1 = await S.call('', 'drv.get', { t: t });
    ok('drv.get: 같은 하차지 같은 글은 한 번 · 없는 곳은 칸 없음', JSON.stringify(g1.stops[0].drop) === JSON.stringify([TX]) && !('drop' in g1.stops[1]) && g1.stops[0].hours === '09:00~17:00', g1.stops);
    var pe = await S.call(tok.p, 'dispatch.editOrder', { cust: K, date: D0, id: id.k1, patch: { drop: '협력사가 고침' } }); ok('협력사는 못 고침', !pe.ok, pe);
    var pd = await S.call(tok.p, 'dispatch.day', { cust: K, date: D0 }); ok('협력사: 보기만 (drop 보임)', pd.ok && pd.orders.some(function (x) { return x.d.drop === TX; }), pd.orders && pd.orders.map(function (x) { return x.d.drop; }));
    var long = await S.call(tok.a, 'dispatch.editOrder', { cust: K, date: D0, id: id.k3, patch: { drop: new Array(500).join('가나다라\n') } });
    var d3 = (await S.call(tok.a, 'dispatch.day', { cust: K, date: D0 })).orders.filter(function (x) { return x.key === 'k3'; })[0];
    ok('긴 글은 2000자까지', long.ok && d3.d.drop.length === 2000, d3.d.drop.length);
    await S.call(tok.a, 'dispatch.editOrder', { cust: K, date: D0, id: id.k2, patch: { drop: '' } }); await S.call(tok.a, 'dispatch.editOrder', { cust: K, date: D0, id: id.k3, patch: { drop: '' } });
    var d2 = (await S.call(tok.a, 'dispatch.day', { cust: K, date: D0 })).orders.filter(function (x) { return x.key !== 'k1'; });
    ok('비우면 drop 칸을 지움', d2.every(function (x) { return !('drop' in x.d); }), d2.map(function (x) { return x.d; }));
    var g2 = await S.call('', 'drv.get', { t: t });
    ok('섞임(k1만 적음): 오더 순서대로 적은 글 + 안 적은 k2 한 덩어리', JSON.stringify(g2.stops[0].drop) === JSON.stringify([TX, '⏰ 09:00~17:00\n도크3 / 010-0000-1111 / 3번들']) && !('drop' in g2.stops[1]) && !('mix' in g2.stops[0]) && !('hasDrop' in g2.stops[0]), g2.stops);
    var h = await S.call(tok.a, 'dispatch.history', { cust: K, date: D0, no: 1 });
    ok('변경 이력에 남음', h.ok && JSON.stringify(h).indexOf('drop') !== -1, h);
  } finally { await S.stop(); }
})().catch(function (e) { ok('실행 오류', false, e.stack || String(e)); });
