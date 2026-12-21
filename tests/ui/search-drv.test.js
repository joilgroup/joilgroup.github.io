// 배차검색 '이 구간을 간 기사 · 요일별'(024 · 데모): 기사별 묶음·요일 칸·특징 · 줄 누르면 아래 결과 색칠 · 오늘 전화완료(그날만 · 취소) · 기사 비고(계속 남음) · 서버가 예전이면 전화·비고 칸만 숨김 · 권한 (가짜 데이터)
var T = require('../lib/browser.js'), ok = T.ok, api = T.api;
// 가짜 분석 자료: [날짜, 업체, 상차지, 하차지, 중량, 청구, 매입, 차량, 기사, 전화, 기타1]
function row(d, car, drv, ph) { return [d, '가짜화주', '가상상차', '가상하차', '5', 300000, 250000, car, drv, ph, '']; }
var ROWS = [
  row('2026-11-02', '00가1111', '가짜기사갑', '010-0000-1111'), row('2026-11-09', '00가1111', '가짜기사갑', '010-0000-1111'), row('2026-11-16', '00가1111', '가짜기사갑', '010-0000-1111'), // 월 3번
  row('2026-11-03', '00가1111', '가짜기사갑', '010-0000-1111'), row('2026-11-04', '00가1111', '가짜기사갑', '010 0000 1111'), row('2026-11-05', '00 가 1111', '가짜기사갑', '010-0000-1111'), // 화·수·목 (금 안 감)
  row('2026-11-06', '00나2222', '가짜기사을', ''), row('2026-11-13', '00나 2222', '가짜기사을', ''), // 전화 없음 → 차량번호로 묶음
  row('2026-11-07', '', '가짜기사병', ''),
  ['2026-11-10', '가짜화주', '다른상차', '다른하차', '1', 1, 1, '00다3333', '가짜기사정', '010-0000-4444', '']
];
T.run(async function () {
  var o = await T.open({ login: false }), p = o.page; // 분석 자료는 화면 로그인 전에 올려요(로그인하면 바로 불러 둬서)
  await p.waitForFunction(function () { return window.JoilDemo && window.CompressionStream; }, null, { timeout: 10000 });
  var b64 = await p.evaluate(function (rows) {
    var st = new Blob([JSON.stringify(rows)]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Response(st).arrayBuffer().then(function (b) { var u = new Uint8Array(b), s = ''; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); });
  }, ROWS);
  var up = await p.evaluate(function (a) { return window.JoilDemo.call({ action: 'login', id: 'admin', password: 'demo1234' }).then(function (l) { return window.JoilDemo.call(Object.assign({ action: 'analysis.upload', token: l.token }, a)); }); }, { biz: '조일물류', month: '2026-11', data: b64, count: ROWS.length });
  await T.login(p, 'admin', 'demo1234');
  ok('가짜 분석 자료 올리기', up && up.ok !== false && !up.error, up);
  await p.evaluate(function () { location.hash = '#/search'; }); await p.waitForSelector('#srForm');
  await p.fill('#srForm [data-k=from]', '가상상차'); await p.press('#srForm [data-k=from]', 'Enter');
  await p.waitForSelector('#srDrv tr[data-dk]', { timeout: 10000 });
  await p.waitForSelector('#srDrv [data-call]', { timeout: 5000 });
  var rows = await p.$$eval('#srDrv tbody tr', function (t) { return t.map(function (r) { return r.innerText.replace(/\s+/g, ' '); }); });
  ok('기사 3명 · 많이 간 순 · 다른 구간 기사 없음', rows.length === 3 && /가짜기사갑/.test(rows[0]) && /가짜기사을/.test(rows[1]) && /가짜기사병/.test(rows[2]) && !/가짜기사정/.test(rows.join('')), rows);
  var cells = await p.$$eval('#srDrv tbody tr:first-child td.sr-wd', function (t) { return t.map(function (c) { return c.textContent; }); });
  ok('요일 칸: 월3 화1 수1 목1 금· 토· 일·', cells.join(',') === '3,1,1,1,·,·,·', cells);
  ok('요일 특징: 월요일 많음 · 금 안 감', /월요일 많음/.test(rows[0]) && /금 안 감/.test(rows[0]), rows[0]);
  ok('횟수 6 (전화 띄어쓰기·차량 띄어쓰기 달라도 한 기사)', /가짜기사갑 00가1111 6/.test(rows[0]), rows[0]);
  ok('을: 차량번호로 묶여 2번', /가짜기사을 00나 ?2222 2/.test(rows[1]), rows[1]);
  var shade = await p.$$eval('#srDrv tbody tr:first-child td.sr-wd', function (t) { return t.map(function (c) { return !!c.getAttribute('style'); }); });
  ok('횟수 있는 칸만 음영', shade.join(',') === 'true,true,true,true,false,false,false', shade);
  ok('토·일 머리 빨간색 · 범례', (await p.$$('#srDrv th.sr-we')).length === 2 && /가장 많이/.test(await T.text(p, '.sr-legend')));

  // 줄 누르면 색칠
  await p.click('#srDrv tbody tr:first-child td:nth-child(2)');
  ok('기사 줄 누르면 아래 결과 6줄 색칠 · 제목 표시', (await p.$$('.sr-tbl tr.sr-hit')).length === 6 && (await p.$$('#srDrv tr.sr-hit')).length === 1 && /가짜기사갑 내역 색칠 중/.test(await T.text(p, '#srOut')));
  await p.click('#srDrv tbody tr:first-child td:nth-child(2)');
  ok('다시 누르면 해제', (await p.$$('.sr-tbl tr.sr-hit')).length === 0 && !/색칠 중/.test(await T.text(p, '#srOut')));

  // 전화완료
  await p.click('#srDrv tbody tr:first-child [data-call]');
  await p.waitForSelector('#srDrv tbody tr:first-child .sr-call.done');
  var c1 = await T.text(p, '#srDrv tbody tr:first-child .sr-call');
  ok('전화완료 → 초록 "전화완료 시각 · 이름"', /📞 전화완료 \d\d:\d\d · /.test(c1), c1);
  ok('아래 결과 기사명 옆 전화완료 표시 6줄', (await p.$$('.sr-tbl .sr-b.ok')).length === 6);
  ok('줄은 색칠 안 됨(버튼 누름)', (await p.$$('#srDrv tr.sr-hit')).length === 0);
  var m = await api(p, 'search.drvMemo', { keys: ['01000001111', '00나2222'] });
  ok('서버: 오늘 전화 기록', m.calls && m.calls['01000001111'] && !m.calls['00나2222'] && /^\d{4}-\d\d-\d\d$/.test(m.today), m);
  await p.click('#srDrv tbody tr:first-child [data-call]');
  await p.waitForSelector('#srDrv tbody tr:first-child .btn.sr-call');
  ok('다시 누르면 취소(확인 창)', (await p.$$('.sr-tbl .sr-b.ok')).length === 0);
  await p.click('#srDrv tbody tr:first-child [data-call]'); await p.waitForSelector('#srDrv tbody tr:first-child .sr-call.done');
  ok('두 번 눌러도 기록 한 줄', (await api(p, 'search.drvCall', { key: '01000001111' })).call && (await p.evaluate(function () { return JSON.parse(localStorage.getItem('joil-demo')).drvCalls.filter(function (x) { return !x.undoneAt; }).length; })) === 1);

  // 비고
  await p.click('#srDrv tbody tr:nth-child(2) td.sr-note');
  await p.fill('#srDrv .sr-note-in', '금요일 안 감'); await p.press('#srDrv .sr-note-in', 'Enter');
  await p.waitForFunction(function () { var t = document.querySelector('#srDrv tbody tr:nth-child(2) td.sr-note'); return t && !t.querySelector('input') && /금요일 안 감/.test(t.textContent); }, null, { timeout: 5000 });
  var tdn = await p.$eval('#srDrv tbody tr:nth-child(2) td.sr-note', function (t) { return { cls: t.className, title: t.title }; });
  ok('비고 저장 · 안 감은 빨간 강조 · 적은 사람·날짜 툴팁', /neg/.test(tdn.cls) && /\d{4}-\d\d-\d\d \d\d:\d\d/.test(tdn.title), tdn);
  ok('아래 결과 기사명 옆 빨간 비고 표시(내용 툴팁) 2줄', (await p.$$eval('.sr-tbl .sr-b.red', function (b) { return b.filter(function (x) { return x.title === '금요일 안 감'; }).length; })) === 2);
  // 다른 구간을 검색해도 그 기사에게 보임 (기사명으로 검색)
  await p.evaluate(function () { location.hash = '#/home'; }); await p.waitForTimeout(200);
  await p.evaluate(function () { location.hash = '#/search'; }); await p.waitForSelector('#srForm');
  await p.click('#srReset'); await p.fill('#srForm [data-k=driver]', '가짜기사을'); await p.press('#srForm [data-k=driver]', 'Enter');
  await p.waitForFunction(function () { return /금요일 안 감/.test((document.querySelector('#srDrv') || {}).innerText || ''); }, null, { timeout: 5000 });
  ok('다시 들어와도 비고 남음', true);
  await p.click('#srDrv tbody tr:first-child td.sr-note'); await p.fill('#srDrv .sr-note-in', ''); await p.press('#srDrv .sr-note-in', 'Enter');
  await p.waitForFunction(function () { return /\+ 비고/.test((document.querySelector('#srDrv td.sr-note') || {}).innerText || ''); }, null, { timeout: 5000 });
  ok('빈 값 = 지우기', (await p.$$('.sr-tbl .sr-b.red')).length === 0);

  // 전화완료는 그날만: 어제 기록으로 바꾸면 다시 버튼
  await p.evaluate(function () { var s = JSON.parse(localStorage.getItem('joil-demo')); s.drvCalls.forEach(function (x) { x.date = '2000-01-01'; }); localStorage.setItem('joil-demo', JSON.stringify(s)); });
  await p.evaluate(function () { location.hash = '#/home'; }); await p.waitForTimeout(200);
  await p.evaluate(function () { location.hash = '#/search'; }); await p.waitForSelector('#srForm');
  await p.click('#srReset'); await p.fill('#srForm [data-k=from]', '가상상차'); await p.press('#srForm [data-k=from]', 'Enter');
  await p.waitForSelector('#srDrv [data-call]', { timeout: 10000 });
  ok('어제 전화완료는 안 보임', (await p.$$('#srDrv .sr-call.done')).length === 0 && (await p.$$('.sr-tbl .sr-b.ok')).length === 0);
  await p.screenshot({ path: process.env.SHOT || '/dev/null', fullPage: false }).catch(function () {});

  // 서버가 예전(새 액션 실패) → 요일 카드는 그대로, 전화·비고 칸만 숨김
  await p.evaluate(function () { var c = window.JoilDemo.call; window.JoilDemo.call = function (req) { if (/^search\.drv/.test(req.action)) return Promise.reject(new Error('알 수 없는 요청입니다: ' + req.action)); return c(req); }; });
  await p.evaluate(function () { location.hash = '#/home'; }); await p.waitForTimeout(200);
  await p.evaluate(function () { location.hash = '#/search'; }); await p.waitForSelector('#srForm');
  await p.fill('#srForm [data-k=from]', '가상상차'); await p.press('#srForm [data-k=from]', 'Enter');
  await p.waitForSelector('#srDrv tr[data-dk]', { timeout: 10000 }); await p.waitForTimeout(800);
  ok('예전 서버: 카드는 보이고 전화·비고 칸 없음', !/오늘 전화/.test(await T.text(p, '#srDrv thead')) && (await p.$$('#srDrv [data-call]')).length === 0 && /가짜기사갑/.test(await T.text(p, '#srDrv')), await T.text(p, '#srDrv thead'));
  await p.reload(); await p.waitForTimeout(300);

  // 권한: 배차검색 권한 없는 직원 · 협력사는 막힘
  await api(p, 'admin.createUser', { id: 'sdq01', name: '견적직원', role: 'user', perms: ['quote'] });
  await api(p, 'admin.createUser', { id: 'sds01', name: '검색직원', role: 'user', perms: ['search'] });
  await api(p, 'admin.createUser', { id: 'sdp01', name: '가짜협력', role: 'partner', dispTabs: ['쿠팡부자재'] });
  await p.evaluate(function () { var s = JSON.parse(localStorage.getItem('joil-demo')); s.users.forEach(function (u) { if (/^sd/.test(u.id)) { u.pw = 'pw1234'; u.mustChange = false; } }); localStorage.setItem('joil-demo', JSON.stringify(s)); });
  await T.relog(p, 'sds01', 'pw1234'); await p.waitForTimeout(300);
  var r1 = await api(p, 'search.drvCall', { key: '01000009999', name: '가짜' });
  ok('배차검색 직원: 전화완료 가능 · 이름', r1.call && r1.call.by === '검색직원', r1);
  await T.relog(p, 'sdq01', 'pw1234'); await p.waitForTimeout(300);
  ok('배차검색 권한 없는 직원: 막힘', /배차검색 권한/.test((await api(p, 'search.drvMemo', { keys: ['01000009999'] })).error || ''));
  await T.relog(p, 'sdp01', 'pw1234'); await p.waitForTimeout(300);
  ok('협력사: 막힘', !!(await api(p, 'search.drvNote', { key: '01000009999', note: 'x' })).error);
  await T.done(o);
});
