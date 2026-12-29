// AI 한번에 짜기·AI 도움: 대수를 가장 적게(18 → 1대, 36 → 18·18), 여러 대면 고르게(46 → 16·16·14), 3.9 제품은 16까지, 가는 길이라도 멀면 안 묶음
// 오더변경: 뒤 호차를 밀지 않고 맨 마지막 새 호차 또는 미배정으로 (이미 보낸 문자의 호차 번호가 안 바뀌게)
var T = require('../lib/browser.js'), ok = T.ok, api = T.api, K = '쿠팡부자재';
T.run(async function () {
  var o = await T.open({ login: false, init: function () {
    window.__demoGeo = { '가상도 출발로 1': { lat: 37.0, lng: 127.0 }, '가상도 앞시 앞로 1': { lat: 37.1, lng: 127.0 }, '가상도 먼시 먼로 1': { lat: 37.6, lng: 127.0 } };
    for (var i = 1; i <= 6; i++) window.__demoGeo['가상도 가상시 옆로 ' + i] = { lat: 37.3 + i * 0.008, lng: 127.0 }; // 0.9km 간격
  } }), p = o.page;
  await T.login(p, 'admin', 'demo1234');
  await api(p, 'loading.save', { cust: K, place: { name: '테스트출발', addr: '가상도 출발로 1' } });
  await p.reload(); await p.waitForTimeout(800);
  var near = function (i) { return '가상도 가상시 옆로 ' + i; }, day = 1;
  /** rows: [센터, 주소, 번들, 품목] → AI 한번에 짜기 결과 [{b, fc}] (창은 열어 둠) */
  var plan = async function (rows) {
    var date = '2026-11-' + String(day++).padStart(2, '0'); await T.dispatch(p, date, K);
    await T.paste(p, rows.map(function (r, i) { return T.orderRow(date, i + 1, r[0], r[1], r[2], r[3] ? { 2: r[3] } : null); }).join('\n')); await p.waitForTimeout(400);
    await p.click('#dpPlanAll'); await p.waitForSelector('#paBody .adv-truck');
    return p.$$eval('#paBody .adv-truck', function (l) { return l.map(function (e) { return { b: Number(/([\d.]+)번들/.exec(e.querySelector('.adv-h').textContent)[1]), fc: [].map.call(e.querySelectorAll('td.left b'), function (x) { return x.textContent; }).sort().join('+'), t: e.querySelector('.adv-h').textContent }; }); });
  };
  var bs = function (r) { return r.map(function (x) { return x.b; }).sort(function (a, b) { return b - a; }).join(); }, shut = function () { return p.click('.modal [data-close]'); };
  var many = function (fc, addr, n, b, item) { var a = []; for (var i = 0; i < n; i++) a.push([fc, addr, b, item]); return a; };

  var r = await plan([['A', near(1), 9], ['B', near(2), 9]]); ok('9+9 = 18번들 → 한 대', bs(r) === '18', r); await shut();
  r = await plan(many('A', near(1), 3, 12)); ok('12번들 오더 3개는 오더를 못 쪼개서 3대', bs(r) === '12,12,12', r); await shut();
  r = await plan(many('A', near(1), 6, 6)); ok('한 착지 36번들 → 18·18', bs(r) === '18,18', r); await shut();
  r = await plan([['A', near(1), 12], ['B', near(2), 12], ['C', near(3), 6], ['D', near(4), 6]]); ok('여러 착지 36번들 → 18·18', bs(r) === '18,18', r); await shut();
  r = await plan(many('A', near(1), 23, 2)); ok('한 착지 46번들 → 16·16·14 (18·18·10 아님)', bs(r) === '16,16,14', r); await shut();
  r = await plan([['A', near(1), 9], ['B', near(2), 9], ['C', near(3), 5], ['D', near(4), 5]]); ok('여러 착지 28번들 → 14·14', bs(r) === '14,14', r); await shut();
  r = await plan(many('A', near(1), 10, 2).concat([['B', near(2), 16]])); ok('20번들 착지 + 16번들 착지 → 18·18 (3대 아님)', bs(r) === '18,18', r); await shut();
  r = await plan([['A', near(1), 9, '필름 3.9'], ['B', near(2), 9]]); ok('3.9 제품이 있으면 18번들로 안 합침', bs(r) === '9,9', r); await shut();
  r = await plan(many('A', near(1), 9, 2, '3.9 박스')); ok('3.9 제품 18번들 착지 → 2대로 고르게', bs(r) === '10,8' && /3\.9 제품\(최대 16\)/.test(r[0].t), r); await shut();
  r = await plan([['A', near(1), 9, '13.9 롤'], ['B', near(2), 9, '3.95 롤']]); ok('13.9·3.95는 3.9 제품이 아님', bs(r) === '18', r); await shut();
  r = await plan([['앞', '가상도 앞시 앞로 1', 4], ['먼', '가상도 먼시 먼로 1', 5]]); ok('가는 길 위라도 멀면 안 묶음', bs(r) === '5,4', r); await shut();
  await p.click('#dpAdvisor'); await p.waitForSelector('#advBody .adv-truck'); ok('AI 도움도 먼 곳은 혼자', (await p.$$('#advBody .adv-tb tr')).length === 1 && /같이 묶을 착지가 없어요/.test(await T.text(p, '#advBody'))); await shut();

  // 적용하면 창에서 본 대로 호차가 생김 (나눈 착지도 오더가 빠지거나 겹치지 않게)
  r = await plan(many('A', near(1), 23, 2)); await p.click('#paApply'); await p.waitForTimeout(1500);
  var date = '2026-11-' + String(day - 1).padStart(2, '0'), d = await api(p, 'dispatch.day', { cust: K, date: date }), cnt = {}; d.orders.forEach(function (x) { cnt[x.truck] = (cnt[x.truck] || 0) + 2; });
  ok('적용: 3대 16·16·14, 빠진 오더 없음', Object.keys(cnt).join() === '1,2,3' && Object.keys(cnt).map(function (k) { return cnt[k]; }).sort().join() === '14,16,16', cnt);

  // 오더변경: 번호 안 밀림
  date = '2026-11-28'; await T.dispatch(p, date, K);
  await T.paste(p, ['가', '나', '다', '라'].map(function (f, i) { return T.orderRow(date, i + 1, f, near(i + 1), 2); }).join('\n'));
  var id = {}; d = await api(p, 'dispatch.day', { cust: K, date: date }); d.orders.forEach(function (x) { id[x.d.fc] = x.id; });
  await api(p, 'dispatch.save', { cust: K, date: date, orders: [['가', 1], ['나', 1], ['다', 2], ['라', 3]].map(function (x, i) { return { id: id[x[0]], truck: x[1], seq: i + 1 }; }), trucks: [{ no: 1 }, { no: 2, car: '가상1111', status: '정보넘김' }, { no: 3, car: '가상2222' }] });
  var open = async function () { await T.dispatch(p, '2026-11-27', K); await T.dispatch(p, date, K); await p.waitForTimeout(1200); };
  var state = async function () { await p.waitForTimeout(1600); var x = await api(p, 'dispatch.day', { cust: K, date: date }), s = {}; x.orders.forEach(function (y) { s[y.d.fc] = y.truck; }); s.car = x.trucks.map(function (t) { return t.no + ':' + (t.car || '') + ':' + t.token; }).sort().join(); return s; };
  await open(); var tk = (await state()).car.split(',').filter(function (x) { return /^[23]:/.test(x); }).join();
  var asked = []; p.on('dialog', function (g) { asked.push(g.message()); g.accept().catch(function () {}); });
  var mv = async function (no, pick, to) { await p.evaluate(function (n) { document.querySelector('[data-tmove="부자재-인천|' + n + '"]').click(); }, no); await p.waitForSelector('#mvTo'); var t = await T.text(p, '#mvTo'); for (var i = 0; i < pick.length; i++) await p.check('[data-mv="' + pick[i] + '"]'); await p.selectOption('#mvTo', to); await p.click('#mvOk'); return t; };
  var tx = await mv(1, [1], 'new'), s = await state();
  ok('새 호차는 맨 마지막(4호차) · 2·3호차는 번호·차량·링크 그대로', s['가'] === 1 && s['나'] === 4 && s['다'] === 2 && s['라'] === 3 && s.car.indexOf(tk) !== -1, [s, tk]);
  ok('밀기 문구 없음', !/밀기|끼워/.test(tx) && /맨 마지막에 새 호차로 추가 \(4호차/.test(tx), tx);
  await mv(4, [0], 'none'); s = await state();
  ok('미배정으로 되돌리기 (모두 빼면 한 번 물어봄)', (s['나'] === '' || s['나'] == null) && s['다'] === 2 && s['라'] === 3 && s.car.indexOf(tk) !== -1 && asked.length === 1 && /4호차가 없어지고/.test(asked[0]), [s, asked]);
  // 체크해서 떼어낼 때도 맨 마지막
  await p.fill('[data-t="' + id['나'] + '"]', '1'); await p.dispatchEvent('[data-t="' + id['나'] + '"]', 'change'); s = await state(); ok('다시 1호차로', s['나'] === 1 && s.car.indexOf(tk) !== -1, [s, tk]);
  await p.check('[data-sel="' + id['나'] + '"]'); await p.click('#dpGroup'); s = await state();
  ok('체크 → 새 호차로 묶기도 맨 마지막', s['나'] === 4 && s['다'] === 2 && s['라'] === 3 && s.car.indexOf(tk) !== -1, [s, tk]);
  await T.done(o);
});
