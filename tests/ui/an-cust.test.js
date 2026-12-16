// 매출매입 분석: 처음 기간 = 올해 1월~12월(자료 있는 달) · 빠른 선택은 누르면 그 업체만(Ctrl 누르면 여러 개) · 매출처별 표에 매출 비중 칸 없음 · PDF 미리보기 (가짜 데이터)
var T = require('../lib/browser.js'), ok = T.ok;
var Y = String(new Date(Date.now() + 9 * 3600e3).getUTCFullYear()), PY = String(+Y - 1);
function row(d, cust, s, b) { return [d, cust, '가상상차', '가상하차', '5', s, b, '00가0000', '가짜기사', '', '']; }
var UP = [
  [PY + '-12', [row(PY + '-12-05', '가짜화주C', 900000, 800000)]],
  [Y + '-03', [row(Y + '-03-02', '가짜화주A', 500000, 400000), row(Y + '-03-03', '가짜화주B', 300000, 330000)]],
  [Y + '-05', [row(Y + '-05-07', '가짜화주A', 200000, 150000), row(Y + '-05-08', '가짜화주C', 100000, 90000)]]
];
T.run(async function () {
  var o = await T.open({ login: false }), p = o.page;
  await p.waitForFunction(function () { return window.JoilDemo && window.CompressionStream; }, null, { timeout: 10000 });
  for (var u of UP) {
    var b64 = await p.evaluate(function (rows) {
      var st = new Blob([JSON.stringify(rows)]).stream().pipeThrough(new CompressionStream('gzip'));
      return new Response(st).arrayBuffer().then(function (b) { var a = new Uint8Array(b), s = ''; for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); });
    }, u[1]);
    var r = await p.evaluate(function (a) { return window.JoilDemo.call({ action: 'login', id: 'admin', password: 'demo1234' }).then(function (l) { return window.JoilDemo.call(Object.assign({ action: 'analysis.upload', token: l.token }, a)); }); }, { biz: '조일물류', month: u[0], data: b64, count: u[1].length });
    ok('가짜 분석 자료 올리기 ' + u[0], r && r.ok !== false && !r.error, r);
  }
  await T.login(p, 'admin', 'demo1234');
  await p.evaluate(function () { location.hash = '#/analysis'; });
  await p.waitForSelector('#anCustChips [data-ck]', { timeout: 15000 });
  ok('처음 기간 = 올해 자료 있는 달(1월~12월 중)', (await p.$eval('#anFrom', function (e) { return e.value; })) === Y + '-03' && (await p.$eval('#anTo', function (e) { return e.value; })) === Y + '-05');
  var heads = await p.$$eval('#anCustTbl thead th', function (l) { return l.map(function (x) { return x.textContent; }).join('|'); });
  ok('매출처별 표: 매출 비중 칸 없음 · PDF 버튼', !/비중/.test(heads) && (await p.$$('#anCustTbl tfoot td')).length === 7 && (await p.$$('#anCustTbl tbody tr.ct-row:first-child td')).length === 7 && !!(await p.$('#ctPdf')), heads);
  var picked = function () { return p.$$eval('#anCustChips [data-ck].on', function (l) { return l.map(function (x) { return x.dataset.ck; }).sort().join(','); }); };
  await p.click('#anCustChips [data-ck="가짜화주A"]'); await p.waitForTimeout(300);
  await p.click('#anCustChips [data-ck="가짜화주B"]'); await p.waitForTimeout(300);
  ok('빠른 선택: 누르면 그 업체 하나만', (await picked()) === '가짜화주B', await picked());
  var dims = function () { return p.$$eval('#anDims button', function (l) { return l.map(function (x) { return x.textContent.trim(); }).join(','); }); };
  ok('업체 하나: 매출처 순위 대신 경로 조합 · 매출처 탭 없음', !/매출처/.test(await dims()) && /경로 조합별 수익/.test(await T.text(p, '#anGroup')), await dims());
  ok('업체 하나: 매출처별 표 월별 자동 펼침', (await p.$$('#anCustTbl tr.ct-sub')).length === 3 && !!(await p.$('#anCustTbl tr.ct-row.open')));
  await p.click('#anCustTbl tr.ct-row'); await p.waitForTimeout(200);
  ok('업체 하나: 접으면 접힌 채로', (await p.$$('#anCustTbl tr.ct-sub')).length === 0);
  await p.click('#anCustChips [data-ck="가짜화주A"]', { modifiers: ['Control'] }); await p.waitForTimeout(300);
  ok('업체 여러 개: 매출처 탭 다시 · 자동 펼침 없음', /매출처/.test(await dims()) && (await p.$$('#anCustTbl tr.ct-sub')).length === 0, await dims());
  ok('빠른 선택: Ctrl 누르고 누르면 여러 개', (await picked()) === '가짜화주A,가짜화주B', await picked());
  await p.click('#anCustChips [data-ck="가짜화주B"]', { modifiers: ['Control'] }); await p.waitForTimeout(300);
  ok('빠른 선택: Ctrl 누르고 다시 누르면 빠짐', (await picked()) === '가짜화주A', await picked());
  await p.click('#anCustChips [data-ck="가짜화주A"]'); await p.waitForTimeout(300);
  ok('빠른 선택: 하나만 고른 걸 다시 누르면 전체', (await picked()) === '' && !!(await p.$('#anCustChips [data-all].on')));
  await p.click('#ctPdf'); await p.waitForSelector('#report .cp-table');
  var t = await T.text(p, '#report');
  var rows = await p.$$eval('#report .cp-table tbody tr', function (l) { return l.map(function (x) { return x.innerText.replace(/\s+/g, ' ').trim(); }); });
  ok('PDF 미리보기: 기간 제목 · 매출 많은 순 · 매출·매입·이익·이익률 · 합계', new RegExp(Y + '-03 ~ ' + Y + '-05 매출처별').test(t) && rows.length === 3 && /가짜화주A 700,000 550,000 150,000/.test(rows[0]) && /가짜화주B 300,000 330,000 -30,000/.test(rows[1]) && /합계 1,100,000 970,000 130,000/.test(await T.text(p, '#report .cp-table tfoot')), rows);
  await p.click('#cpClose');
  ok('닫으면 분석 화면으로', !(await p.$('#report')) && !(await p.evaluate(function () { return document.body.classList.contains('report-open'); })));
  await T.done(o);
});
