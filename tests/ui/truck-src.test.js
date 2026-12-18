// 호차 '배차 업체'(차를 준 업체명·전화 · 직원만): 조일배차 실제 배차금액 창에서 입력 → 호차 표 작은 표시 · ⋯ 메뉴(자동완성) → 월별 기록 표에서 고치기(화면 먼저) → 차도리 엑셀 '기타' · 협력사엔 안 보임 (가짜 값)
var T = require('../lib/browser.js'), ok = T.ok, api = T.api, path = require('path'), fs = require('fs');
var XLSXF = path.join(__dirname, '..', 'sb', 'node_modules', 'xlsx', 'dist', 'xlsx.full.min.js');
var DATE = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), K = '쿠팡부자재/평택', SRC = '가짜운송 010-0000-0000';
T.run(async function () {
  var o = await T.open(), p = o.page;
  if (fs.existsSync(XLSXF)) await p.route(/xlsx\.full\.min\.js/, function (r) { r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(XLSXF, 'utf8') }); });
  await api(p, 'dispatch.ratesSave', { cust: '쿠팡부자재', mode: 'add', rows: ['1톤', '2.5톤', '3.5톤', '5톤'].map(function (t) { return { from: '테스트출발', to: '가상시', ton: t, price: 100000 }; }) });
  await api(p, 'dispatch.mapSave', { fc: '센터1', dest: '가상시' }); await api(p, 'dispatch.mapSave', { fc: '센터2', dest: '가상시' });
  await api(p, 'loading.save', { cust: '쿠팡부자재', place: { name: '테스트출발', addr: '가상도 가상시 출발로 1' } });
  await api(p, 'dispatch.import', { cust: K, rows: [{ date: DATE, key: 's1', d: { fc: '센터1', bundle: '5', kg: '500', date: DATE, from: '테스트출발', addr: '가상도 가상시 1' } }, { date: DATE, key: 's2', d: { fc: '센터2', bundle: '4', kg: '400', date: DATE, from: '테스트출발', addr: '가상도 가상시 2' } }] });
  var d = await api(p, 'dispatch.day', { cust: K, date: DATE });
  await api(p, 'dispatch.save', { cust: K, date: DATE, orders: d.orders.map(function (x, i) { return { id: x.id, truck: i + 1, seq: 1 }; }), trucks: [{ no: 1, car: '00가0001' }, { no: 2, car: '00가0002' }] });
  await api(p, 'dispatch.priceSave', { cust: '쿠팡부자재', ym: DATE.slice(0, 7), price: 10000 });
  await p.reload(); await p.waitForTimeout(800); await T.dispatch(p, DATE, '쿠팡부자재'); await T.tab(p, '부자재-평택');
  await p.waitForSelector('select[data-st="부자재-평택|1"]', { timeout: 10000 });

  // 조일배차 → 실제 배차금액 창에 배차 업체 칸
  await p.selectOption('select[data-st="부자재-평택|1"]', '조일배차'); await p.waitForSelector('.modal [data-fv="cost"]', { timeout: 8000 });
  ok('조일배차 창에 배차 업체 칸', !!(await p.$('.modal [data-src]')) && /배차 업체/.test(await T.text(p, '.modal')));
  await p.fill('.modal [data-fv="cost"]', '240,000'); await p.fill('.modal [data-src]', SRC);
  if (process.env.SHOT) { await p.setViewportSize({ width: 900, height: 720 }); await (await p.$('.modal')).screenshot({ path: process.env.SHOT }); await p.setViewportSize({ width: 1600, height: 1000 }); }
  await p.click('#fareSave'); await p.waitForTimeout(4000);
  var mk = await p.$('.dp-tt .tt-src[data-tsrc="부자재-평택|1"]');
  ok('호차 칸에 작은 표시 · 마우스 올리면 내용', !!mk && (await mk.getAttribute('title')).indexOf(SRC) !== -1, mk && await mk.getAttribute('title'));
  ok('적지 않은 호차는 표시 없음', !(await p.$('.dp-tt .tt-src[data-tsrc="부자재-평택|2"]')));
  d = await api(p, 'dispatch.day', { cust: K, date: DATE });
  ok('서버: 조일배차·실제 매입·배차 업체', d.trucks[0].status === '조일배차' && d.trucks[0].cost === 240000 && d.trucks[0].src === SRC, d.trucks[0]);

  // ⋯ 메뉴 → 다른 호차 · 자동완성에 앞서 쓴 값
  await p.evaluate(function () { document.querySelector('button[data-tsrc="부자재-평택|2"]').click(); }); await p.waitForSelector('.modal [data-src]');
  var opts = await p.$$eval('.modal #dpSrcList option', function (a) { return a.map(function (x) { return x.value; }); });
  ok('자동완성: 이 업체에서 쓴 값', opts.indexOf(SRC) !== -1, opts);
  await p.fill('.modal [data-src]', '가짜물류'); await p.click('#srcSave'); await p.waitForTimeout(4000);
  d = await api(p, 'dispatch.day', { cust: K, date: DATE });
  ok('⋯ 메뉴로 다른 호차도 저장', d.trucks[1].src === '가짜물류' && d.trucks[0].src === SRC, d.trucks.map(function (t) { return t.src; }));
  var h = await api(p, 'dispatch.history', { cust: K, date: DATE, tk: d.trucks[1].token });
  ok('변경 이력에 배차 업체', (h.list || []).some(function (x) { return x.chg && x.chg.src; }), h);

  // 월별 기록 표: 칸 · 고치기(화면 먼저 · 서버가 늦어도)
  await p.click('#dpView [data-v="month"]'); await p.waitForSelector('.dp-mtab', { timeout: 10000 });
  var mt = await T.text(p, '.dp-mtab');
  ok('월별 기록 표에 배차 업체 칸·값', /배차 업체/.test(mt) && mt.indexOf(SRC) !== -1 && mt.indexOf('가짜물류') !== -1, mt);
  await T.slow(p, 1500);
  await p.click('[data-msrc="부자재-평택|' + DATE + '|2"]'); await p.waitForSelector('.modal [data-src]'); await p.fill('.modal [data-src]', '가짜물류2 010-0000-0001');
  var t0 = Date.now(); await p.click('#dpSrcOk'); await p.waitForFunction(function () { return /가짜물류2/.test(document.querySelector('.dp-mtab').innerText); }, null, { timeout: 8000 });
  ok('월별 기록: 화면에 바로 (1초 안)', Date.now() - t0 < 1000, Date.now() - t0);
  await p.waitForTimeout(4000);
  ok('월별 기록: 서버에도 저장', (await api(p, 'dispatch.day', { cust: K, date: DATE })).trucks[1].src === '가짜물류2 010-0000-0001');

  // 차도리 엑셀: 기타 칸 = 배차 업체 (호차 첫 줄)
  if (!fs.existsSync(XLSXF)) console.log('PASS (건너뜀) 엑셀 라이브러리가 없어요 — tests/sb 에서 npm install');
  else {
    var X = require(path.join(__dirname, '..', 'sb', 'node_modules', 'xlsx'));
    await p.click('#dpCha'); await p.waitForSelector('#chSale', { timeout: 8000 }); await p.fill('#chSale', 'S1');
    var w = p.waitForEvent('download', { timeout: 15000 }); await p.click('#chGo'); var dl = await w;
    var wb = X.read(fs.readFileSync(await dl.path())), rows = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }), hd = rows[6], ci = hd.indexOf('기타'), cc = hd.indexOf('차량번호');
    var by = function (car) { return rows.slice(7).filter(function (r) { return r[cc] === car; }).map(function (r) { return r[ci]; }); };
    ok('차도리: 기타 칸에 배차 업체', ci !== -1 && JSON.stringify(by('00가0001')) === JSON.stringify([SRC]) && JSON.stringify(by('00가0002')) === JSON.stringify(['가짜물류2 010-0000-0001']), [ci, by('00가0001'), by('00가0002')]);
    await p.click('.modal [data-close]');
  }

  // 협력사: 안 보임
  var u = await api(p, 'admin.createUser', { id: 'ptns', name: '협력에스', role: 'partner', perms: [], dispTabs: [K] });
  await T.relog(p, 'ptns', u.tempPassword); await p.waitForTimeout(600); await T.dispatch(p, DATE, '쿠팡부자재').catch(function () {}); await p.waitForTimeout(1500);
  ok('협력사: 서버가 배차 업체를 안 보냄', (await api(p, 'dispatch.day', { cust: K, date: DATE })).trucks.every(function (t) { return !('src' in t); }));
  ok('협력사: 호차 표는 보이고 표시·메뉴 없음', !!(await p.$('.dp-tt select[data-st]')) && !(await p.$('.tt-src')) && !(await p.$('[data-tsrc]')));
  await T.done(o);
});
