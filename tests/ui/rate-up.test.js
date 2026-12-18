// 월별 기록 · 매입 단가 인상률(%) (쿠팡부자재 · 분석 권한): 미리보기(저장 안 함) · 평균 인상률(실제 매입 호차만 · 구간 단가 비교) · 이 달부터 적용 → 다음 달 이어 씀 · 지난 달 그대로 · 실제 매입·조일배차·경유비·대기료는 그대로 · 권한 (가짜 데이터)
var T = require('../lib/browser.js'), ok = T.ok, api = T.api;
var NOW = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), ymAdd = function (ym, n) { var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5)) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + '-' + ('0' + (m + 1)).slice(-2); };
var M0 = NOW.slice(0, 7), M1 = ymAdd(M0, -1), M2 = ymAdd(M0, -2), K = '쿠팡부자재/평택', TAB = '부자재-평택';
T.run(async function () {
  var o = await T.open(), p = o.page;
  await api(p, 'dispatch.ratesSave', { cust: '쿠팡부자재', mode: 'add', rows: ['1톤', '2.5톤', '3.5톤', '5톤'].map(function (t) { return { from: '테스트출발', to: '가상시', ton: t, price: 100000 }; }) });
  for (var f of ['센터1', '센터2']) await api(p, 'dispatch.mapSave', { fc: f, dest: '가상시' });
  await api(p, 'loading.save', { cust: '쿠팡부자재', place: { name: '테스트출발', addr: '가상도 가상시 출발로 1' } });
  var od = function (date, k, fc) { return { date: date, key: k, d: { fc: fc, bundle: '1', kg: '100', date: date, from: '테스트출발', addr: '가상도 가상시 ' + fc } }; };
  var put = async function (date, rows, trucks, map) {
    await api(p, 'dispatch.import', { cust: K, rows: rows });
    var d = await api(p, 'dispatch.day', { cust: K, date: date });
    await api(p, 'dispatch.save', { cust: K, date: date, orders: d.orders.map(function (x) { return { id: x.id, truck: map[x.key] || map[x.d.fc], seq: 1 }; }), trucks: trucks });
  };
  var D1 = M1 + '-10';
  // 지난달(M1): 1호차 2착지(경유 1 · 대기료 2만) · 2호차 실제 매입 13만 · 3호차 조일배차(실제 금액 안 넣음)
  await put(D1, [od(D1, 'a1', '센터1'), od(D1, 'a2', '센터2'), od(D1, 'a3', '센터1'), od(D1, 'a4', '센터1')], [{ no: 1, status: '배차완료', wait: 20000 }, { no: 2, status: '배차완료', cost: 130000 }, { no: 3, status: '조일배차' }], { a1: 1, a2: 1, a3: 2, a4: 3 });
  await put(M2 + '-10', [od(M2 + '-10', 'b1', '센터1')], [{ no: 1, status: '배차완료' }], { b1: 1 });
  await put(M0 + '-01', [od(M0 + '-01', 'c1', '센터1')], [{ no: 1, status: '배차완료' }], { c1: 1 });
  await p.reload(); await p.waitForTimeout(800); await T.dispatch(p, D1, '쿠팡부자재');
  await p.click('#dpView [data-v="month"]'); await p.waitForSelector('#dpYm', { timeout: 10000 });
  var month = async function (ym) { if ((await p.$eval('#dpYm', function (e) { return e.value; })) !== ym) { await p.selectOption('#dpYm', ym); } await p.waitForFunction(function (ym) { var d = document.querySelector('.dp-dash'); return d && d.innerText.indexOf(ym) !== -1; }, ym, { timeout: 10000 }); await p.waitForTimeout(300); return T.text(p, '.dp-dash'); };
  var buy = function (txt) { var m = /매입(?: 미리보기)? ([\d,]+)원/.exec(txt || ''); return m ? Number(m[1].replace(/,/g, '')) : null; };
  var dash = await month(M1);
  ok('인상률 칸·미리보기·적용 버튼', !!(await p.$('#dpUp')) && !!(await p.$('#dpUpPrev')) && !!(await p.$('#dpUpSave')));
  ok('처음: 매입 = 15만(10만+경유 3만+대기 2만) + 실제 13만 + 조일배차 10만', buy(dash) === 380000, dash);
  ok('처음: 인상 없음 표시', /인상 없음/.test(dash), dash);
  ok('평균 인상률: 실제 매입 1대(조일배차 빼고) 기준 +30%', /실제 매입을 넣은 1대 기준 단가표보다 평균 \+30%/.test(dash), dash);

  await p.fill('#dpUp', '10'); await p.click('#dpUpPrev'); await p.waitForSelector('.dp-up-prev', { timeout: 8000 });
  dash = await T.text(p, '.dp-dash');
  ok('미리보기 10%: 구간 단가만 +1만 (실제 매입·조일배차·경유비·대기료 그대로)', buy(dash) === 390000, dash);
  ok('미리보기: 저장된 값 대비 매입 +10,000원', /저장 안 됨/.test(dash) && /매입 \+10,000원/.test(dash), dash);
  ok('미리보기는 저장 안 함', !Object.keys((await api(p, 'dispatch.rateUp', { cust: '쿠팡부자재' })).ups || {}).length);
  await p.click('#dpUpAvg'); await p.waitForFunction(function () { return /미리보기 30%/.test(document.querySelector('.dp-dash').innerText); }, null, { timeout: 8000 });
  ok('평균 칸에 넣기 → 30 · 미리보기', (await p.$eval('#dpUp', function (e) { return e.value; })) === '30' && buy(await T.text(p, '.dp-dash')) === 410000, await T.text(p, '.dp-dash'));
  await p.click('#dpUpOff'); await p.waitForFunction(function () { return !document.querySelector('.dp-up-prev'); }, null, { timeout: 8000 });
  ok('미리보기 끄기 → 저장된 값으로', buy(await T.text(p, '.dp-dash')) === 380000);

  await p.fill('#dpUp', '10'); await p.click('#dpUpSave');
  await p.waitForFunction(function () { return /이 달 인상률 10%/.test(document.querySelector('.dp-dash').innerText); }, null, { timeout: 8000 });
  dash = await T.text(p, '.dp-dash');
  ok('적용: 매입 39만 · "이 달 인상률 10% (n월부터)"', buy(dash) === 390000 && new RegExp('10% \\(' + Number(M1.slice(5)) + '월부터\\)').test(dash), dash);
  var ups = (await api(p, 'dispatch.rateUp', { cust: '쿠팡부자재' })).ups;
  ok('서버에 저장 (그 달만)', ups && ups[M1] === 10 && Object.keys(ups).length === 1, ups);
  var row1 = await p.$$eval('.dp-mtab tbody tr', function (trs) { return trs.map(function (r) { return r.innerText.replace(/\s+/g, ' '); }); });
  ok('표: 1호차 운송비 14만(구간 11만+경유 3만) · 2호차 실제 13만', row1.some(function (r) { return /140,000/.test(r) && /20,000/.test(r) && /160,000/.test(r); }) && row1.some(function (r) { return /130,000/.test(r) && /실제/.test(r); }), row1);

  dash = await month(M0);
  ok('다음 달: 값을 안 넣으면 이어 씀 (11만)', buy(dash) === 110000 && new RegExp('이 달 인상률 10% \\(' + Number(M1.slice(5)) + '월부터\\)').test(dash), dash);
  dash = await month(M2);
  ok('지난 달: 그대로 (10만 · 인상 없음)', buy(dash) === 100000 && /인상 없음/.test(dash), dash);
  await month(M0); await p.fill('#dpUp', '0'); await p.click('#dpUpSave');
  await p.waitForFunction(function () { return /인상 없음/.test(document.querySelector('.dp-dash').innerText); }, null, { timeout: 8000 });
  ok('이 달 0% → 이 달부터 인상 없음 (10만)', buy(await T.text(p, '.dp-dash')) === 100000);
  ok('0% 넣어도 그 전 달은 그대로 (39만)', buy(await month(M1)) === 390000);

  // 날짜별 화면 운임 창: 인상 반영 단가 · 구간 단가와 인상률
  await p.click('#dpView [data-v="day"]'); await T.dispatch(p, D1, '쿠팡부자재'); await T.tab(p, TAB);
  await p.waitForSelector('[data-fare="' + TAB + '|1"]', { state: 'attached', timeout: 10000 });
  await p.evaluate(function (k) { document.querySelector('[data-fare="' + k + '"]').click(); }, TAB + '|1'); await p.waitForSelector('.modal');
  var fm = await T.text(p, '.modal');
  ok('운임 창: 기준 단가 14만 (구간 10만 + 인상 10%) · 합계에 대기료', /기준 단가 140,000원 \(구간 단가 100,000원 \+ 인상 10%\)/.test(fm) && /운송비 160,000원/.test(fm), fm);
  await p.click('.modal [data-close]');

  // 권한
  var u1 = await api(p, 'admin.createUser', { id: 'stf2', name: '직원이', role: 'user', perms: ['quote'] }), u3 = await api(p, 'admin.createUser', { id: 'ptn2', name: '협력이', role: 'partner', dispTabs: [K] });
  await T.relog(p, 'stf2', u1.tempPassword);
  ok('분석 권한 없는 직원: 인상률 읽기·저장 막힘', !!(await api(p, 'dispatch.rateUp', { cust: '쿠팡부자재' })).error && !!(await api(p, 'dispatch.rateUpSave', { cust: '쿠팡부자재', ym: M0, pct: 5 })).error);
  await T.relog(p, 'ptn2', u3.tempPassword);
  var pr = await api(p, 'dispatch.rates', {});
  ok('협력사: 운송비 계산용 값은 받음 · 인상률 저장 막힘', pr.up && pr.up['쿠팡부자재'] && pr.up['쿠팡부자재'][M1] === 10 && !!(await api(p, 'dispatch.rateUpSave', { cust: '쿠팡부자재', ym: M0, pct: 5 })).error, pr.up);
  await T.done(o);
});
