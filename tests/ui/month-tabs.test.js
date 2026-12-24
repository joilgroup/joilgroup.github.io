// 월별 기록 탭 고르기: 처음엔 전체 · 누르면 그 탭만 · Ctrl 누르고 누르면 여러 개 · [조회]를 눌러야 표가 바뀜 · [전체] (가짜 데이터)
var T = require('../lib/browser.js'), ok = T.ok, api = T.api;
var DATE = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
T.run(async function () {
  var o = await T.open(), p = o.page;
  var add = async function (K, key, fc) {
    await api(p, 'dispatch.import', { cust: K, rows: [{ date: DATE, key: key, d: { fc: fc, bundle: '5', kg: '500', date: DATE, from: '가짜출발', addr: '가상도 1' } }] });
    var d = await api(p, 'dispatch.day', { cust: K, date: DATE });
    await api(p, 'dispatch.save', { cust: K, date: DATE, orders: d.orders.map(function (x) { return { id: x.id, truck: 1, seq: 1 }; }), trucks: [{ no: 1 }] });
  };
  var tabs = (await api(p, 'dispatch.tabs', { cust: '쿠팡부자재' })).tabs.filter(function (t) { return !t.hidden; }).slice(0, 2);
  ok('탭 2개 이상 (준비)', tabs.length === 2, tabs);
  await add('쿠팡부자재' + tabs[0].suf, 'a1', '가짜센터A'); await add('쿠팡부자재' + tabs[1].suf, 'b1', '가짜센터B');
  await p.reload(); await p.waitForTimeout(800); await T.dispatch(p, DATE, '쿠팡부자재');
  await p.click('#dpView [data-v="month"]'); await p.waitForSelector('.dp-mtab', { timeout: 10000 });
  var rowsTxt = function () { return T.text(p, '.dp-mtab tbody'); };
  var onTabs = function () { return p.$$eval('#dpMTabs .chip.on', function (b) { return b.map(function (x) { return x.textContent; }); }); };
  var A = tabs[0].name, B = tabs[1].name;
  ok('처음엔 [전체] · 두 탭 오더 다 보임', (await onTabs()).join() === '전체' && /가짜센터A/.test(await rowsTxt()) && /가짜센터B/.test(await rowsTxt()), await onTabs());
  await p.click('#dpMTabs [data-mt="' + A + '"]');
  ok('누르면 그 탭만 표시 · 아직 표는 그대로 · [조회] 안내', (await onTabs()).join() === A && /가짜센터B/.test(await rowsTxt()) && /조회/.test(await T.text(p, '#dpMTabs')));
  await p.click('#dpMGo'); await p.waitForTimeout(300);
  ok('[조회] → 그 탭만', /가짜센터A/.test(await rowsTxt()) && !/가짜센터B/.test(await rowsTxt()));
  await p.click('#dpMTabs [data-mt="' + B + '"]', { modifiers: ['Control'] });
  ok('Ctrl 누르고 누르면 여러 개', (await onTabs()).sort().join() === [A, B].sort().join(), await onTabs());
  await p.click('#dpMGo'); await p.waitForTimeout(300);
  ok('[조회] → 두 탭', /가짜센터A/.test(await rowsTxt()) && /가짜센터B/.test(await rowsTxt()));
  await p.click('#dpMTabs [data-mt="' + B + '"]'); await p.click('#dpMGo'); await p.waitForTimeout(300);
  ok('Ctrl 없이 누르면 다시 하나만', !/가짜센터A/.test(await rowsTxt()) && /가짜센터B/.test(await rowsTxt()));
  await p.click('#dpMTabs [data-mtall]'); await p.click('#dpMGo'); await p.waitForTimeout(300);
  ok('[전체] → 다 보임', /가짜센터A/.test(await rowsTxt()) && /가짜센터B/.test(await rowsTxt()) && (await onTabs()).join() === '전체');
  await T.done(o);
});
