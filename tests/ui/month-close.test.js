// 월별 기록 → 동방 마감·다온 마감 엑셀 (쿠팡부자재 · 분석 권한): 오더별 번들×단가 수식 · 소수점 올림 · 회차 0번들 · 직접 고친 매출 · 다온은 평택·인천 호차만(부산·조일배차 빼고) · 단가표 탭(매입 단가 인상률 반영) · 실제 매입 (가짜 데이터)
var T = require('../lib/browser.js'), ok = T.ok, api = T.api, path = require('path'), fs = require('fs');
var XLSXF = path.join(__dirname, '..', 'sb', 'node_modules', 'xlsx', 'dist', 'xlsx.full.min.js'), STYF = path.join(__dirname, '..', 'sb', 'node_modules', 'xlsx-js-style', 'dist', 'xlsx.bundle.js');
var DATE = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), YM = DATE.slice(0, 7);
T.run(async function () {
  if (!fs.existsSync(XLSXF) || !fs.existsSync(STYF)) { console.log('PASS (건너뜀) 엑셀 라이브러리가 없어요 — tests/sb 에서 npm install'); return; }
  var X = require(path.join(__dirname, '..', 'sb', 'node_modules', 'xlsx'));
  var o = await T.open(), p = o.page;
  await p.route(/xlsx\.full\.min\.js/, function (r) { r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(XLSXF, 'utf8') }); });
  await p.route(/xlsx-js-style.*xlsx\.bundle\.js/, function (r) { r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(STYF, 'utf8') }); });
  await api(p, 'dispatch.ratesSave', { cust: '쿠팡부자재', mode: 'add', rows: ['1톤', '2.5톤', '3.5톤', '5톤', '8톤', '11톤'].map(function (t, i) { return { from: '테스트출발', to: '가상시', ton: t, price: 100000 + i * 10000 }; }) });
  for (var f of ['센터1', '센터2', '센터3', '센터4']) await api(p, 'dispatch.mapSave', { fc: f, dest: '가상시' });
  await api(p, 'loading.save', { cust: '쿠팡부자재', place: { name: '테스트출발', addr: '가상도 가상시 출발로 1' } });
  var od = function (k, fc, b, kg, addr) { return { date: DATE, key: k, d: { fc: fc, bundle: b, kg: kg, date: DATE, from: '테스트출발', addr: addr || '가상도 가상시 ' + fc } }; };
  var put = async function (K, rows, trucks, map) {
    await api(p, 'dispatch.import', { cust: K, rows: rows });
    var d = await api(p, 'dispatch.day', { cust: K, date: DATE });
    await api(p, 'dispatch.save', { cust: K, date: DATE, orders: d.orders.map(function (x) { return { id: x.id, truck: typeof map === 'function' ? map(x) : map[x.d.fc], seq: 1 }; }), trucks: trucks });
    return (await api(p, 'dispatch.day', { cust: K, date: DATE })).trucks;
  };
  // 평택: 1호차 2착지(경유 1) · 2호차 소수점 0.5+0.5 같은 착지 · 3호차 조일배차 · 4호차 회차
  var tp = await put('쿠팡부자재/평택', [od('a1', '센터1', '6', '3000'), od('a2', '센터2', '4', '1000'), od('a3', '센터3', '0.5', '100'), od('a4', '센터3', '0.5', '100'), od('a5', '센터4', '5', '900'), od('a6', '센터1', '3', '500'), od('a7', '센터3', '2', '700'), od('a8', '센터4', '9패키지', '50')],
    [{ no: 1, car: '00가0001', driver: '가짜1', status: '배차완료', wait: 20000 }, { no: 2, car: '00가0002', driver: '가짜2', status: '배차완료' }, { no: 3, car: '00가0003', driver: '가짜3', status: '조일배차' }, { no: 4, car: '00가0004', driver: '가짜4', status: '회차', retCost: 50000 }], function (x) { return x.d.fc === '센터1' && x.d.bundle === '3' ? 4 : { '센터1': 1, '센터2': 1, '센터3': 2, '센터4': 3 }[x.d.fc]; });
  // 부산: 1호차 (다온 아님) · 매출 직접 고침
  await put('쿠팡부자재/부산', [od('b1', '센터1', '10', '2000')], [{ no: 1, car: '00가0009', driver: '가짜9', status: '배차완료', rev: 99000 }], { '센터1': 1 });
  await api(p, 'dispatch.priceSave', { cust: '쿠팡부자재', ym: YM, price: 17000 }).catch(function () {});
  await p.reload(); await p.waitForTimeout(800); await T.dispatch(p, DATE, '쿠팡부자재');
  await p.click('#dpView [data-v="month"]'); await p.waitForSelector('.dp-dash', { timeout: 10000 });
  if (!/17,000/.test(await T.text(p, '.dp-dash'))) { await p.fill('#dpPrice', '17,000'); await p.click('#dpPriceSave'); await p.waitForTimeout(1500); }
  ok('월별 기록: 동방 마감·다온 마감 버튼', !!(await p.$('#dpCloseDb')) && !!(await p.$('#dpCloseDa')));
  var grab = async function (id) { var w = p.waitForEvent('download', { timeout: 15000 }); await p.click('#' + id); var dl = await w; var f = await dl.path(), buf = fs.readFileSync(f), zip = require(path.join(__dirname, '..', 'sb', 'node_modules', 'fflate')).unzipSync(new Uint8Array(buf)); return { name: dl.suggestedFilename(), styles: Buffer.from(zip['xl/styles.xml']).toString(), wb: X.read(buf, { type: 'buffer', cellFormula: true, cellDates: true }) }; };
  var db = await grab('dpCloseDb'), mm = Number(YM.slice(5)), ws = db.wb.Sheets[mm + '월'];
  ok('동방: 시트 이름 = 그 달', !!ws, [db.name, db.wb.SheetNames]);
  var rows = X.utils.sheet_to_json(ws, { header: 1, range: 2, defval: null }).filter(function (r) { return r[2]; });
  var by = function (fc) { return rows.filter(function (r) { return r[4] === fc; }); };
  ok('동방: 오더별 줄 (평택 8 + 부산 1)', rows.length === 9, rows.length);
  var c3 = by('센터3').map(function (r) { return r[5]; });
  ok('동방: 같은 착지 0.5+0.5 → 첫 줄 1번들·다음 줄 0 · 같은 착지 일반 2번들은 그대로', c3.slice().sort().join(',') === '0,1,2', c3);
  var c4 = by('센터4').map(function (r) { return r[5]; });
  ok('동방: 일반 5번들 + 9패키지 → 5와 1 (일반 번들을 0으로 몰지 않음)', c4.slice().sort().join(',') === '1,5', c4);
  var txt = Object.keys(ws).map(function (k) { return String(ws[k].v == null ? '' : ws[k].v); }).join('|');
  ok('동방: 오더 하나 24패키지 이하 → 1번들은 메모 안 함 · 소수점 합산은 메모', !/9패키지/.test(txt) && /0\.5 \+ 0\.5 → 1번들/.test(txt), txt.slice(-300));
  ok('동방: 설명 줄·금액 확인 없음', !/금액 확인|0이면 맞음|일반 번들은 오더 그대로|조일 사이트 월별 기록/.test(txt));
  ok('동방: 서식(머리줄 음영·테두리·맑은 고딕)', /F3F3F3/i.test(db.styles) && /DDEBF7/i.test(db.styles) && /맑은 고딕/.test(db.styles) && /thin/.test(db.styles));
  var r1 = by('센터1').filter(function (r) { return r[13] === '회차'; });
  ok('동방: 회차 호차는 0번들·청구 사유 회차', r1.length === 1 && r1[0][5] === 0, r1);
  ok('동방: 금액은 번들×단가 수식', ws['M3'] && /\$O\$4/.test(ws['M3'].f || ''), ws['M3']);
  var rv = rows.filter(function (r) { return r[13] === '매출 직접 고침'; });
  ok('동방: 매출 직접 고친 호차는 그 금액', rv.length === 1 && rv[0][12] === 99000, rv);
  ok('동방: 단가 칸 17,000 · 합계 수식', ws['O4'] && ws['O4'].v === 17000 && Object.keys(ws).some(function (k) { return /^R\d+$/.test(k) && /SUM\(R/.test(ws[k].f || ''); }), ws['O4']);

  var da = await grab('dpCloseDa'), wd = da.wb.Sheets[mm + '월 마감'], rt = da.wb.Sheets['단가표'];
  ok('다온: 시트 2개', !!wd && !!rt, [da.name, da.wb.SheetNames]);
  var dr = X.utils.sheet_to_json(wd, { header: 1, range: 4, defval: null }).filter(function (r) { return typeof r[0] === 'number'; });
  ok('다온: 평택 호차만 (부산·조일배차 빼고) → 1·2·4호차', dr.length === 3 && dr.every(function (r) { return /\[테스트출발\]/.test(r[16]) && !/3호차/.test(r[16]); }), dr.map(function (r) { return r[16]; }));
  var h1 = dr.filter(function (r) { return /1호차$/.test(r[16]); })[0];
  ok('다온: 1호차 경유 1(30,000) · 비고 대기료 20,000 · 지역=출발+도착 · 지급 수식', h1 && h1[14] === 30000 && h1[11] === 20000 && h1[12] === '테스트출발가상시' && /^N\d+\+O\d+\+L\d+$/.test(wd['J5'].f), h1);
  ok('다온: 서식', /DDEBF7/i.test(da.styles) && /thin/.test(da.styles));
  ok('다온: 단가는 단가표 탭 INDEX 수식', /INDEX\(단가표!/.test(wd['N5'].f || ''), wd['N5']);
  var h4 = dr.filter(function (r) { return /4호차$/.test(r[16]); })[0];
  ok('다온: 회차는 비고에 회차비', h4 && h4[7] === '회차' && h4[11] === 50000, h4);
  var tr = X.utils.sheet_to_json(rt, { header: 1, defval: null });
  ok('다온 단가표: 출발·도착·톤수 가로 · 하차지→도착명', tr[0][4] === '1톤' && tr.some(function (r) { return r[0] === '테스트출발' && r[1] === '가상시' && r[4] === 100000; }) && tr.some(function (r) { return r[12] === '센터1' && r[13] === '가상시'; }), tr.slice(0, 3));
  // 매입 단가 인상률 10% → 단가표 탭 단가가 인상 반영값 (지급 합계가 화면과 같게) · 실제 매입은 그대로
  await p.fill('#dpUp', '10'); await p.click('#dpUpSave'); await p.waitForFunction(function () { return /이 달 인상률 10%/.test(document.querySelector('.dp-dash').innerText); }, null, { timeout: 8000 });
  var da2 = await grab('dpCloseDa'), tr2 = X.utils.sheet_to_json(da2.wb.Sheets['단가표'], { header: 1, defval: null }), wd2 = da2.wb.Sheets[mm + '월 마감'];
  ok('다온(인상 10%): 단가표 1톤 110,000 · 2.5톤 121,000 · 설명 줄에 표시', tr2.some(function (r) { return r[0] === '테스트출발' && r[4] === 110000 && r[5] === 121000; }) && /\+10% 반영/.test(String((wd2['A2'] || {}).v)), [tr2[1], wd2['A2']]);
  await T.done(o);
});
