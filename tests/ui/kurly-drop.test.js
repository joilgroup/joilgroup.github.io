// 컬리 탭 '하차 상세': 공지 창 세 번째 칸(컬리 탭만) → 오더 표 📦 · 문자 하차지 블록(센터·주소 줄은 그대로, 시간·도크·담당자 대신 적은 글) · 기사 링크(줄바꿈·전화 걸기) · 다른 탭은 그대로 (데모 · 가짜 값)
var T = require('../lib/browser.js'), ok = T.ok, api = T.api, DATE = '2026-11-18', K = '쿠팡부자재/컬리-평택';
var SHOT = process.env.SHOT_DIR || '';
T.run(async function () {
  var o = await T.open(), p = o.page;
  var shut = function () { return p.evaluate(function () { var l = [].filter.call(document.querySelectorAll('[data-close]'), function (b) { return b.offsetParent; }); if (l.length) l[l.length - 1].click(); }); };
  await T.dispatch(p, DATE, '쿠팡부자재');
  var tabs = (await api(p, 'dispatch.tabs', { cust: '쿠팡부자재' })).tabs;
  await api(p, 'dispatch.tabsSave', { cust: '쿠팡부자재', tabs: tabs.concat([{ name: '컬리-평택', suf: '/컬리', prefix: '컬리' }]) });
  var od = function (fc, addr, b, m1) { return { from: '테스트출발', fc: fc, item: '품목' + b, bundle: String(b), kg: String(b * 100), addr: addr, hours: '09~18', dock: '도크' + b, m1: m1 || '' }; };
  await api(p, 'dispatch.import', { cust: K, rows: [{ date: DATE, key: 'kd1', d: od('MK_가상', '가상도 가상시 컬리로 1', 5, '010-0000-1111') }, { date: DATE, key: 'kd2', d: od('MK_가상', '가상도 가상시 컬리로 1', 3, '010-0000-1111') }, { date: DATE, key: 'kd3', d: od('MK_둘', '가상도 가상시 둘로 2', 2) }] });
  await api(p, 'dispatch.import', { cust: '쿠팡부자재', rows: [{ date: DATE, key: 'cd1', d: od('센터A', '가상도 가상시 가상로 9', 4, '010-0000-2222') }] });
  var dk = await api(p, 'dispatch.day', { cust: K, date: DATE }), dc = await api(p, 'dispatch.day', { cust: '쿠팡부자재', date: DATE });
  await api(p, 'dispatch.save', { cust: K, date: DATE, orders: dk.orders.map(function (x, i) { return { id: x.id, truck: 1, seq: i + 1 }; }), trucks: [{ no: 1, car: '12가3456', driver: '가짜기사' }] });
  await api(p, 'dispatch.save', { cust: '쿠팡부자재', date: DATE, orders: [{ id: dc.orders[0].id, truck: 1, seq: 1 }], trucks: [{ no: 1 }] });
  var ids = {}; dk.orders.forEach(function (x) { ids[x.key] = x.id; });

  // 다른 탭(부자재-인천): 하차 상세 칸 없음
  await T.dispatch(p, '2026-11-19', '쿠팡부자재'); await T.dispatch(p, DATE, '쿠팡부자재'); await T.tab(p, '부자재-인천');
  await p.click('[data-note="' + dc.orders[0].id + '"]'); await p.waitForSelector('#onSave');
  ok('부자재 탭 공지 창: 하차 상세 칸 없음', !(await p.$('#onDrop')));
  await shut(); await p.waitForTimeout(300);
  var msgOf = async function (key) { await p.evaluate(function (k) { document.querySelector('[data-preview="' + k + '"]').click(); }, key); await p.waitForSelector('.dp-msg'); var t = await p.$eval('.dp-msg', function (e) { return e.textContent; }); await shut(); await p.waitForTimeout(300); return t; };
  var cm0 = await msgOf('부자재-인천|1');

  // 컬리 탭: 공지 창에 하차 상세 → 저장
  await T.tab(p, '컬리-평택');
  var DROP = '냉장 2층 A동 201도크 010-0000-0000 154BOX 1.71PLT\n  상온 1층 B동 105도크 010-0000-0001 20BOX  \n\n';
  await p.click('[data-note="' + ids.kd1 + '"]'); await p.waitForSelector('#onDrop');
  ok('컬리 탭 공지 창: 하차 상세 칸 + 예시', /하차 상세/.test(await T.text(p, '.modal')) && /010-0000-0000/.test(await p.getAttribute('#onDrop', 'placeholder')));
  await p.fill('#onDrop', DROP);
  if (SHOT) { await p.waitForTimeout(800); await (await p.$('.modal')).screenshot({ path: SHOT + '/drop-modal.png' }); }
  await p.click('#onSave'); await p.waitForTimeout(800);
  await p.click('[data-note="' + ids.kd2 + '"]'); await p.waitForSelector('#onDrop'); await p.fill('#onDrop', DROP); await p.click('#onSave'); await p.waitForTimeout(800);
  var d1 = await api(p, 'dispatch.day', { cust: K, date: DATE }), by = function (D, k) { return D.orders.filter(function (x) { return x.key === k; })[0]; };
  var want = '냉장 2층 A동 201도크 010-0000-0000 154BOX 1.71PLT\n상온 1층 B동 105도크 010-0000-0001 20BOX';
  ok('저장: 오더 data 의 drop (줄 끝 공백·빈 줄 정리) · 공지는 그대로 빈 값', by(d1, 'kd1').d.drop === want && by(d1, 'kd2').d.drop === want && !by(d1, 'kd3').d.drop && !by(d1, 'kd1').noteIn && !by(d1, 'kd1').noteDrv, by(d1, 'kd1'));
  await T.dispatch(p, '2026-11-19', '쿠팡부자재'); await T.dispatch(p, DATE, '쿠팡부자재'); await T.tab(p, '컬리-평택');
  var tag = await p.$$eval('.nt.drop', function (l) { return l.map(function (x) { return x.title; }); });
  ok('오더 표: 📦 하차 상세 (마우스 올리면 내용)', tag.length === 2 && tag[0] === want, tag);

  // 문자
  var km = await msgOf('컬리-평택|1'), L = km.split('\n'), i1 = L.indexOf('가상도 가상시 컬리로 1');
  ok('문자: 센터 줄 → 주소 줄 → 적은 글(같은 글은 한 번)', /^MK_가상 \/ 8번들/.test(L[i1 - 1]) && L[i1 + 1] === '냉장 2층 A동 201도크 010-0000-0000 154BOX 1.71PLT' && L[i1 + 2] === '상온 1층 B동 105도크 010-0000-0001 20BOX' && L[i1 + 3] === '' && (km.match(/201도크/g) || []).length === 1, L);
  ok('문자: 하차 상세 있는 곳은 시간·도크·담당자 줄 없음', L.slice(i1 - 1, i1 + 3).join('\n').indexOf('09~18') === -1 && km.indexOf('010-0000-1111') === -1 && km.indexOf('도크5') === -1, L);
  var i2 = L.indexOf('가상도 가상시 둘로 2');
  ok('문자: 하차 상세 없는 하차지는 예전 그대로', L[i2 + 1] === '09~18' && L[i2 + 2] === '도크2', L);
  ok('문자: 맨 위·맨 끝(기사 링크)은 그대로', L[0] === DATE && /^총 10번들/.test(L[1]) && /착지·길안내·인수증 올리기/.test(km) && /drv\.html#[0-9a-f]{20}$/.test(km), L);
  if (SHOT) { await p.evaluate(function () { document.querySelector('[data-preview="컬리-평택|1"]').click(); }); await p.waitForSelector('.dp-msg'); await p.waitForTimeout(800); await (await p.$('.modal')).screenshot({ path: SHOT + '/drop-msg.png' }); await shut(); await p.waitForTimeout(300); }
  await T.tab(p, '부자재-인천');
  ok('부자재 탭 문자: 그대로', (await msgOf('부자재-인천|1')) === cm0 && /09~18/.test(cm0) && /010-0000-2222/.test(cm0), cm0);

  // 기사 링크 (데모 서버 · drv.html)
  var tok = (await api(p, 'dispatch.day', { cust: K, date: DATE })).trucks[0].token, dg = await api(p, 'drv.get', { t: tok });
  ok('drv.get: 하차지에 drop (한 번) · 없는 곳은 없음', JSON.stringify(dg.stops[0].drop) === JSON.stringify([want]) && !('drop' in dg.stops[1]), dg.stops);
  var g = await o.ctx.newPage(); g.errs = []; g.on('pageerror', function (e) { g.errs.push(e.message); });
  await g.route('**/config.js', function (r) { r.fulfill({ contentType: 'application/javascript', body: "window.JOIL_CONFIG={API_URL:''};" }); });
  await g.route(/^https?:\/\/(?!localhost)/, function (r) { r.abort(); });
  await g.setViewportSize({ width: 390, height: 800 });
  await g.goto(T.url + 'drv.html#' + tok); await g.waitForSelector('#st1');
  var s0 = await T.text(g, '#st0'), s1 = await T.text(g, '#st1');
  ok('기사 링크: 적은 글 줄마다 · 시간·도크·담당자 대신', /냉장 2층 A동 201도크/.test(s0) && /상온 1층 B동 105도크/.test(s0) && (await g.$$eval('#st0 .drop > div', function (l) { return l.length; })) === 2 && !/⏰/.test(s0) && !/도크5/.test(s0) && !/010-0000-1111/.test(s0), s0);
  ok('기사 링크: 글 속 전화번호 → 전화 걸기', (await g.$$eval('#st0 .drop a.tel', function (l) { return l.map(function (a) { return a.getAttribute('href'); }).join(','); })) === 'tel:01000000000,tel:01000000001');
  ok('기사 링크: 주소·길안내·인수증은 그대로', /가상도 가상시 컬리로 1/.test(s0) && /인수증|거래명세서/.test(s0) && !!(await g.$('#st0 input[type=file]')));
  ok('기사 링크: 하차 상세 없는 곳은 예전 그대로', /⏰ 09~18/.test(s1) && /도크2/.test(s1) && !(await g.$('#st1 .drop')), s1);
  ok('기사 화면 오류 없음', !g.errs.length, g.errs);
  await g.close();

  // 비우면 지워짐
  await T.tab(p, '컬리-평택');
  await p.click('[data-note="' + ids.kd2 + '"]'); await p.waitForSelector('#onDrop'); await p.fill('#onDrop', ''); await p.click('#onSave'); await p.waitForTimeout(800);
  var d2 = await api(p, 'dispatch.day', { cust: K, date: DATE });
  ok('비우면 drop 칸이 없어짐 (다른 오더 것은 남음)', !('drop' in by(d2, 'kd2').d) && by(d2, 'kd1').d.drop === want, [by(d2, 'kd1').d, by(d2, 'kd2').d]);
  // 한 하차지에 적은 오더(kd1)와 안 적은 오더(kd2)가 섞이면: 오더 순서대로 나열 (안 적은 오더 = 시간 + 도크·담당자·번들)
  await T.dispatch(p, '2026-11-19', '쿠팡부자재'); await T.dispatch(p, DATE, '쿠팡부자재'); await T.tab(p, '컬리-평택');
  var mm = await msgOf('컬리-평택|1'), M = mm.split('\n'), j1 = M.indexOf('가상도 가상시 컬리로 1');
  ok('섞임 문자: 주소 → 적은 글 → 안 적은 오더 시간·도크·담당자·번들', M[j1 + 1] === '냉장 2층 A동 201도크 010-0000-0000 154BOX 1.71PLT' && M[j1 + 2] === '상온 1층 B동 105도크 010-0000-0001 20BOX' && M[j1 + 3] === '09~18' && M[j1 + 4] === '도크3 / 010-0000-1111 / 3번들' && M[j1 + 5] === '', M);
  var dg2 = await api(p, 'drv.get', { t: tok });
  ok('섞임 drv.get: 두 오더 모두 (적은 글 + 안 적은 오더 한 덩어리)', JSON.stringify(dg2.stops[0].drop) === JSON.stringify([want, '⏰ 09~18\n도크3 / 010-0000-1111 / 3번들']) && !('drop' in dg2.stops[1]) && !('mix' in dg2.stops[0]), dg2.stops);
  await T.done(o);
});
