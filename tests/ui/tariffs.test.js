// 타리프 여러 개 (데모 모드): 관리자 목록·추가 창(미리보기) · 단건 견적에서 거래처 → 기본 타리프 자동 · 결과·기록에 타리프 이름 (가짜 숫자)
var T = require('../lib/browser.js'), ok = T.ok, api = T.api;
T.run(async function () {
  var o = await T.open(), p = o.page;
  var DEF = { name: '가짜 거리별', baseKm: 10, unit: 100, opt: { region: false, downhill: false, round: { unit: 100, mode: 'round' } }, tons: [{ name: '1톤', base: 50000, perKm: 600 }, { name: '5톤', base: 110000, perKm: 850 }] };
  var r = await api(p, 'admin.tariffs', { op: 'save', tariff: DEF });
  ok('데모 서버: 공식형 추가', r.id === 'T1' && r.tariffs.length === 2, r);
  var c = await api(p, 'custs.save', { cust: { name: '가짜상사', tariff: 'T1' } });
  ok('데모 서버: 거래처 기본 타리프', c.custs.filter(function (x) { return x.name === '가짜상사'; })[0].tariff === 'T1', c);

  // 단건 견적: 거래처를 고르면 그 거래처 기본 타리프로
  await p.reload(); await p.waitForTimeout(800); // 화면이 들고 있던 거래처 목록을 새로
  await p.evaluate(function () { location.hash = '#/calc'; }); await p.waitForSelector('#tfSel', { timeout: 10000 });
  var opts = await p.$$eval('#tfSel option', function (xs) { return xs.map(function (x) { return x.value; }); });
  ok('타리프 고르기: 기존·공식형', opts.join() === 'default,T1', opts);
  ok('처음엔 전사 기본(기존 타리프)', await p.$eval('#tfSel', function (x) { return x.value; }) === 'default');
  var cid = c.custs.filter(function (x) { return x.name === '가짜상사'; })[0].id;
  await p.selectOption('#tfCust', cid);
  ok('거래처 고르면 그 거래처 기본 타리프', await p.$eval('#tfSel', function (x) { return x.value; }) === 'T1');
  await p.fill('#origin', '서울 중구 가상로 1'); await p.fill('#dest', '대전 서구 가상로 2');
  await p.click('#calcBtn'); await p.waitForSelector('#result [data-tariff]', { timeout: 15000 });
  await p.waitForTimeout(900);
  var cells = await p.$$eval('#result table.qrow tbody td.total', function (xs) { return xs.map(function (x) { return x.innerText.trim(); }); });
  ok('타리프에 없는 톤 칸은 – (NaN 아님)', cells.indexOf('–') !== -1 && !cells.some(function (x) { return /NaN/.test(x); }), cells);
  ok('결과에 타리프 이름', (await T.text(p, '#result [data-tariff]')) === '가짜 거리별', await T.text(p, '#result [data-tariff]'));
  var q = await api(p, 'quote', { origin: '서울 중구 가상로 1', dest: '대전 서구 가상로 2', tariff: 'T1' });
  var five = q.result.rows.filter(function (x) { return x.ton === '5톤'; })[0], km = q.result.km;
  ok('공식형 금액 (5톤 = 110,000 + (km−10) × 850, 100원 반올림 · 지역 할증 없음)', five.total === Math.floor((110000 + Math.max(0, km - 10) * 850) / 100 + 0.5) * 100 && q.result.regionTotal === 0, [km, five]);
  ok('타리프에 없는 톤은 –', q.result.rows.filter(function (x) { return x.ton === '25톤'; })[0].total === null);
  var h = await api(p, 'history.get', { recordId: q.recordId });
  ok('기록(스냅샷)에 타리프', h.meta.tariff && h.meta.tariff.name === '가짜 거리별', h.meta);

  // 관리자 → 타리프: 목록 + 추가 창 미리보기
  await p.evaluate(function () { location.hash = '#/admin/tariff'; }); await p.waitForSelector('#tfTable', { timeout: 15000 });
  var lt = await T.text(p, '#tfTable');
  ok('관리자 타리프 목록', /기존 타리프/.test(lt) && /가짜 거리별/.test(lt) && /전사 기본/.test(lt), lt);
  await p.click('#tfAdd'); await p.waitForSelector('#tfTons', { timeout: 5000 });
  await p.fill('#tfN', '가짜 두번째');
  await p.fill('#tfTons tr[data-t="1톤"] [data-k="base"]', '50000'); await p.fill('#tfTons tr[data-t="1톤"] [data-k="perKm"]', '600');
  await p.fill('#tfPk', '95');
  await p.waitForFunction(function () { var e = document.querySelector('#tfPrev'); return e && /101,000/.test(e.innerText); }, null, { timeout: 4000 }).catch(function () {}); // 느린 기기에서 창이 막 열린 때
  ok('추가 창 미리보기: 1톤 95km = 101,000', /101,000/.test(await T.text(p, '#tfPrev')), await T.text(p, '#tfPrev'));
  await p.click('#tfSave'); await p.waitForTimeout(600);
  ok('저장 → 목록에 추가', /가짜 두번째/.test(await T.text(p, '#tfTable')));
  await T.done(o);
});
