// 매입 단가 인상률(%) 업체·월별 (core.js · disp_prices 의 'up|업체' 줄): 저장(분석 권한)·지우기·0%·소수점 1자리·범위 · dispatch.rates 에 up(넣은 업체만 · 협력사는 자기 업체) · 번들 단가는 그대로 · 권한 (가짜 데이터)
var L = require('../sb/lib.js'), ok = require('../lib/mock.js').ok;
(async function () {
  var S = await L.boot(); if (!S) { console.log('PASS (건너뜀) 시험용 Postgres 가 없어요'); return; }
  try {
    await L.users(S, [{ id: 'a', name: '관리', role: 'admin', perms: 'quote' }, { id: 'n', name: '분석직원', role: 'staff', perms: 'quote,analysis' }, { id: 's', name: '직원', role: 'staff', perms: 'quote' }, { id: 'p', name: '협력', role: 'partner', perms: 'none', tabs: ['쿠팡부자재/평택'] }, { id: 'q', name: '협력2', role: 'partner', perms: 'none', tabs: ['삼다수'] }]);
    var tok = {}; for (var u of ['a', 'n', 's', 'p', 'q']) tok[u] = (await S.call('', 'login', { id: u, password: 'test1234' })).token;
    var C = '쿠팡부자재';
    var r0 = await S.call(tok.a, 'dispatch.rates', {});
    ok('처음: dispatch.rates 에 up 없음 (예전 응답 그대로)', r0.ok && !('up' in r0), Object.keys(r0));
    ok('처음: 인상률 빈 값', (await S.call(tok.n, 'dispatch.rateUp', { cust: C })).ups && !Object.keys((await S.call(tok.n, 'dispatch.rateUp', { cust: C })).ups).length);
    var s1 = await S.call(tok.n, 'dispatch.rateUpSave', { cust: C, ym: '2026-11', pct: '12.34%' });
    ok('분석 직원 저장 · 소수점 1자리', s1.ok && s1.ups['2026-11'] === 12.3, s1);
    var s2 = await S.call(tok.a, 'dispatch.rateUpSave', { cust: C, ym: '2027-01', pct: 0 });
    ok('관리자 저장 · 0% 도 값으로 남음(그 달부터 인상 없음)', s2.ok && s2.ups['2027-01'] === 0 && s2.ups['2026-11'] === 12.3, s2);
    ok('범위 밖·글자 거절', !(await S.call(tok.a, 'dispatch.rateUpSave', { cust: C, ym: '2026-12', pct: -5 })).ok && !(await S.call(tok.a, 'dispatch.rateUpSave', { cust: C, ym: '2026-12', pct: 'abc' })).ok && !(await S.call(tok.a, 'dispatch.rateUpSave', { cust: C, ym: '2026-12', pct: 301 })).ok);
    ok('월 형식 거절', !(await S.call(tok.a, 'dispatch.rateUpSave', { cust: C, ym: '2026-1', pct: 5 })).ok);
    var s3 = await S.call(tok.a, 'dispatch.rateUpSave', { cust: C, ym: '2027-01', pct: '' });
    ok('빈 값 = 그 달 지우기 (직전 달 값을 이어 씀)', s3.ok && !('2027-01' in s3.ups) && s3.ups['2026-11'] === 12.3, s3);
    var r1 = await S.call(tok.a, 'dispatch.rates', {});
    ok('dispatch.rates 에 up (업체별)', r1.up && r1.up[C] && r1.up[C]['2026-11'] === 12.3, r1.up);
    ok('번들 매출 단가(dispatch.price)는 그대로 빈 값', !Object.keys((await S.call(tok.a, 'dispatch.price', { cust: C })).prices).length);
    var rp = await S.call(tok.p, 'dispatch.rates', {});
    ok('협력사: 자기 업체 운송비 계산용 up 받음', rp.ok && rp.up && rp.up[C]['2026-11'] === 12.3, rp.up);
    var rq = await S.call(tok.q, 'dispatch.rates', {});
    ok('다른 업체 협력사: up 안 옴', rq.ok && !('up' in rq), rq.up);
    ok('협력사: 인상률 읽기·저장 막힘', !(await S.call(tok.p, 'dispatch.rateUp', { cust: C })).ok && !(await S.call(tok.p, 'dispatch.rateUpSave', { cust: C, ym: '2026-12', pct: 5 })).ok);
    ok('분석 권한 없는 직원 막힘', !(await S.call(tok.s, 'dispatch.rateUp', { cust: C })).ok && !(await S.call(tok.s, 'dispatch.rateUpSave', { cust: C, ym: '2026-12', pct: 5 })).ok);
  } finally { await S.stop(); }
})().catch(function (e) { ok('실행 오류', false, e.stack || String(e)); });
