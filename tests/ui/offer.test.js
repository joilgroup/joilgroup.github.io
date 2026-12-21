// 오더 보내기 (026 · 데모): 배차검색 기사 체크 → 오더 입력 → 기사별 링크(문자 앱·KT용 엑셀) → 기사 화면 ofr.html 수락(한 명만) · 다른 기사는 '이미 배차' → 알림 → 보낸 오더 목록 · 운행·인수증·사업자 정보 (가짜 데이터)
var T = require('../lib/browser.js'), ok = T.ok;
function row(d, car, drv, ph) { return [d, '가짜화주', '가상상차', '가상하차', '5', 300000, 250000, car, drv, ph, '']; }
var ROWS = [row('2026-11-02', '00가1111', '가짜기사갑', '010-0000-1111'), row('2026-11-09', '00가1111', '가짜기사갑', '010-0000-1111'), row('2026-11-03', '00나2222', '가짜기사을', '010-0000-2222'), row('2026-11-04', '00다3333', '가짜기사병', '')];
var PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
T.run(async function () {
  var o = await T.open({ login: false }), p = o.page;
  await p.waitForFunction(function () { return window.JoilDemo && window.CompressionStream; }, null, { timeout: 10000 });
  var b64 = await p.evaluate(function (rows) {
    var st = new Blob([JSON.stringify(rows)]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Response(st).arrayBuffer().then(function (b) { var u = new Uint8Array(b), s = ''; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); });
  }, ROWS);
  await p.evaluate(function (a) { return window.JoilDemo.call({ action: 'login', id: 'admin', password: 'demo1234' }).then(function (l) { return window.JoilDemo.call(Object.assign({ action: 'analysis.upload', token: l.token }, a)); }); }, { biz: '조일물류', month: '2026-11', data: b64, count: ROWS.length });
  await T.login(p, 'admin', 'demo1234');
  await p.evaluate(function () { location.hash = '#/search'; }); await p.waitForSelector('#srForm');
  await p.fill('#srForm [data-k=from]', '가상상차'); await p.fill('#srForm [data-k=weight]', '5'); await p.press('#srForm [data-k=from]', 'Enter');
  await p.waitForSelector('#srDrv tr[data-dk]', { timeout: 10000 });
  ok('기사 표에 체크 칸 · 휴대폰 없는 기사는 체크 못 함', (await p.$$('#srDrv [data-ck]')).length === 2 && /가짜기사병/.test(await p.$$eval('#srDrv tbody tr', function (t) { return t.filter(function (r) { return !r.querySelector('[data-ck]') && /–/.test(r.querySelector('td.sr-ck').textContent); }).map(function (r) { return r.innerText; }).join(''); })));
  await p.click('#srCkAll');
  ok('모두 체크 → 버튼에 2명', /오더 보내기 \(2명\)/.test(await T.text(p, '#srOfr')), await T.text(p, '#srOfr'));
  await p.click('#srOfr'); await p.waitForSelector('.ofr-modal [data-of=price]'); await p.waitForTimeout(200); // 창이 열리고 첫 칸에 커서가 가는 것(60ms)과 겹치지 않게
  ok('검색한 상차지·하차지 칸·톤수 미리 채움', (await p.inputValue('[data-of=from]')) === '가상상차' && (await p.inputValue('[data-of=ton]')) === '5톤');
  await p.fill('[data-of=to]', '가상하차'); await p.fill('[data-of=price]', '250000'); await p.fill('[data-of=item]', '가짜제품');
  var tmr = await p.evaluate(function () { var d = new Date(Date.now() + 86400000), z = function (n) { return ('0' + n).slice(-2); }; return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + 'T09:00'; });
  await p.fill('[data-of=loadAt]', tmr); await p.fill('[data-of=memo]', '가짜 메모');
  await p.fill('#ofAddP', '010-0000-9999'); await p.fill('#ofAddN', '가짜기사추가'); await p.click('#ofAdd');
  var prev = await T.text(p, '#ofPrev');
  ok('받는 기사 3명 · 문자 미리보기 (어디서 어디로 · 톤 · 금액 · 제품)', (await p.$$('.ofr-chip')).length === 3 && /가상상차 → 가상하차/.test(prev) && /5톤 · 25만원\(부가세 별도\) · 가짜제품/.test(prev) && /상차/.test(prev), prev);
  await p.click('#ofGo'); await p.waitForSelector('#osX');
  var hrefs = await p.$$eval('.ofr-modal a[href^="sms:"]', function (a) { return a.map(function (x) { return decodeURIComponent(x.getAttribute('href')); }); });
  var links = await p.$$eval('.ofr-modal a[target=_blank]', function (a) { return a.map(function (x) { return x.getAttribute('href'); }); });
  ok('기사별 문자 앱 링크 3개 · 링크가 서로 다름 · ofr.html', hrefs.length === 3 && links.length === 3 && links[0] !== links[1] && links.every(function (h) { return /ofr\.html#[0-9a-f]{30}$/.test(h); }) && /sms:01000001111/.test(hrefs.join(' ')), [hrefs, links]);
  ok('문자 내용에 그 기사 링크', hrefs.every(function (h, i) { return h.indexOf(links[i].split('#')[1]) !== -1; }));
  await p.click('.ofr-modal [data-close], .backdrop .foot .btn-primary').catch(function () {});
  await p.keyboard.press('Escape');

  // 사업자 정보 (관리자)
  await p.click('#srOfrList'); await p.waitForSelector('#olBiz');
  await p.click('#olBiz'); await p.waitForSelector('[data-ob=name]');
  await p.fill('[data-ob=name]', '가짜상호'); await p.fill('[data-ob=no]', '000-00-00000'); await p.fill('[data-ob=email]', 'fake@example.com');
  await p.click('#obGo'); await p.waitForFunction(function () { return !document.querySelector('[data-ob=name]'); });
  await p.keyboard.press('Escape');

  // 기사 화면
  var ctx = o.ctx, d1 = await ctx.newPage(), d2 = await ctx.newPage(); d1.errs = []; d1.on('pageerror', function (e) { d1.errs.push(e.message); }); d1.on('dialog', function (d) { d.accept(); });
  d2.on('dialog', function (d) { d.accept(); });
  for (var dp of [d1, d2]) { await dp.route('**/config.js', function (r) { r.fulfill({ contentType: 'application/javascript', body: "window.JOIL_CONFIG={API_URL:''};" }); }); await dp.route(/^https?:\/\/(?!localhost)/, function (r) { r.abort(); }); } // 데모 서버로 (T.open 과 같게)
  var url = function (h) { return T.url + 'ofr.html#' + h.split('#')[1]; };
  await d1.goto(url(links[0])); await d1.waitForSelector('[data-acc]');
  var t1 = await d1.evaluate(function () { return document.body.innerText; });
  ok('기사 화면: 어디서 어디로·톤·제품·금액·합계·상차 일시 · 회사명 없음', /가상상차 → 가상하차/.test(t1) && /5톤/.test(t1) && /가짜제품/.test(t1) && /250,000원/.test(t1) && /합계 275,000원/.test(t1) && /09:00/.test(t1) && !/조일|JOIL/i.test(t1), t1);
  await d1.click('[data-more]'); ok('자세히 보기 → 메모', /가짜 메모/.test(await d1.evaluate(function () { return document.body.innerText; })));
  await d2.goto(url(links[1])); await d2.waitForSelector('[data-acc]');
  await d1.click('[data-acc]'); await d1.waitForSelector('[data-tab]');
  ok('수락 → 배차되었어요 · 운행·사업자 정보 탭', /배차되었어요/.test(await d1.evaluate(function () { return document.body.innerText; })));
  await d2.click('[data-acc]'); await d2.waitForFunction(function () { return /이미 다른 기사님이 배차/.test(document.body.innerText); });
  var t2 = await d2.evaluate(function () { return document.body.innerText; });
  ok('늦게 누른 기사: 이미 다른 기사님이 배차 · 금액 안 보임', /이미 다른 기사님이 배차되었습니다/.test(t2) && !/250,000/.test(t2), t2);
  await d1.click('[data-step=dep]'); await d1.waitForFunction(function () { return /출발 \d\d:\d\d/.test(document.body.innerText); });
  await d1.setInputFiles('[data-up]', { name: 'r.png', mimeType: 'image/png', buffer: PNG }); await d1.waitForFunction(function () { return /인수증 1장 올림/.test(document.body.innerText); });
  await d1.click('[data-step=done]'); await d1.waitForFunction(function () { return /운행 완료 \d\d:\d\d/.test(document.body.innerText); });
  ok('출발·인수증·운행 완료 기록', true);
  await d1.click('[data-tab=biz]'); await d1.waitForSelector('[data-cp=no]');
  var tb = await d1.evaluate(function () { return document.body.innerText; });
  ok('사업자 정보 탭: 상호·번호·메일 + 공급가액·세액·합계 · 홈택스 바로가기', /가짜상호/.test(tb) && /000-00-00000/.test(tb) && /fake@example.com/.test(tb) && /공급가액\s*250,000/.test(tb) && /세액\s*25,000/.test(tb) && /합계\s*275,000/.test(tb) && !!(await d1.$('a[href="https://www.hometax.go.kr"]')), tb);
  await d1.click('[data-step=tax]'); await d1.waitForFunction(function () { return /계산서 발행했어요 \d\d:\d\d/.test(document.body.innerText); });
  ok('기사 화면 오류 없음', !d1.errs.length, d1.errs);

  // 직원: 알림 · 보낸 오더 목록
  await p.evaluate(function () { document.querySelectorAll('.backdrop').forEach(function (b) { b.remove(); }); });
  await p.reload(); await p.waitForSelector('#alrBell');
  await p.waitForFunction(function () { var n = document.querySelector('#alrBell .alr-n'); return n && !n.hidden; }, null, { timeout: 10000 });
  await p.click('#alrBell'); await p.waitForSelector('.alr-pop [data-ai]');
  var at = await T.text(p, '.alr-pop');
  ok('알림: 오더 · 기사 이름 · 금액 없음', /오더/.test(at) && /가짜기사갑/.test(at) && /계산서 발행했어요/.test(at) && !/250/.test(at), at);
  await p.click('.alr-pop [data-ai]:has(.k-ofr)'); await p.waitForSelector('.ofr-card.hit');
  var card = await T.text(p, '.ofr-card');
  ok('알림 누르면 보낸 오더 목록 · 수락 기사·단계·인수증', /수락됨/.test(card) && /가짜기사갑/.test(card) && /출발 \d\d:\d\d/.test(card) && /완료 \d\d:\d\d/.test(card) && /계산서 \d\d:\d\d/.test(card) && /인수증 1장/.test(card) && /보냄 3/.test(card), card);
  ok('알림 확인하면 내려감', await p.evaluate(function () { var n = document.querySelector('#alrBell .alr-n'); return !n || n.hidden; }));
  await p.waitForSelector('.ofr-card table'); // 알림으로 열면 그 오더는 기사별 표가 펼쳐져 있어요
  ok('기사별 보기: 수락·봄·안 봄', /수락/.test(await T.text(p, '.ofr-card table')) && /봄/.test(await T.text(p, '.ofr-card table')) && /안 봄/.test(await T.text(p, '.ofr-card table')));
  await p.click('.ofr-card [data-oa=revert]'); await p.waitForFunction(function () { return /받는 중/.test(document.querySelector('.ofr-card').innerText); });
  await d1.reload(); await d1.waitForFunction(function () { return /담당자가 이 배차를 취소/.test(document.body.innerText); });
  await d2.reload(); await d2.waitForSelector('[data-acc]');
  ok('수락 되돌리기 → 그 기사는 취소됨 · 다른 기사는 다시 수락 가능', true);
  await p.click('.ofr-card [data-oa=cancel]'); await p.waitForFunction(function () { return /취소/.test(document.querySelector('.ofr-st').innerText); });
  await d2.reload(); await d2.waitForFunction(function () { return /취소된 오더/.test(document.body.innerText); });
  ok('오더 취소 → 기사 화면 취소된 오더', true);

  // 권한: 배차검색 권한 없는 직원은 못 씀
  var r = await p.evaluate(function () { var D = window.JoilDemo, tk, pw; return D.call({ action: 'login', id: 'admin', password: 'demo1234' }).then(function (l) { return D.call({ action: 'admin.createUser', token: l.token, id: 'qq1', name: '견적만', role: 'user', perms: ['quote'] }); }).then(function (m) { pw = m.tempPassword; return D.call({ action: 'login', id: 'qq1', password: pw }); }).then(function (l) { tk = l.token; return D.call({ action: 'changePassword', token: tk, current: pw, next: 'pw12345678' }); }).then(function () { return D.call({ action: 'offer.list', token: tk }); }).then(function (x) { return x; }, function (e) { return { error: e.message }; }); });
  ok('배차검색 권한 없으면 오더 보내기 막힘', r && r.error && /배차검색 권한/.test(r.error), r);
  await T.done(o);
});
