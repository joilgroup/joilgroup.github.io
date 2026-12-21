/**
 * 데모 모드 서버 흉내 — config.js 의 API_URL 이 비어 있을 때만 사용됩니다.
 * 임의 타리프와 주요 도시 좌표로 직선거리 × 1.22 를 경로 거리로 가정합니다.
 * 실제 단가·실제 경로와 무관한 시연용입니다.
 */
(function () {
  var CITIES = [
    ['서울', '서울', 37.5665, 126.978], ['인천', '인천', 37.4563, 126.7052], ['수원', '경기', 37.2636, 127.0286],
    ['평택', '경기', 36.9921, 127.1129], ['이천', '경기', 37.2723, 127.435], ['군포', '경기', 37.3617, 126.9352],
    ['화성', '경기', 37.1995, 126.8312], ['용인', '경기', 37.2411, 127.1776], ['파주', '경기', 37.7599, 126.7802],
    ['춘천', '강원특별자치도', 37.8813, 127.7298], ['원주', '강원특별자치도', 37.3422, 127.9202], ['강릉', '강원특별자치도', 37.7519, 128.8761],
    ['대전', '대전', 36.3504, 127.3845], ['세종', '세종특별자치시', 36.48, 127.289], ['청주', '충북', 36.6424, 127.489],
    ['천안', '충남', 36.8151, 127.1139], ['아산', '충남', 36.7898, 127.0018], ['당진', '충남', 36.8898, 126.6459],
    ['전주', '전북특별자치도', 35.8242, 127.148], ['군산', '전북특별자치도', 35.9676, 126.7366], ['광주', '광주', 35.1595, 126.8526],
    ['목포', '전남', 34.8118, 126.3922], ['여수', '전남', 34.7604, 127.6622], ['순천', '전남', 34.9507, 127.4872],
    ['대구', '대구', 35.8714, 128.6014], ['구미', '경북', 36.1195, 128.3446], ['포항', '경북', 36.019, 129.3435],
    ['부산', '부산', 35.1796, 129.0756], ['울산', '울산', 35.5384, 129.3114], ['창원', '경남', 35.2285, 128.6811],
    ['김해', '경남', 35.2285, 128.8894], ['양산', '경남', 35.335, 129.0373], ['제주', '제주특별자치도', 33.4996, 126.5312]
  ];

  var store = load() || {
    settings: joilDefaultSettings(),
    tariff: joilDummyTariff(),
    keys: { kakao: false, opinet: false },
    users: [{ id: 'admin', name: '관리자(데모)', role: 'admin', active: true, mustChange: false, pw: 'demo1234', createdAt: today(), lastLogin: '' }],
    logs: [],
    snaps: {},
    quotes: []
  };
  store.snaps = store.snaps || {}; store.quotes = store.quotes || []; store.companies = store.companies || {};
  var docs = [], docData = {}; // 서류함: 메모리에만 (새로고침하면 사라짐)
  store.settings = joilMergeSettings(store.settings);
  var sessions = loadSessions();
  var anData = {}, anIndex = [], anMap = [], anLog = [], anRules = [];
  var dieselRows = (function () { // 데모용 가짜 유가 (최근 120일)
    var out = [], p = 1480, d = new Date(); d.setDate(d.getDate() - 120);
    for (var i = 0; i < 120; i++) { d.setDate(d.getDate() + 1); p += Math.sin(i / 9) * 2.2 + (i % 7 === 0 ? -1.5 : 0.6); out.push([d.toISOString().slice(0, 10), Math.round(p * 100) / 100, '데모']); }
    return out;
  })();
  function dieselStatus() { return { count: dieselRows.length, first: dieselRows[0][0], last: dieselRows[dieselRows.length - 1][0], lastPrice: dieselRows[dieselRows.length - 1][1], triggerOn: false, hasKey: !!store.keys.opinet }; } // 분석 데이터는 용량이 커서 메모리에만 (새로고침하면 사라짐)
  function permsOf(u) { return u.role === 'admin' ? ['quote', 'analysis', 'search', 'track', 'admin'] : u.role === 'partner' ? ['dispatch'] : (u.perms || ['quote']); }
  function needPerm(me, p) { if (me.perms.indexOf(p) === -1) fail(p === 'analysis' ? '분석 메뉴 권한이 없습니다. 관리자에게 요청하세요.' : p === 'search' ? '배차검색 권한이 없습니다. 관리자에게 요청하세요.' : p === 'track' ? '차량 위치 권한이 없습니다. 관리자에게 요청하세요.' : '견적 메뉴 권한이 없습니다. 관리자에게 요청하세요.'); }

  function loadSessions() { try { return JSON.parse(sessionStorage.getItem('joil-demo-sessions') || '{}'); } catch (e) { return {}; } }
  function saveSessions() { try { sessionStorage.setItem('joil-demo-sessions', JSON.stringify(sessions)); } catch (e) { /* 무시 */ } }

  function load() { try { return JSON.parse(localStorage.getItem('joil-demo') || 'null'); } catch (e) { return null; } }
  function save() { try { localStorage.setItem('joil-demo', JSON.stringify(store)); } catch (e) { /* 저장 불가 시 메모리만 사용 */ } }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function pad(n) { return ('0' + n).slice(-2); }
  function fail(msg) { throw new Error(msg); }

  /* 일정: 데모용 공휴일 (실제 서버는 구글 캘린더 "대한민국의 휴일"에서 가져옴) */
  function calStore() {
    store.cal = store.cal || {};
    ['events', 'tasks', 'done', 'leaves', 'grants', 'companyHolidays', 'staff', 'dutyRules', 'dutyOvr'].forEach(function (k) { store.cal[k] = store.cal[k] || []; });
    return store.cal;
  }
  function calId(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
  function calFind(k, id) { var f = calStore()[k].filter(function (x) { return x.id === id; })[0]; if (!f) fail('찾을 수 없습니다.'); return f; }
  function calUsers() {
    var lnk = {}; calStore().staff.forEach(function (x) { if (x.active !== false && x.account) lnk[x.account] = x.name; });
    var acc = store.users.filter(function (u) { return u.active; }).map(function (u) { return { id: u.id, name: lnk[u.id] || u.name }; }), nm = {};
    acc.forEach(function (u) { nm[u.name] = 1; });
    return acc.concat(calStore().staff.filter(function (x) { return x.active !== false && !nm[x.name] && !(x.account && acc.some(function (a) { return a.id === x.account; })); }).map(function (x) { return { id: x.id, name: x.name, nameOnly: true }; }));
  }
  function demoLeave(l) {
    var k = { '반차(오전)': '오전 반차', '반차(오후)': '오후 반차' }[l.kind] || l.kind || '연차', w = /근무|당직/.test(k);
    var v = { kind: k, start: l.start, end: /반차/.test(k) ? l.start : (l.end || l.start), memo: l.memo || '', from: w ? l.from || '' : '', to: w ? l.to || '' : '', hours: w ? Number(l.hours) || 0 : 0 };
    if (!/^\d{4}-\d\d-\d\d$/.test(v.start)) fail('날짜를 확인하세요: ' + v.start);
    return v;
  }
  function demoHolidays() {
    var out = [], y0 = new Date().getFullYear();
    [y0 - 1, y0, y0 + 1].forEach(function (y) {
      [['01-01', '신정'], ['03-01', '삼일절'], ['05-05', '어린이날'], ['06-06', '현충일'], ['08-15', '광복절'], ['10-03', '개천절'], ['10-09', '한글날'], ['12-25', '기독탄신일']]
        .forEach(function (h) { out.push({ date: y + '-' + h[0], name: h[1], off: true }); });
      out.push({ date: y + '-05-08', name: '어버이날', off: false });
    });
    [['2026-02-16', '설날 연휴'], ['2026-02-17', '설날'], ['2026-02-18', '설날 연휴'], ['2026-03-02', '대체공휴일(삼일절)'], ['2026-05-24', '부처님오신날'], ['2026-05-25', '대체공휴일(부처님오신날)'],
      ['2026-06-03', '전국동시지방선거'], ['2026-08-17', '대체공휴일(광복절)'], ['2026-09-24', '추석 연휴'], ['2026-09-25', '추석'], ['2026-09-26', '추석 연휴'], ['2026-10-05', '대체공휴일(개천절)'],
      ['2027-02-06', '설날 연휴'], ['2027-02-07', '설날'], ['2027-02-08', '설날 연휴'], ['2027-02-09', '대체공휴일(설날)'], ['2027-05-13', '부처님오신날'], ['2027-09-14', '추석 연휴'], ['2027-09-15', '추석'], ['2027-09-16', '추석 연휴']]
      .forEach(function (h) { out.push({ date: h[0], name: h[1], off: true }); });
    return out.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  }
  function calAll() {
    var c = calStore(), d = new Date();
    return { events: c.events.filter(function (e) { return !e.private || e.ownerId === (curMe || {}).id; }), tasks: c.tasks, done: c.done, leaves: c.leaves,
      grants: c.grants.map(function (g) { var u = calUsers().filter(function (x) { return x.id === g.userId; })[0]; return Object.assign({}, g, { name: u ? u.name : (g.name || g.userId) }); }),
      users: calUsers(), staffInfo: (function () { var o = {}; c.staff.forEach(function (x) { o[x.name] = { biz: x.biz || '', dept: x.dept || '', team: x.team || '' }; }); return o; })(), dutyRules: c.dutyRules, dutyOverrides: c.dutyOvr, holidays: demoHolidays(), companyHolidays: c.companyHolidays, today: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) };
  }
  var curMe = null;

  function demoNotices() { return (store.notices || []).slice().sort(function (a, b) { return (b.pinned - a.pinned) || (a.at < b.at ? 1 : -1); }); }
  function demoCusts() { return (store.custs || []).slice().sort(function (a, b) { return a.name.localeCompare(b.name); }); }
  /** 데모용 간단 주간 요약 (실제 서버는 순번 당직·반복 할 일까지 계산) */
  function demoWeekly(week) {
    var add = function (s, n) { return new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); };
    var cal = calAll(), t = week || cal.today, dw = (new Date(t + 'T00:00:00Z').getUTCDay() + 6) % 7, w = add(t, -dw), we = add(w, 6), lw = add(w, -7), lwe = add(w, -1);
    var by = {};
    cal.leaves.forEach(function (l) { if (['야간근무', '휴일근무', '당직'].indexOf(l.kind) === -1) return; var k = l.kind === '당직' ? l.end : l.start; if (k < lw || k > lwe) return; var x = by[l.name] || (by[l.name] = { name: l.name, '야간근무': 0, '휴일근무': 0, '당직': 0, total: 0 }); x[l.kind] += l.hours || 0; x.total += l.hours || 0; });
    var rq = { received: 0, submitted: 0, won: 0, lost: 0, open: 0, due: [] };
    (store.reqs || []).forEach(function (r) { if (r.received >= lw && r.received <= lwe) rq.received++; if (r.submitted >= lw && r.submitted <= lwe) rq.submitted++; if (r.status === '접수' || r.status === '검토중') { rq.open++; if (r.due && r.due <= we) rq.due.push({ date: r.due, cust: r.cust, title: r.title, late: r.due < cal.today }); } });
    var lim = add(cal.today, 30);
    return { week: w, weekEnd: we, lastWeek: lw, today: cal.today, holidays: cal.holidays.filter(function (h) { return h.off && h.date >= w && h.date <= we; }).map(function (h) { return { date: h.date, name: h.name }; }),
      ot: Object.keys(by).sort().map(function (k) { return by[k]; }),
      duty: cal.leaves.filter(function (l) { return l.kind === '당직' && l.end >= w && l.start <= we; }).map(function (l) { return { label: '당직', name: l.name, from: l.start < w ? w : l.start, to: l.end > we ? we : l.end }; }),
      leaves: cal.leaves.filter(function (l) { return l.kind !== '당직' && l.end >= w && l.start <= we; }).map(function (l) { return { name: l.name, kind: l.kind, start: l.start, end: l.end, hours: l.hours }; }),
      tasks: [], overdue: 0, reqs: rq,
      contracts: demoCusts().filter(function (c) { return c.end && c.end <= lim && c.end >= add(cal.today, -7); }).map(function (c) { return { name: c.name, end: c.end }; }),
      cover: demoCover(w, we), docs: [], notices: demoNotices().slice(0, 8).map(function (n) { return { title: n.title, body: n.body, pinned: n.pinned, owner: n.owner, at: n.at.slice(0, 10) }; }) };
  }

  /* 업무 매뉴얼 · 문의 기록 · 업무 담당표 (데모: localStorage, 첨부는 메모리) */
  var manFiles = {};
  function wk(k) { store[k] = store[k] || []; return store[k]; }
  /** 시간 글자 → 낮 구간 중 가장 늦은 끝(분) · 서버 urgent.js dayEnd 를 줄인 것 (알림·호차 칸 시간이 같이 써요) */
  function demoDayEnd(t) { var e = null; String(t || '').replace(/\([^)]*\)/g, '').split(/\/|,/).forEach(function (seg) { if (/불가|점심/.test(seg)) return; var m = /(\d{1,2})(?::(\d{2}))?\s*시?\s*~\s*(\d{1,2})(?::(\d{2}))?/.exec(seg); if (!m || +m[1] * 60 >= 1080) return; var v = +m[3] * 60 + (+m[4] || 0); if (v <= +m[1] * 60) v += 1440; if (e == null || v > e) e = v; }); return e; }
  /* 업무 기록 (서버 workOp_ 와 같은 규칙) */
  function nowSec() { var d = new Date(); return today() + ':' + pad(d.getSeconds()); }
  function ymdNow() { return today().slice(0, 10); }
  function workWho(me, uid) { uid = String(uid || ''); if (!uid || uid === me.id) return me.id; if (me.role !== 'admin') fail('다른 사람의 업무 기록은 볼 수 없습니다.'); return uid; }
  function workList(me, req) {
    var uid = workWho(me, req.uid), date = req.date || ymdNow();
    var items = wk('work').filter(function (x) { return x.by === uid && (x.st !== '완료' || String(x.done).slice(0, 10) === date); }).map(function (x) { return { id: x.id, text: x.text, st: x.st, ord: x.ord, at: x.at, start: x.start, done: x.done }; });
    var out = { items: items, date: date, uid: uid, stamp: (store.workStamp || {})[uid] || '' };
    if (me.role === 'admin') out.users = store.users.filter(function (u) { return u.role !== 'partner' && u.active !== false; }).map(function (u) { return { id: u.id, name: u.name }; });
    return out;
  }
  function workOp(me, req) {
    var all = wk('work'), items = all.filter(function (x) { return x.by === me.id; }), now = nowSec(), op = String(req.op || '');
    var find = function (id) { return items.filter(function (x) { return x.id === String(id || ''); })[0]; };
    var waits = function () { return items.filter(function (x) { return x.st === '대기'; }); };
    var minOrd = function () { return waits().reduce(function (m, x) { return Math.min(m, x.ord); }, 1) - 1; };
    if (op === 'add') {
      var text = String(req.text || '').trim().slice(0, 500); if (!text) fail('내용을 넣으세요.');
      var id = /^K[0-9a-z]{6,24}$/.test(String(req.id || '')) && !find(req.id) ? String(req.id) : calId('K');
      all.push({ id: id, text: text, st: '대기', ord: waits().reduce(function (m, x) { return Math.max(m, x.ord); }, 0) + 1, at: now, start: '', done: '', by: me.id });
    } else if (op === 'order') {
      var ids = (req.ids || []).map(String), rest = waits().filter(function (x) { return ids.indexOf(x.id) === -1; });
      ids.map(find).filter(function (x) { return x && x.st === '대기'; }).concat(rest).forEach(function (x, i) { x.ord = i + 1; });
    } else {
      var it = find(req.id);
      if (!it) { if (op === 'delete') return workList(me, req); fail('항목을 찾을 수 없습니다. 새로고침해 보세요.'); }
      if (op === 'edit') { var t = String(req.text || '').trim().slice(0, 500); if (!t) fail('내용을 넣으세요.'); it.text = t; }
      else if (op === 'status') {
        if (req.st === '진행 중') { if (it.st !== '진행 중') { it.ord = items.filter(function (x) { return x.st === '진행 중'; }).reduce(function (m, x) { return Math.min(m, x.ord); }, 1) - 1; it.st = '진행 중'; it.start = it.start || now; it.done = ''; } }
        else if (req.st === '대기') { if (it.st !== '대기') { it.ord = minOrd(); it.st = '대기'; it.done = ''; } }
        else if (req.st === '완료') { it.st = '완료'; it.done = now; }
        else fail('상태를 확인하세요.');
      } else if (op === 'delete') store.work = all.filter(function (x) { return x !== it; });
      else fail('알 수 없는 요청입니다: work.' + op);
    }
    store.workStamp = store.workStamp || {}; store.workStamp[me.id] = String(Date.now());
    save(); return workList(me, req);
  }

  function demoManuals() { return wk('manuals').slice().sort(function (a, b) { return (a.cust ? 0 : 1) - (b.cust ? 0 : 1) || a.cust.localeCompare(b.cust) || a.title.localeCompare(b.title); }); }
  function demoInqs() { return wk('inqs').slice().sort(function (a, b) { return a.at < b.at ? 1 : -1; }); }
  function demoOwners() { return { owners: wk('owners').slice(), log: wk('ownerLog').slice(-80).reverse() }; }
  function manFind(id) { var m = wk('manuals').filter(function (x) { return x.id === id; })[0]; if (!m) fail('매뉴얼을 찾을 수 없습니다.'); return m; }
  function manOfFile(fid) { var m = wk('manuals').filter(function (x) { return x.files.some(function (f) { return f.id === fid; }); })[0]; if (!m) fail('파일을 찾을 수 없습니다.'); return m; }
  function demoCover(from, to) {
    var off = {}; calStore().leaves.forEach(function (l) { if (/근무|당직/.test(l.kind) || l.end < from || l.start > to) return; (off[l.name] = off[l.name] || []).push(l); });
    return wk('owners').filter(function (o) { return o.main && off[o.main]; }).map(function (o) { var l = off[o.main][0]; return { task: o.task, cust: o.cust, main: o.main, sub: o.sub, kind: l.kind, start: l.start, end: l.end }; });
  }
  function notesSorted() { return (store.notes || []).slice().sort(function (a, b) { return a.month < b.month ? 1 : -1; }); }
  function noteClean(n) {
    if (!/^\d{4}-\d{2}$/.test(String(n.month || ''))) fail('적용 시작 월을 YYYY-MM 형식으로 넣으세요.');
    if (!String(n.cust || '').trim()) fail('매출처를 고르세요.');
    if (!String(n.memo || '').trim() && !String(n.change || '').trim()) fail('변동 내용이나 메모를 입력하세요.');
    return { cust: String(n.cust).trim(), month: n.month, kind: n.kind || '기타', target: n.target || '매출', change: n.change || '', basis: n.basis || '', memo: n.memo || '', from: n.from || '', to: n.to || '', weight: n.weight || '' };
  }
  var reqFiles = {};
  function canCost(me) { return me.role === 'admin' || (me.perms || []).indexOf('analysis') !== -1; }
  function reqOut(r, me) {
    var o = JSON.parse(JSON.stringify(r)); o.files = (r.files || []).map(function (f) { var c = JSON.parse(JSON.stringify(f)); c.stepId = c.stepId || ''; return c; });
    if (o.quoteId) { var q = store.quotes.filter(function (x) { return x.id === o.quoteId; })[0]; o.quote = q ? { id: q.id, name: q.name, status: q.status } : null; }
    var see = !me || canCost(me);
    o.steps = (r.steps || []).map(function (x) { var c = JSON.parse(JSON.stringify(x)); if (!see) { delete c.cost; c.costHidden = true; } return c; }).sort(function (a, b) { return (a.date || '9999') < (b.date || '9999') ? -1 : (a.date || '9999') > (b.date || '9999') ? 1 : a.at < b.at ? -1 : 1; });
    o.canCost = see; o.prevId = o.prevId || ''; o.linkType = o.linkType || ''; o.contact = o.contact || '';
    if (o.prevId) { var pv = (store.reqs || []).filter(function (x) { return x.id === o.prevId; })[0]; o.prev = pv ? { id: pv.id, title: pv.title, cust: pv.cust, received: pv.received, status: pv.status } : null; }
    o.next = (store.reqs || []).filter(function (x) { return x.prevId === r.id; }).map(function (x) { return { id: x.id, title: x.title, linkType: x.linkType, received: x.received, status: x.status }; });
    return { req: o };
  }
  var STEP_KINDS_D = ['요청 받음', '수정 요청', '할인 요청', '협력사 견적', '회신', '제출', '수주', '미수주', '메모'];
  function stepClean(x) {
    x = x || {}; var d = String(x.date || '').trim(); if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) fail('날짜 형식은 YYYY-MM-DD 입니다: ' + d);
    var num = function (v) { if (v === '' || v == null) return null; var n = Number(String(v).replace(/[,\s원]/g, '')); if (!isFinite(n) || n < 0) fail('금액을 확인하세요.'); return n; };
    return { date: d, kind: STEP_KINDS_D.indexOf(x.kind) !== -1 ? x.kind : '메모', text: String(x.text || ''), amount: num(x.amount), partner: String(x.partner || '').trim(), cost: num(x.cost) };
  }
  function stepApply(r, v, me) {
    var st = r.status || '접수', ns = st;
    if (v.kind === '제출') { if (['접수', '검토중', '보류'].indexOf(st) !== -1) ns = '제출'; if (v.date && v.date > (r.submitted || '')) r.submitted = v.date; }
    else if (v.kind === '수주' || v.kind === '미수주') ns = v.kind;
    else if ((v.kind === '수정 요청' || v.kind === '할인 요청') && st === '제출') ns = '검토중';
    if (ns !== st) { r.status = ns; r.log.push({ at: today(), by: me.name, text: '상태 ' + st + ' → ' + ns + ' (' + v.kind + ' 단계)' }); }
  }
  function docMeta(m) {
    var name = String(m.name || '').trim(); if (!name) fail('서류명을 입력하세요.');
    return { name: name, biz: String(m.biz || ''), cat: String(m.cat || '기타'), issued: String(m.issued || ''), expires: String(m.expires || ''), memo: String(m.memo || '') };
  }
  function temp() { return 'demo' + Math.random().toString(36).slice(2, 8) + '7'; }

  function geocode(q) {
    var c = CITIES.filter(function (c) { return q.indexOf(c[0]) !== -1; })[0];
    if (!c) fail('데모 모드는 주요 도시명만 알아봅니다. 예) 서울, 부산, 평택, 강릉, 목포 … ("' + q + '")');
    return { lat: c[2], lng: c[3], sido: c[1], address: c[1] + ' ' + (c[0] === c[1] ? '' : c[0] + ' ') + '(데모 좌표)', query: q };
  }
  function haversine(a, b) {
    var R = 6371, toR = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function session(token) {
    var id = sessions[token];
    if (!id) fail('로그인이 만료되었습니다. 다시 로그인하세요.');
    var u = store.users.filter(function (u) { return u.id === id; })[0];
    if (!u || !u.active) fail('사용이 중지된 계정입니다.');
    return { id: u.id, name: u.name, role: u.role, mustChange: u.mustChange, perms: permsOf(u), dispTabs: u.dispTabs || [] };
  }
  function user(id) { var u = store.users.filter(function (u) { return u.id === id; })[0]; if (!u) fail('계정을 찾을 수 없습니다.'); return u; }
  function diesel() { var s = store.settings; return s.fuel.mode === 'auto' ? { price: 1520, source: '데모 경유가' } : { price: Number(s.fuel.manualPrice), source: '관리자 기본값' }; }

  function pubSettings() {
    var s = store.settings;
    return { tons: s.tons.map(function (t) { return t.name; }), fuelMode: s.fuel.mode, manualPrice: s.fuel.manualPrice, baseTon: s.milkrun.baseTon, roundTrip: s.milkrun.roundTrip, maxRows: s.batch.maxRows, retentionDays: s.snapshot.retentionDays, quoteFooter: s.quoteFooter, maxKm: s.maxKm, priceRounding: s.priceRounding,
      specials: (s.specials || []).map(function (x) { return { id: x.id, name: x.name, mode: x.mode, set: Object.keys(x.values || {}).some(function (k) { return Number(x.values[k]); }) }; }) };
  }
  function userList() {
    return store.users.map(function (u) { return { id: u.id, name: u.name, role: u.role, active: u.active, mustChange: u.mustChange, createdAt: u.createdAt, lastLogin: u.lastLogin, perms: permsOf(u), dispTabs: u.dispTabs || [] }; });
  }
  function addLog(me, from, to, km, note, recordId, type, count) {
    store.logs.unshift({ at: today(), id: me.id, name: me.name, from: from, to: to, km: km, note: note, recordId: recordId || '', type: type || '', count: count || '' });
    store.logs = store.logs.slice(0, 300); save();
  }
  /* 타리프 여러 개 (서버 tariffFor_ 와 같게 · 목록은 store.tariffs) */
  function tariffFor(id, s) {
    var t = joilTariffPick(store.tariffs, id);
    if (t.kind === 'formula') return joilFormulaTable(t, Number(s.maxKm) || 600);
    return { id: t.id, name: t.name, tons: store.tariff.tons, rows: store.tariff.rows, opt: t.opt };
  }
  function verId(s, t) { var str = JSON.stringify([s.tons, s.maxKm, s.kmRounding, s.priceRounding, s.regionRules, s.downhill, t.rows, t.id && t.id !== 'default' ? [t.id, t.name, t.tons, t.opt] : 0]), h = 0; for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0; return 'V' + ('00000000' + (h >>> 0).toString(16)).slice(-8) + 'demo'; }
  function curVer(tf) {
    var id = verId(store.settings, tf);
    store.versions = store.versions || {};
    if (!store.versions[id]) { store.versions[id] = { at: today(), s: JSON.parse(JSON.stringify(store.settings)), t: JSON.parse(JSON.stringify(tf)) }; save(); }
    return id;
  }
  function snapMeta(me, type, count, out) {
    var s = store.settings;
    return { ver: curVer(tariffFor(out.tariff && out.tariff.id, s)), tariff: out.tariff || null, specials: out.specials || [], cust: out.cust || '', type: type, at: today(), user: { id: me.id, name: me.name }, count: count, baseTon: out.baseTon, diesel: out.diesel, roundTrip: !!s.milkrun.roundTrip, tons: s.tons.map(function (t) { return t.name; }) };
  }
  function addSnap(id, meta, items) {
    var sn = store.snaps[id] || (store.snaps[id] = { meta: meta, items: {} });
    items.forEach(function (it) { var prev = sn.items[it.no]; if (!prev || it.result || !prev.result) sn.items[it.no] = it; });
    save();
  }
  function readSnap(id) {
    var sn = store.snaps[id]; if (!sn) return null;
    return { meta: sn.meta, items: Object.keys(sn.items).map(function (k) { return sn.items[k]; }).sort(function (a, b) { return a.no - b.no; }) };
  }
  function findLog(id) { return store.logs.filter(function (l) { return l.recordId === id; })[0]; }
  function quoteOf(me, id) {
    var q = store.quotes.filter(function (x) { return x.id === id; })[0];
    if (!q) fail('견적을 찾을 수 없습니다.');
    if (me.role !== 'admin' && q.userId !== me.id) fail('본인 견적만 볼 수 있습니다.');
    return q;
  }
  function quoteFields(f) {
    var name = String(f.name || '').trim(); if (!name) fail('견적명을 입력하세요.');
    return { name: name, client: String(f.client || '').trim(), memo: String(f.memo || ''), status: ['작성', '제출', '수주', '미수주'].indexOf(f.status) !== -1 ? f.status : '작성' };
  }
  function publicQuote(q) { var o = JSON.parse(JSON.stringify(q)); delete o.data; return o; }
  function quoteMany(pairs, req, ver) {
    var s = ver ? ver.s : store.settings, tariffOf = ver ? ver.t : tariffFor(req.tariff, s);
    var baseTon = joilFindTon(s, req.baseTon) || joilFindTon(s, s.milkrun.baseTon) || s.tons[0];
    var dp = req.dieselMode === 'manual' && Number(req.dieselPrice) > 0 ? { price: Number(req.dieselPrice), source: '직접 입력' } : diesel();
    var over = (req.cust && store.custSp && store.custSp[req.cust]) || {};
    var sps = req.specialsResolved || (s.specials || []).filter(function (sp) { return (req.specials || []).indexOf(sp.id) !== -1; }).map(function (sp) {
      var o = over[sp.id]; return o ? { id: sp.id, name: sp.name, mode: o.mode, values: o.values, cust: req.cust } : { id: sp.id, name: sp.name, mode: sp.mode, values: sp.values || {} };
    });
    var items = pairs.map(function (p) {
      var o, d;
      try { o = geocode(joilNormalizeAddress(p.origin)); } catch (e) { return { error: '상차지: ' + e.message }; }
      try { d = geocode(joilNormalizeAddress(p.dest)); } catch (e) { return { error: '하차지: ' + e.message }; }
      if (o.lat === d.lat && o.lng === d.lng) return { error: '경로 없음: 출발지와 도착지가 같습니다' };
      var km = Math.max(3, haversine(o, d) * 1.22);
      var toll = km < 15 ? 0 : Math.round((900 + km * 45) * (1 + 0.12 * (Number(baseTon.tollClass) - 1)) / 100) * 100;
      var r = joilComputeQuote({ origin: o, dest: d, distanceKm: km, toll: toll, dieselPrice: dp.price, baseTon: baseTon.name, specials: sps }, s, tariffOf);
      r.origin = o; r.dest = d; r.dieselSource = dp.source;
      return { result: r };
    });
    return { items: items, diesel: dp, baseTon: baseTon.name, specials: sps.map(function (x) { return x.id; }), cust: req.cust || '', tariff: { id: tariffOf.id || 'default', name: tariffOf.name || '' } };
  }

  /* 업체별 자료 (서버 Code.js와 같은 규칙): 업체 칸이 빈 예전 자료 = 쿠팡부자재 */
  /** 도착지 특이사항 (서버 dispNotes_와 같게) · 센터 이름은 띄어쓰기·FC·층·괄호·'-' 뒤 빼고 비교 */
  function cnKey(v) { var t = String(v || '').replace(/\([^)]*\)/g, ' ').split(/\s*[-–—~]\s*/)[0]; return t.replace(/(^|\s)(지하\s*)?B?\d+\s*(층|F)(?=\s|$)/gi, ' ').replace(/\s+/g, '').replace(/(FC|센터)/gi, '').toUpperCase(); }
  function demoNotes(c) { return ((store.dispNotes || {})[c] || []).slice(); }
  function dCust(c) { return String(c || '').trim() || '쿠팡부자재'; }
  function dBlack(v) { return v === true || /^(o|ㅇ|1|y|yes|예|네|블랙|black|true|v|✓|✔|●|금지|출입금지)$/i.test(String(v == null ? '' : v).trim()); }
  function dTon(v) { var t = String(v == null ? '' : v).replace(/\s/g, '').replace(/(t|T|ton|TON)$/, '톤'); return /^\d+(\.\d+)?$/.test(t) ? t + '톤' : t; }
  function dKind(v) { v = String(v || '').trim(); return v === 'glove' ? '장갑' : v === 'fc' || !v ? '일반(FC도크)' : v; }
  /** 단가표: 예전 가로형(store.dispRates)을 한 번 세로형(store.dispRates2)으로 (18톤 = 삼다수) */
  function demoRateRows() {
    if (!store.dispRates2) { store.dispRates2 = []; (store.dispRates || []).forEach(function (r) { Object.keys(r.p || {}).forEach(function (t) { if (Number(r.p[t]) > 0) store.dispRates2.push({ cust: t === '18톤' ? '삼다수' : '쿠팡부자재', from: r.from, to: r.to, ton: t, price: Number(r.p[t]), start: '', memo: '', dist: r.dist || 0 }); }); }); save(); }
    return store.dispRates2;
  }
  function demoRates(custs) {
    var rows = demoRateRows().filter(function (x) { return !custs || custs.indexOf(dCust(x.cust)) !== -1; }).map(function (x) { return Object.assign({}, x, { cust: dCust(x.cust) }); }), td = today(), by = {}, rates = [];
    rows.forEach(function (x) { if (x.start && x.start > td) return; var k = x.from + '|' + x.to, g = by[k]; if (!g) { g = by[k] = { from: x.from, to: x.to, dist: x.dist, p: {}, s: {} }; rates.push(g); } if (!(x.ton in g.s) || x.start >= g.s[x.ton]) { g.p[x.ton] = x.price; g.s[x.ton] = x.start; } });
    rates.forEach(function (g) { delete g.s; });
    var dm = {}; wk('dispMap').forEach(function (x) { dm[x.fc] = x.dest; });
    return { rows: rows, rates: rates, map: dm, tons: ['1톤', '2.5톤', '3.5톤', '5톤', '8톤', '11톤', '14톤', '18톤'] };
  }
  /** 매입 단가 인상률(%) 업체·월별 — 넣은 업체가 있을 때만 up 으로 (서버 dispUps 와 같음) */
  function demoUps(out, custs) { var up = {}; Object.keys(store.dispUp || {}).forEach(function (c) { if ((!custs || custs.indexOf(c) !== -1) && Object.keys(store.dispUp[c]).length) up[c] = store.dispUp[c]; }); if (Object.keys(up).length) out.up = up; return out; }
  function dKey(car, dr, ph) { var c = String(car || '').replace(/\s/g, ''); return c ? 'c:' + c : 'd:' + String(dr || '').replace(/\s/g, '') + '|' + String(ph || '').replace(/[^0-9]/g, ''); }
  function demoTabs(cust) { return (store.dispTabs || {})[cust] || (cust === '애플' ? [{ name: '애플', suf: '', prefix: '애플' }] : cust === '삼다수' ? [{ name: '삼다수-대우', suf: '', prefix: '삼다수' }, { name: '삼다수-경인항', suf: '/경인항', prefix: '삼다수' }, { name: '삼다수-인천항', suf: '/인천항', prefix: '삼다수' }, { name: '삼다수-진해', suf: '/진해', prefix: '삼다수' }, { name: '삼다수-삼천포', suf: '/삼천포', prefix: '삼다수' }] : null) || [{ name: '부자재-인천', suf: '', prefix: '부자재' }, { name: '부자재-평택', suf: '/평택', prefix: '부자재' }, { name: '부자재-부산', suf: '/부산', prefix: '부자재' }]; }
  /** 권한에 따라 빼고 보내기 (서버 dispScrub_와 같음) */
  function demoScrub(out, me) {
    out = JSON.parse(JSON.stringify(out)); var cost = me.perms.indexOf('analysis') !== -1 || me.role === 'partner', one = function (r) { if (!cost) (r.trucks || []).forEach(function (t) { delete t.retCost; delete t.wait; delete t.support; }); (r.trucks || []).forEach(function (t) { if (me.perms.indexOf('analysis') !== -1) { t.rev = t.rev == null ? null : t.rev; t.cost = t.cost == null ? null : t.cost; } else { delete t.rev; delete t.cost; } }); if (me.role === 'partner') { (r.orders || []).forEach(function (o) { o.noteIn = ''; }); (r.trucks || []).forEach(function (t) { t.join = ''; delete t.src; }); } };
    if (out.byKey) Object.keys(out.byKey).forEach(function (k) { one(out.byKey[k]); }); else one(out); return out;
  }
  function demoGeo(a) { if (window.__demoGeo && window.__demoGeo[a]) return window.__demoGeo[a]; /* 테스트용 좌표 */ try { var g = geocode(String(a)); return { lat: g.lat, lng: g.lng, approx: true }; } catch (e) { return null; } }
  var rcptData = {};
  /* 합차 (서버 dispJoinGroup_와 같음): 연결된 호차의 join = 기준 호차 token · 기준 먼저 */
  function demoCo(k) { return String(k || '').replace(/\/.*$/, ''); }
  function demoJoinGroup(t) {
    var base = t.join || t.token; if (!base) return [];
    var g = wk('dispTrk').filter(function (x) { return x.date === t.date && demoCo(x.cust) === demoCo(t.cust) && x.token && (x.token === base || x.join === base); });
    if (g.length < 2 || !g.some(function (x) { return x.token === base; })) return [];
    return g.sort(function (a, b) { return (a.token === base ? 0 : 1) - (b.token === base ? 0 : 1); });
  }
  function demoJoinMark(cust, trucks) {
    var co = demoCo(cust), tabs = demoTabs(co), name = function (k) { var suf = String(k).slice(co.length), x = tabs.filter(function (y) { return y.suf === suf; })[0]; return x ? x.name : k; };
    trucks.forEach(function (t) { delete t.jn; var g = demoJoinGroup(t), base = t.join || t.token; if (g.length) t.jn = g.filter(function (x) { return !(x.cust === t.cust && x.no === t.no); }).map(function (x) { return { tab: name(x.cust), no: x.no, base: x.token === base }; }); });
    return trucks;
  }
  function demoDrv(req) {
    var tr = wk('dispTrk').filter(function (t) { return t.token && t.token === req.t; })[0]; if (!tr) fail('링크를 찾을 수 없어요. 배차 담당자에게 문의하세요.');
    var grp = demoJoinGroup(tr); if (!grp.length) grp = [tr];
    var many = grp.length > 1, orders = [];
    grp.forEach(function (g) { wk('dispOrd').filter(function (o) { return o.cust === g.cust && o.date === tr.date && o.truck === g.no; }).sort(function (a, b) { return a.seq - b.seq; }).forEach(function (o) { orders.push(Object.assign({}, o, { g: g })); }); });
    if (many && orders.every(function (o) { return o.seq > 100000; })) orders.sort(function (a, b) { return a.seq - b.seq; }); // 서버와 같이: '추천 순서로' 정한 합차 순서
    if (req.action === 'drv.upload') {
      var ut = null; grp.some(function (g) { if (req.tk && g.token !== req.tk) return false; if (orders.some(function (o) { return o.g === g && o.d.fc === req.fc; })) ut = g; return !!ut; });
      if (!ut) fail('이 호차의 착지가 아니에요.');
      var rid = calId('R'); rcptData[rid] = req.data; wk('rcpt').push({ id: rid, cust: ut.cust, date: ut.date, no: ut.no, fc: req.fc, at: today() }); save();
    }
    var stops = [], by = {};
    orders.forEach(function (o) { var d = o.d, k = (many ? o.g.token + '|' : '') + d.fc + '|' + String([d.m1, d.m2, d.m3].filter(Boolean).join('/') || d.tel || '').replace(/\s/g, ''); var x = by[k] || (by[k] = { fc: d.fc, tk: o.g.token, addr: d.addr, hours: d.hours, dock: d.dock, mgr: [d.m1, d.m2, d.m3].concat(d.m1 || d.m2 || d.m3 ? [] : String(d.tel || '').split(' / ')).filter(Boolean), items: {}, bundle: 0, kg: 0, bl: [] }); if (stops.indexOf(x) === -1) stops.push(x);
      var n = Number(String(d.bundle).replace(/,/g, '')) || 0; x.bundle += n; x.kg += Number(String(d.kg).replace(/,/g, '')) || 0; x.items[d.item] = (x.items[d.item] || 0) + n; if (d.bl && x.bl.indexOf(d.bl) === -1) x.bl.push(d.bl); var dt = String(d.drop || '').replace(/\r/g, '').split('\n').map(function (z) { return z.trim(); }).filter(Boolean).join('\n'), v0 = function (z) { z = String(z == null ? '' : z).trim(); return z === '0' ? '' : z; }; var pl = (v0(d.hours) ? '⏰ ' + v0(d.hours) + '\n' : '') + [v0(d.dock), v0(d.m1), v0(d.m2), v0(d.m3), /^[\d.,\s]+$/.test(String(d.bundle || '').trim()) ? String(d.bundle).trim() + '번들' : v0(d.bundle)].filter(Boolean).join(' / '); x.mix = x.mix || []; if (dt) x.hasDrop = 1; var mt = dt || pl.trim(); if (mt && x.mix.indexOf(mt) === -1) x.mix.push(mt); var g = demoGeo(d.addr); if (g) { x.lat = g.lat; x.lng = g.lng; } });
    stops.forEach(function (x) { if (x.hasDrop) x.drop = x.mix; delete x.mix; delete x.hasDrop; });
    var from = orders[0] && orders[0].d.from, pl = wk('places').filter(function (p) { return p.name === from; })[0] || null;
    var plg = pl && pl.addr && demoGeo(pl.addr); if (pl) pl = Object.assign({}, pl, plg ? { lat: plg.lat, lng: plg.lng } : {});
    var froms = [from], more = []; orders.forEach(function (o) { var f = o.d.from; if (!f || froms.indexOf(f) !== -1) return; froms.push(f); more.push(wk('places').filter(function (p) { return p.name === f; })[0] || { name: f }); });
    var dn = [], dseen = {}; orders.forEach(function (o) { var k = o.d.fc + '|' + o.noteDrv; if (o.noteDrv && !dseen[k]) { dseen[k] = 1; dn.push({ fc: o.d.fc, text: o.noteDrv }); } });
    var dcn = demoNotes(tr.cust.replace(/\/.*$/, '')).filter(function (x) { return x.drv; }); orders.forEach(function (o) { var k = cnKey(o.d.fc); dcn.forEach(function (x) { if (k && cnKey(x.fc) === k && !dseen['|' + x.note]) { dseen['|' + x.note] = 1; dn.push({ fc: o.d.fc, text: x.note }); } }); });
    var rc = []; grp.forEach(function (g) { wk('rcpt').forEach(function (x) { if (x.cust === g.cust && x.date === g.date && x.no === g.no) rc.push({ fc: x.fc, at: x.at, tk: g.token }); }); });
    return { notes: dn, date: tr.date, no: grp[0].no, cust: tr.cust.replace(/\/.*$/, ''), car: grp[0].car, driver: grp[0].driver, from: from || '', place: pl, more: more, stops: stops, receipts: rc,
      trk: !!grp[0].car && (store.track || []).some(function (v) { var k = function (x) { return String(x || '').replace(/[\s-]/g, '').toUpperCase(); }; return v.track_mode === 'work' && v.active !== false && k(v.plate) && k(grp[0].car).indexOf(k(v.plate)) !== -1; }) }; // 배차 출발~도착만 받는 차(022)면 기사 화면에 안내
  }
  /* 변경 이력 (데모): 저장 전후 호차를 링크코드로 맞대어 바뀐 칸만 (서버는 DB 트리거 · supabase/migrations/008) */
  var DEMO_AUD_K = { car: 'car', driver: 'driver', phone: 'phone', time: 'time', ton: 'ton', memo: 'memo', status: 'status', no: 'no', retCost: 'ret_cost', wait: 'wait', support: 'support', rev: 'rev', cost: 'cost', src: 'src' };
  function demoTrkSnap(cust, date) { return wk('dispTrk').filter(function (t) { return t.cust === cust && t.date === date; }).map(function (t) { return JSON.parse(JSON.stringify(t)); }); }
  function demoAudit(cust, date, before, me) {
    var after = demoTrkSnap(cust, date), at = today() + ' ' + new Date().toTimeString().slice(0, 8), nv = function (v) { return v == null || v === 0 ? '' : v; }, push = function (op, t, chg) { if (Object.keys(chg).length) wk('audit').unshift({ id: Date.now() + Math.random(), at: at, who: me.name, tbl: 'truck', op: op, cust: cust, date: date, ref: t.token || '', no: t.no, chg: chg }); };
    after.forEach(function (t) { var o = before.filter(function (x) { return x.token && x.token === t.token; })[0], c = {};
      Object.keys(DEMO_AUD_K).forEach(function (k) { if (o ? String(nv(o[k])) !== String(nv(t[k])) : nv(t[k]) !== '' && k !== 'no') c[DEMO_AUD_K[k]] = [o ? nv(o[k]) : null, nv(t[k])]; });
      push(o ? 'edit' : 'add', t, c); });
    before.forEach(function (o) { if (o.token && !after.some(function (t) { return t.token === o.token; })) push('del', o, { car: [o.car || '', null] }); });
  }
  /* 오더 보내기 (데모 · 서버 core.js ofr* 와 같은 응답, 026): 기사별 링크 · 선착순 수락 · 운행 단계·인수증 · 알림 · 사업자 정보 */
  var OFR_BIZ_K = ['name', 'no', 'ceo', 'addr', 'type', 'item', 'email', 'memo'];
  function ofrSync() { var f = load(); if (f) { store.offers = f.offers || []; store.offerLinks = f.offerLinks || []; store.ofrAlerts = f.ofrAlerts || []; store.offerBiz = f.offerBiz || null; } } // 기사 화면(다른 창)에서 누른 것도 보이게
  function ofrW(v, label) { v = String(v == null ? '' : v).trim().replace('T', ' ').slice(0, 16); if (!v) return ''; if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(v)) fail(label + ' 형식을 확인해 주세요. (예: 2026-12-22 09:00)'); return v; }
  function ofrDat(d) {
    d = d || {}; var o = {}, lim = { from: 80, to: 80, ton: 20, item: 60, memo: 1000 };
    Object.keys(lim).forEach(function (k) { o[k] = String(d[k] == null ? '' : d[k]).replace(/\r/g, '').trim().slice(0, lim[k]); if (k !== 'memo') o[k] = o[k].replace(/\s+/g, ' '); });
    var p = Math.round(Number(String(d.price == null ? '' : d.price).replace(/[,\s원]/g, '')) || 0); if (p < 0 || p > 100000000) fail('금액을 확인해 주세요.'); o.price = p;
    o.loadAt = ofrW(d.loadAt, '상차 일시'); o.dropAt = ofrW(d.dropAt, '하차 일시');
    if (!o.from || !o.to) fail('상차지와 하차지를 넣어 주세요.');
    return o;
  }
  function ofrTo(list) {
    var seen = {}, out = [];
    (list || []).forEach(function (x) { x = x || {}; var ph = String(x.phone || '').replace(/\D/g, ''); if (!/^01\d{8,9}$/.test(ph) || seen[ph]) return; seen[ph] = 1; out.push({ name: String(x.name || '').trim().slice(0, 40), car: String(x.car || '').trim().slice(0, 40), phone: ph }); });
    if (!out.length) fail('보낼 기사(휴대폰 번호)를 골라 주세요.'); if (out.length > 300) fail('한 번에 300명까지 보낼 수 있어요.');
    return out;
  }
  function ofrTok() { var s = ''; while (s.length < 30) s += Math.random().toString(16).slice(2); return s.slice(0, 30); }
  function ofrLinkOut(l) { var o = {}; ['token', 'name', 'car', 'phone', 'sent', 'seen', 'decline', 'accept', 'revoked', 'dep', 'arr', 'done', 'tax'].forEach(function (k) { o[k] = l[k] || ''; }); o.receipts = (l.receipts || []).map(function (r) { return { id: r.id, at: r.at }; }); return o; }
  function ofrClosed(o) { return o.status === 'open' && o.data.loadAt && o.data.loadAt <= today(); }
  function ofrOut(o) { return { id: o.id, status: ofrClosed(o) ? 'closed' : o.status, data: o.data, by: o.by, at: o.at, takenAt: o.takenAt || '', taken: o.taken || '', cancelAt: o.cancelAt || '', cancelBy: o.cancelBy || '', links: wk('offerLinks').filter(function (l) { return l.oid === o.id; }).map(ofrLinkOut) }; }
  function ofrOf(id) { var o = wk('offers').filter(function (x) { return x.id === String(id || ''); })[0]; if (!o) fail('오더를 찾을 수 없어요.'); return o; }
  function ofrBizGet() { var b = store.offerBiz || {}, o = {}; OFR_BIZ_K.forEach(function (k) { o[k] = String(b[k] || ''); }); return o; }
  function ofrAlertPut(o, l, what) {
    var a = wk('ofrAlerts').filter(function (x) { return x.ref === 'ofr|' + o.id; })[0], who = [l.name, l.car].filter(Boolean).join(' ') || l.phone;
    if (!a) { a = { ref: 'ofr|' + o.id }; wk('ofrAlerts').push(a); }
    a.msg = who + ' 기사 ' + what + ' · ' + o.data.from + ' → ' + o.data.to + (o.data.loadAt ? ' (' + o.data.loadAt.slice(5) + ' 상차)' : ''); a.id = o.id; a.at = today().slice(5); a.resolved = false;
  }
  function ofrAlertOff(id) { wk('ofrAlerts').forEach(function (a) { if (a.ref === 'ofr|' + id) a.resolved = true; }); }
  function ofrView(l, extra) {
    var o = ofrOf(l.oid), d = o.data, mine = o.taken === l.token;
    var st = l.revoked ? 'revoked' : o.status === 'cancel' ? 'cancel' : mine ? 'mine' : o.status === 'taken' ? 'taken' : ofrClosed(o) ? 'closed' : 'open';
    var out = { state: st, offer: { from: d.from, to: d.to, ton: d.ton || '', item: d.item || '', loadAt: d.loadAt || '', dropAt: d.dropAt || '' }, declined: !!l.decline };
    if (st === 'open' || st === 'mine') { var v = Math.round((d.price || 0) / 10); out.offer.price = d.price || 0; out.offer.vat = v; out.offer.total = (d.price || 0) + v; out.offer.memo = d.memo || ''; }
    if (st === 'mine') { out.me = { name: l.name, car: l.car }; out.steps = { dep: l.dep || '', arr: l.arr || '', done: l.done || '', tax: l.tax || '' }; out.receipts = (l.receipts || []).map(function (r) { return { at: r.at }; }); out.biz = ofrBizGet(); out.acceptAt = l.accept || ''; }
    return Object.assign(out, extra || {});
  }
  function demoOfrDriver(req) {
    ofrSync();
    var l = wk('offerLinks').filter(function (x) { return x.token === String(req.t || ''); })[0]; if (!l) fail('링크를 찾을 수 없어요. 받은 문자의 링크를 다시 눌러 주세요.');
    var o = ofrOf(l.oid), a = req.action;
    if (a === 'ofr.get') { if (!l.seen) { l.seen = today(); save(); } return ofrView(l); }
    if (a === 'ofr.accept') {
      if (l.revoked) fail('담당자가 이 배차를 취소했어요.');
      if (o.taken === l.token) return ofrView(l);
      if (o.status !== 'open' || ofrClosed(o)) return ofrView(l, { lost: true });
      o.status = 'taken'; o.taken = l.token; o.takenAt = today(); l.accept = today(); l.decline = ''; ofrAlertPut(o, l, '수락'); save(); return ofrView(l);
    }
    if (a === 'ofr.decline') { if (o.taken !== l.token && !l.revoked) { l.decline = today(); save(); } return ofrView(l); }
    if (o.taken !== l.token || l.revoked || o.status === 'cancel') fail('수락한 오더가 아니에요.');
    if (a === 'ofr.step') {
      if (['dep', 'arr', 'done', 'tax'].indexOf(req.kind) === -1) fail('잘못된 요청이에요.');
      if (req.undo) l[req.kind] = ''; else if (!l[req.kind]) { l[req.kind] = today(); if (req.kind === 'done' || req.kind === 'tax') ofrAlertPut(o, l, req.kind === 'done' ? '운행 완료' : '계산서 발행했어요'); }
      save(); return ofrView(l);
    }
    if (a === 'ofr.upload') {
      l.receipts = l.receipts || []; if (l.receipts.length >= 10) fail('인수증은 10장까지 올릴 수 있어요.'); if (!req.data) fail('사진이 비어 있어요.');
      var rid = calId('R'); rcptData[rid] = req.data; l.receipts.push({ id: rid, at: today() }); save(); return ofrView(l);
    }
    fail('알 수 없는 요청입니다: ' + a);
  }
  function demoOfrStaff(me, req) {
    needPerm(me, 'search'); ofrSync();
    var a = req.action, one = function (o) { return { offer: ofrOut(o) }; };
    if (a === 'offer.make') {
      var d = ofrDat(req.data), to = ofrTo(req.to); if (d.loadAt && d.loadAt < today()) fail('상차 일시가 이미 지났어요.');
      var o = { id: calId('O'), status: 'open', data: d, by: me.name, at: today() }; wk('offers').unshift(o);
      to.forEach(function (x) { wk('offerLinks').push(Object.assign({ token: ofrTok(), oid: o.id, sent: today(), receipts: [] }, x)); }); save(); return one(o);
    }
    if (a === 'offer.list') return { list: wk('offers').map(ofrOut) };
    if (a === 'offer.biz') return { biz: ofrBizGet() };
    if (a === 'offer.bizSave') { if (me.role !== 'admin') fail('관리자만 사용할 수 있습니다.'); var b = req.biz || {}, nb = {}; OFR_BIZ_K.forEach(function (k) { nb[k] = String(b[k] == null ? '' : b[k]).trim().slice(0, k === 'memo' ? 500 : 120); }); store.offerBiz = nb; save(); return { biz: nb }; }
    if (a === 'offer.ack') { ofrAlertOff(String(req.id || '')); save(); return {}; }
    var of = ofrOf(req.id);
    if (a === 'offer.get') return one(of);
    if (a === 'offer.add') {
      if (of.status === 'cancel') fail('취소한 오더예요.');
      var have = wk('offerLinks').filter(function (l) { return l.oid === of.id; }).map(function (l) { return l.phone; }), add = ofrTo(req.to).filter(function (x) { return have.indexOf(x.phone) === -1; });
      add.forEach(function (x) { wk('offerLinks').push(Object.assign({ token: ofrTok(), oid: of.id, sent: today(), receipts: [] }, x)); }); save(); var r = one(of); r.added = add.length; return r;
    }
    if (a === 'offer.cancel') { if (of.status !== 'cancel') { of.status = 'cancel'; of.cancelAt = today(); of.cancelBy = me.name; ofrAlertOff(of.id); save(); } return one(of); }
    if (a === 'offer.revert') {
      if (of.status !== 'taken') fail('수락된 오더가 아니에요.');
      wk('offerLinks').forEach(function (l) { if (l.token === of.taken) l.revoked = today(); }); of.status = 'open'; of.taken = ''; of.takenAt = ''; ofrAlertOff(of.id); save(); return one(of);
    }
    if (a === 'offer.receipt') { var lk = wk('offerLinks').filter(function (l) { return l.oid === of.id && l.token === String(req.tk || ''); })[0], rr = lk && (lk.receipts || []).filter(function (r) { return r.id === String(req.rid || ''); })[0]; if (!rr || !rcptData[rr.id]) fail('데모 모드에서는 새로고침하면 사진이 사라져요.'); return { data: rcptData[rr.id], mime: 'image/jpeg' }; }
    fail('알 수 없는 요청입니다: ' + a);
  }
  function handle(req) {
    if (/^dispatch\./.test(req.action || '')) { var fr = load(); if (fr) store = fr; } // 다른 창(다른 계정)에서 바꾼 것도 보이게
    if (/^dispatch\.(save|import|deleteOrders|copyOrders|moveOrders|editOrder|note)$/.test(req.action) && req.cust) { // 바뀐 시각 (15초 확인용)
      var dsn = Date.now(), dsk = store.dstamp || (store.dstamp = {}); [req.date, req.toDate].concat((req.rows || []).map(function (r) { return r.date; })).forEach(function (d) { if (d) dsk[req.cust + '|' + d] = dsn; });
    }
    if (req.action === 'login') {
      var u = store.users.filter(function (u) { return u.id === String(req.id || '').trim(); })[0];
      if (!u || !u.active || u.pw !== req.password) fail('아이디 또는 비밀번호가 올바르지 않습니다.');
      u.lastLogin = today(); save();
      var token = Math.random().toString(36).slice(2) + Date.now();
      sessions[token] = u.id; saveSessions();
      return { token: token, user: { id: u.id, name: u.name, role: u.role, mustChange: u.mustChange, perms: permsOf(u), dispTabs: u.dispTabs || [] }, settings: pubSettings() };
    }
    if (req.action === 'drv.get' || req.action === 'drv.upload') return demoDrv(req);
    if (/^ofr\./.test(req.action || '')) return demoOfrDriver(req);
    if (req.action === 'drv.events' || req.action === 'drv.event') { // 출발·도착 버튼 (서버 019 drv_events · 같은 동작)
      var etr = wk('dispTrk').filter(function (t) { return t.token && t.token === req.t; })[0]; if (!etr) fail('링크를 찾을 수 없어요. 배차 담당자에게 문의하세요.');
      if (req.action === 'drv.event') {
        if (req.kind !== 'dep' && req.kind !== 'arr') fail('잘못된 요청이에요.');
        var est = Math.max(0, Math.floor(Number(req.stop) || 0)), mine = wk('drvEv').filter(function (x) { return x.token === etr.token && x.kind === req.kind && x.stop === est && !x.undone; });
        if (req.undo) { if (mine.length) mine[mine.length - 1].undone = 1; }
        else if (!mine.length) wk('drvEv').push({ id: Date.now(), token: etr.token, cust: etr.cust, date: etr.date, no: etr.no, kind: req.kind, stop: est, fc: String(req.fc || ''), at: today(), lat: req.lat == null ? null : Number(req.lat), lng: req.lng == null ? null : Number(req.lng) });
        save();
      }
      return { events: wk('drvEv').filter(function (x) { return x.token === etr.token && !x.undone; }).map(function (x) { return { id: x.id, no: x.no, kind: x.kind, stop: x.stop, fc: x.fc, at: x.at, lat: x.lat, lng: x.lng }; }) };
    }
    if (req.action === 'drv.photo') { var dd = demoDrv({ action: 'drv.get', t: req.t }); if (!(dd.place && (dd.place.photos || []).some(function (x) { return x.id === req.id; }))) fail('사진을 찾을 수 없어요.'); var pd = (store.phData || {})[req.id]; if (!pd) fail('사진을 찾을 수 없어요.'); return { data: pd, mime: 'image/jpeg' }; }
    var me = session(req.token);
    curMe = me;
    var s = store.settings;
    if (me.mustChange && ['me', 'logout', 'changePassword', 'publicSettings'].indexOf(req.action) === -1) fail('임시 비밀번호입니다. 비밀번호를 먼저 변경하세요.');
    if (me.role === 'partner') {
      if (['me', 'logout', 'changePassword', 'publicSettings', 'alerts.list', 'dispatch.search', 'dispatch.tabs', 'dispatch.day', 'dispatch.dayAll', 'dispatch.save', 'dispatch.stamp', 'dispatch.geo', 'dispatch.receipt', 'dispatch.rates', 'dispatch.notes', 'dispatch.must', 'dispatch.events', 'dispatch.times', 'loading.list', 'loading.photo', 'drivers.list', 'drivers.save'].indexOf(req.action) === -1) fail('협력사 계정은 배차시트만 쓸 수 있어요.');
      var pcs = me.dispTabs.map(function (k) { return String(k).replace(/\/.*$/, ''); });
      if (req.action === 'loading.list' && !req._nb) { var plr = handle(Object.assign({}, req, { _nb: 1 })); plr.places = plr.places.filter(function (x) { return pcs.indexOf(x.cust) !== -1; }); return plr; }
      if (req.action === 'dispatch.rates' && !req._nb) { var prr = demoRates(pcs); wk('dests').forEach(function (x) { if (pcs.indexOf(dCust(x.cust)) !== -1 && x.rateTo && x.name && !(x.name in prr.map)) prr.map[x.name] = x.rateTo; }); return demoUps(prr, pcs); } // 하차지명 → 단가표 도착만
      if ((req.action === 'drivers.list' || req.action === 'drivers.save') && !req._nb) { delete (req.driver || {}).birth; delete (req.driver || {}).black; delete (req.driver || {}).org; var dpr = handle(Object.assign({}, req, { _nb: 1 })); dpr.drivers = dpr.drivers.map(function (v) { var o = Object.assign({}, v); delete o.birth; return o; }); return dpr; } // 생년월일은 협력사에 안 보내요
      [req.cust].concat(req.keys || []).forEach(function (k) { if (k && req.action !== 'dispatch.tabs' && req.action !== 'dispatch.must' && req.action !== 'dispatch.notes' && me.dispTabs.indexOf(k) === -1) fail('볼 수 없는 탭이에요.'); });
      if (req.action === 'dispatch.tabs') { return { tabs: demoTabs(req.cust).filter(function (t) { return !t.hidden && me.dispTabs.indexOf(req.cust + t.suf) !== -1; }) }; }
    }
    if (['dieselPrice', 'quote', 'quoteBatch', 'history.list', 'history.get', 'quotes.save', 'quotes.list', 'quotes.get', 'quotes.update', 'quotes.delete',
      'docs.list', 'docs.upload', 'docs.update', 'docs.get', 'docs.zip', 'docs.delete', 'addr.list', 'companies', 'diesel.recent', 'quotes.addRoutes', 'tariffs.list', 'rates.list', 'rates.get', 'rates.upload', 'rates.saveSpecials'].indexOf(req.action) !== -1) needPerm(me, 'quote');
    if (req.action === 'analysis.index' || req.action === 'analysis.load') { if (me.perms.indexOf('analysis') === -1 && me.perms.indexOf('search') === -1) needPerm(me, 'analysis'); }
    if (/^notes\./.test(req.action)) needPerm(me, 'analysis');
    if (/^reqs\./.test(req.action)) needPerm(me, 'quote');
    if (/^track\./.test(req.action) && me.role !== 'admin') needPerm(me, 'track');
    if (/^track\./.test(req.action)) return demoTrack(req, me);
    if (req.action === 'gen.search' || req.action === 'gen.key') { // 일반업체 기록(023) · 가짜 3줄
      if (req.action === 'gen.key') { if (me.role !== 'admin') fail('관리자만 사용할 수 있습니다.'); return { key: 'demo0000000000000000000000000000000000000000demo' }; }
      needPerm(me, 'quote');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.from)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(req.to)) || req.from > req.to) fail('기간을 확인해 주세요.');
      var gd = today().slice(0, 10), gm = me.role === 'admin' || me.perms.indexOf('analysis') !== -1, gq = String(req.q || '').replace(/\s/g, '');
      var gr = [[gd, '가상화주', '오창', '대전', '1', '100000', '00가0001', '가짜기사1', '010-0000-0000', '사외 : 30km', '가짜 문자 내용'], [gd, '가상화주', '구미', '대전', '5', '80000', '00가0002', '가짜기사2', '', '', ''], [gd, '다른화주', '대전', '청주', '1', '50,000', '', '', '', '무진동', '']]
        .filter(function (x) { return x[0] >= req.from && x[0] <= req.to && (!gq || [x[1], x[2], x[3], x[6], x[7], x[9]].join('|').replace(/\s/g, '').indexOf(gq) !== -1); })
        .map(function (x) { var o = { date: x[0], cust: x[1], src: x[2], dst: x[3], kg: x[4], car: x[6], driver: x[7], phone: x[8], note: x[9], msg: x[10] }; if (gm) o.amount = x[5]; return o; });
      return { rows: gr, more: false, money: gm, last: gd + ' 23:00', lastDate: gd };
    }
    if (/^offer\./.test(req.action)) return demoOfrStaff(me, req);
    if (/^search\.drv/.test(req.action)) { // 배차검색 기사 메모(024 · core.js sdMemo 등과 같은 응답): 오늘 전화완료·기사 비고
      needPerm(me, 'search');
      var sdf = load(); if (sdf) { store.drvMemo = sdf.drvMemo || {}; store.drvCalls = sdf.drvCalls || []; } // 다른 창에서 누른 것도 보이게
      var sdd = today().slice(0, 10), sdk = function (k) { return String(k == null ? '' : k).replace(/\s+/g, '').slice(0, 60); }, sdm = store.drvMemo || (store.drvMemo = {}), sdc = store.drvCalls || (store.drvCalls = []);
      var sdLive = function (k) { return sdc.filter(function (x) { return x.key === k && x.date === sdd && !x.undoneAt; }).pop(); };
      if (req.action === 'search.drvMemo') {
        var sn = {}, sc = {}; (req.keys || []).map(sdk).forEach(function (k) { if (sdm[k] && sdm[k].note) sn[k] = { note: sdm[k].note, by: sdm[k].by, at: sdm[k].at }; var c = sdLive(k); if (c) sc[k] = { at: c.at.slice(11, 16), by: c.by }; });
        return { notes: sn, calls: sc, today: sdd };
      }
      var sk = sdk(req.key); if (!sk) fail('기사를 찾을 수 없어요.');
      if (req.action === 'search.drvCall') {
        if (req.undo) { sdc.forEach(function (x) { if (x.key === sk && x.date === sdd && !x.undoneAt) { x.undoneAt = today(); x.undoneBy = me.name; } }); save(); return { key: sk, call: null, today: sdd }; }
        var had = sdLive(sk); if (!had) { had = { key: sk, date: sdd, at: today(), by: me.name, name: String(req.name || '') }; sdc.push(had); save(); }
        return { key: sk, call: { at: had.at.slice(11, 16), by: had.by }, today: sdd };
      }
      if (req.action === 'search.drvNote') {
        var nt = String(req.note == null ? '' : req.note).trim().slice(0, 500);
        sdm[sk] = { note: nt, by: me.name, at: today(), name: String(req.name || ''), car: String(req.car || ''), phone: String(req.phone || '') }; save();
        return { key: sk, note: nt ? { note: nt, by: me.name, at: today() } : null };
      }
    }
    switch (req.action) {
      case 'work.list': case 'work.stamp': case 'work.op': var wf = load(); if (wf) { store.work = wf.work || []; store.workStamp = wf.workStamp || {}; } // 다른 창(폰 대신)에서 적은 것도 보이게
        if (req.action === 'work.op') return workOp(me, req);
        if (req.action === 'work.list') return workList(me, req);
        return { stamp: (store.workStamp || {})[workWho(me, req.uid)] || '' };
      case 'analysis.index':
        anLog.unshift({ at: today(), id: me.id, name: me.name, n: anIndex.length });
        return { index: anIndex.slice(), mapping: anMap.slice(), businesses: ['조일물류', '명일로지스', '조일로지스'], rules: JSON.parse(JSON.stringify(anRules)), notes: notesSorted() };
      case 'analysis.load':
        var dd = {}; (req.keys || []).forEach(function (k) { if (anData[k]) dd[k] = anData[k]; }); return { data: dd };
      case 'me': return { user: me, settings: pubSettings() };
      case 'logout': delete sessions[req.token]; saveSessions(); return {};
      case 'changePassword':
        var cu = user(me.id);
        if (cu.pw !== req.current) fail('현재 비밀번호가 올바르지 않습니다.');
        if (String(req.next || '').length < 8 || !/[A-Za-z]/.test(req.next) || !/[0-9]/.test(req.next)) fail('비밀번호는 영문과 숫자를 포함해 8자 이상이어야 합니다.');
        cu.pw = req.next; cu.mustChange = false; save(); return {};
      case 'publicSettings': return { settings: pubSettings() };
      case 'info.diesel': return { now: diesel(), rows: dieselRows.map(function (r) { return [r[0], r[1]]; }) };
      case 'info.news':
        var ago = function (h) { return Date.now() - h * 3600000; };
        return { at: today(), failed: 0, keywords: { include: ['화물연대', '안전운임', '경유 가격', '항만 파업'], exclude: ['교통사고'], watch: ['쿠팡'] }, items: [
          { title: '[데모] 화물연대, 다음 달 총파업 예고…운송 차질 우려', source: '데모뉴스', at: ago(2), link: 'https://news.google.com/', kws: ['화물연대'], watch: false },
          { title: '[데모] 안전운임제 재도입 법안 국회 상임위 통과', source: '데모일보', at: ago(5), link: 'https://news.google.com/', kws: ['안전운임', '화물연대'], watch: false },
          { title: '[데모] 경유 가격 3주 연속 상승…리터당 1,500원 넘어', source: '데모경제', at: ago(9), link: 'https://news.google.com/', kws: ['경유 가격'], watch: false },
          { title: '[데모] 쿠팡, 충청권 새 물류센터 착공', source: '데모산업', at: ago(20), link: 'https://news.google.com/', kws: ['쿠팡'], watch: true },
          { title: '[데모] 부산항 컨테이너 부두 노조 부분 파업', source: '데모항만', at: ago(30), link: 'https://news.google.com/', kws: ['항만 파업'], watch: false }
        ] };
      case 'stock.quotes':
        var SK = { '005930': ['삼성전자', 71000], '000660': ['SK하이닉스', 185000], '086280': ['현대글로비스', 112000], '000120': ['CJ대한통운', 92000], '028260': ['삼성물산', 128000], 'AAPL.O': ['애플', 227.48], 'TSLA.O': ['테슬라', 248.5] };
        var t = Math.floor(Date.now() / 60000);
        return { at: today() + ':00', quotes: (req.codes || []).slice(0, 5).map(function (c, i) {
          var b = SK[c] || ['종목' + c, 50000], fx = !/^\d{6}$/.test(c), r = Math.round((Math.sin(t / 7 + i) * 2.2) * 100) / 100, p = b[1] * (1 + r / 100);
          return { code: c, name: b[0], foreign: fx, sym: fx ? '$' : '', cur: fx ? 'USD' : 'KRW', price: fx ? Math.round(p * 100) / 100 : Math.round(p / 50) * 50, diff: fx ? Math.round(b[1] * r) / 100 : Math.round(b[1] * r / 100 / 50) * 50, rate: r,
            open: b[1], high: fx ? Math.round(b[1] * 102) / 100 : Math.round(b[1] * 1.02), low: fx ? Math.round(b[1] * 98) / 100 : Math.round(b[1] * 0.98), volume: 1234567, market: 'OPEN' }; }) };
      case 'stock.search':
        var all = [['005930', '삼성전자', '코스피', '005930'], ['028260', '삼성물산', '코스피', '028260'], ['000660', 'SK하이닉스', '코스피', '000660'], ['086280', '현대글로비스', '코스피', '086280'], ['000120', 'CJ대한통운', '코스피', '000120'], ['AAPL.O', '애플', '나스닥 · 미국', 'AAPL'], ['TSLA.O', '테슬라', '나스닥 · 미국', 'TSLA']];
        var qq = String(req.q || '').trim().toUpperCase(); return { items: all.filter(function (x) { return qq && (x[0] === qq || x[3] === qq || x[1].indexOf(qq) !== -1); }).map(function (x) { return { code: x[0], name: x[1], market: x[2], ticker: x[3], foreign: !/^\d{6}$/.test(x[0]) }; }) };
      case 'stock.chart':
        var base = /^\d{6}$/.test(req.code) ? 70000 : 220, pts = [], d0 = new Date(); for (var di = 69; di >= 0; di--) { var dd = new Date(d0.getTime() - di * 86400000); if (dd.getDay() === 0 || dd.getDay() === 6) continue; base *= 1 + Math.sin(di / 5) * 0.01; pts.push({ d: dd.toISOString().slice(0, 10), c: base > 1000 ? Math.round(base / 50) * 50 : Math.round(base * 100) / 100 }); }
        return { code: req.code, points: pts };
      case 'info.weather':
        var dd = function (k) { var d = new Date(); d.setDate(d.getDate() + k); return d.toISOString().slice(0, 10); };
        var mk = function (name, city, c, tmp, snow, rain) { return { name: name, city: city, now: { temp: tmp, code: c, wind: 10 }, days: [0, 1, 2].map(function (k) { return { date: dd(k), code: k ? 3 : c, max: tmp + 4 - k, min: tmp - 6 + k, pop: k ? 20 : (rain || snow ? 80 : 10), rain: k ? 0 : rain, snow: k ? 0 : snow, wind: 15 }; }) }; };
        return { at: today(), regions: [mk('경기도', '수원', 2, 14, 0, 0), mk('충청도', '대전', 61, 13, 0, 14), mk('전라도', '광주', 0, 17, 0, 0), mk('강원도', '강릉', 71, 3, 4, 0), mk('경상도', '대구', 1, 16, 0, 0)] };
      case 'dieselPrice': return diesel();
      case 'quote':
        var one = quoteMany([{ origin: req.origin, dest: req.dest }], req).items[0];
        if (one.error) fail(one.error);
        var rid = 'R' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        addLog(me, one.result.origin.address, one.result.dest.address, one.result.distanceKm, '', rid, '단건', 1);
        var qo = quoteMany([{ origin: req.origin, dest: req.dest }], req);
        addSnap(rid, snapMeta(me, '단건', 1, qo), [{ no: 1, origin: req.origin, dest: req.dest, result: one.result }]);
        return { result: one.result, recordId: rid };
      case 'quoteBatch':
        if (!req.pairs || !req.pairs.length) fail('계산할 경로가 없습니다.');
        if (Number(req.batch && req.batch.count) > Number(s.batch.maxRows)) fail('대량 계산은 최대 ' + s.batch.maxRows + '건까지입니다.');
        var out = quoteMany(req.pairs, req);
        var bt = req.batch || {};
        if (Number(bt.index) === 0) addLog(me, req.pairs[0].origin, '하차지 ' + bt.count + '곳', '', '대량 ' + bt.count + '건', bt.id, '대량', bt.count);
        if (bt.id) addSnap(bt.id, snapMeta(me, '대량', bt.count, out), req.pairs.map(function (p, i) { return { no: p.no || i + 1, origin: p.origin, dest: p.dest, result: out.items[i].result || null, error: out.items[i].error || null }; }));
        out.recordId = bt.id || null;
        return out;
      case 'history.list':
        var since = Number(req.days) ? Date.now() - Number(req.days) * 86400000 : 0;
        var who = me.role === 'admin' ? String(req.userId || '') : me.id;
        var logs = store.logs.filter(function (l) {
          if (since && Date.parse(l.at.replace(' ', 'T')) < since) return false;
          if (who && l.id !== who) return false;
          if (req.type && (l.type || '단건') !== req.type) return false;
          if (req.q && (l.from + ' ' + l.to + ' ' + l.name + ' ' + l.id).indexOf(req.q) === -1) return false;
          return true;
        }).map(function (l) { var o = JSON.parse(JSON.stringify(l)); o.hasSnapshot = !!(l.recordId && store.snaps[l.recordId]); return o; });
        var hr = { logs: logs };
        if (me.role === 'admin') hr.users = store.users.map(function (u) { return { id: u.id, name: u.name }; });
        return hr;
      case 'history.get':
        var lg = findLog(req.recordId); if (!lg) fail('기록을 찾을 수 없습니다.');
        if (me.role !== 'admin' && lg.id !== me.id) fail('본인 기록만 볼 수 있습니다.');
        var sn = readSnap(lg.recordId); if (!sn) fail('보관 기간이 지나 상세 내용이 삭제된 기록입니다.');
        return { log: lg, meta: sn.meta, items: sn.items };
      case 'quotes.save':
        var sl = findLog(req.recordId); if (!sl) fail('저장할 조회 기록을 찾을 수 없습니다.');
        if (me.role !== 'admin' && sl.id !== me.id) fail('본인 조회만 저장할 수 있습니다.');
        var ss = readSnap(sl.recordId); if (!ss) fail('보관 기간이 지나 저장할 수 없는 기록입니다.');
        var f = quoteFields(req), first = ss.items[0] || {}, isB = ss.meta.type === '대량';
        var nq = { id: 'E' + Date.now().toString(36), savedAt: today(), userId: me.id, userName: me.name, name: f.name, client: f.client, memo: f.memo, status: f.status,
          type: ss.meta.type, count: ss.items.length, from: isB ? first.origin : (first.result ? first.result.origin.address : first.origin),
          to: isB ? '하차지 ' + ss.items.length + '곳' : (first.result ? first.result.dest.address : first.dest), recordId: sl.recordId, queriedAt: sl.at, updatedAt: today(), data: ss };
        nq.adj = req.adj || null; nq.adjLog = [{ at: today(), by: me.name, note: '견적 저장' + (req.adj ? ' (조정 포함: ' + (req.adjNote || '') + ')' : '') }];
        store.quotes.push(nq); save();
        return { quote: publicQuote(nq) };
      case 'quotes.list':
        return { quotes: store.quotes.filter(function (q) { return me.role === 'admin' || q.userId === me.id; }).map(publicQuote).reverse() };
      case 'quotes.get':
        var gq = quoteOf(me, req.id);
        var gm = JSON.parse(JSON.stringify(gq.data.meta)); if (gm.ver && store.versions && store.versions[gm.ver]) gm.verAt = store.versions[gm.ver].at;
        return { quote: publicQuote(gq), meta: gm, items: gq.data.items, adj: gq.adj || null, adjLog: gq.adjLog || [] };
      case 'quotes.addRoutes':
        var aq = quoteOf(me, req.id), am = aq.data.meta;
        var vv = am.ver && store.versions && store.versions[am.ver];
        var used = null; aq.data.items.some(function (x) { if (x.result && x.result.specials) { used = x.result.specials; return true; } return false; });
        var ao = quoteMany(req.pairs || [], { baseTon: am.baseTon, dieselMode: 'manual', dieselPrice: am.diesel && am.diesel.price, specialsResolved: used || [], tariff: am.tariff && am.tariff.id }, vv || null);
        var mx = aq.data.items.reduce(function (m, x) { return Math.max(m, x.no); }, 0), addedNos = [], failedA = [];
        ao.items.forEach(function (it, i) {
          if (it.error) failedA.push({ origin: req.pairs[i].origin, dest: req.pairs[i].dest, error: it.error });
          else { aq.data.items.push({ no: ++mx, origin: req.pairs[i].origin, dest: req.pairs[i].dest, result: it.result, added: { at: today(), by: me.name } }); addedNos.push(mx); }
        });
        if (addedNos.length) { am.type = '대량'; am.count = aq.data.items.length; aq.type = '대량'; aq.count = am.count; aq.to = '하차지 ' + am.count + '곳'; (aq.adjLog = aq.adjLog || []).push({ at: today(), by: me.name, note: '구간 ' + addedNos.length + '건 추가' }); save(); }
        var ar = handle({ action: 'quotes.get', token: req.token, id: req.id }); ar.added = addedNos; ar.failed = failedA; ar.usedVersion = vv ? am.ver : null;
        return ar;
      case 'quotes.update':
        var uq = quoteOf(me, req.id), uf = quoteFields(Object.assign({}, uq, req.patch || {}));
        if (req.patch && req.patch.hasOwnProperty('link')) {
          if (req.patch.link && !req.patch.link.cust) fail('연결할 매출처를 고르세요.');
          uq.link = req.patch.link || null;
        }
        if (req.patch && req.patch.hasOwnProperty('adj')) { uq.adj = req.patch.adj || null; (uq.adjLog = uq.adjLog || []).push({ at: today(), by: me.name, note: req.patch.adjNote || '금액 조정' }); }
        uq.name = uf.name; uq.client = uf.client; uq.memo = uf.memo; uq.status = uf.status; uq.updatedAt = today(); save();
        return { quote: publicQuote(uq) };
      case 'diesel.recent': return { now: diesel(), rows: dieselRows.slice(-60).map(function (r) { return [r[0], r[1]]; }) };
      case 'rates.list':
        var by = {}; (store.rates || []).forEach(function (r) { var x = by[r[0]] || (by[r[0]] = { cust: r[0], count: 0, updated: r[8], by: r[7] }); x.count++; });
        Object.keys(store.custSp || {}).forEach(function (c) { (by[c] || (by[c] = { cust: c, count: 0, updated: '', by: '' })).hasSpecial = true; });
        return { custs: Object.keys(by).sort().map(function (k) { return by[k]; }) };
      case 'rates.get':
        return { cust: req.cust, rows: (store.rates || []).filter(function (r) { return r[0] === req.cust; }).map(function (r) { return r.slice(1, 7); }), specials: (store.custSp || {})[req.cust] || {} };
      case 'rates.upload':
        var rc = String(req.cust || '').trim(); if (!rc) fail('업체 이름을 입력하세요.');
        var tnames = s.tons.map(function (t) { return t.name; });
        var nr = (req.rows || []).map(function (r, i) { if (tnames.indexOf(r[2]) === -1) fail((i + 1) + '번째 줄: 톤수 "' + r[2] + '"를 알 수 없습니다.'); return [rc, r[0], r[1], r[2], Number(r[3]), r[4] || '', r[5] || '', me.name, today()]; });
        if (!nr.length) fail('올릴 단가가 없습니다.');
        store.rates = (store.rates || []).filter(function (r) { return req.mode === 'append' || r[0] !== rc; }).concat(nr);
        if (req.specials) { store.custSp = store.custSp || {}; store.custSp[rc] = req.specials; }
        save(); return { count: nr.length };
      case 'rates.saveSpecials':
        store.custSp = store.custSp || {}; if (Object.keys(req.specials || {}).length) store.custSp[req.cust] = req.specials; else delete store.custSp[req.cust]; save();
        return { specials: req.specials || {} };
      case 'cal.all': return calAll();
      case 'cal.eventSave':
        var ce = req.event || {}; if (!String(ce.title || '').trim()) fail('일정 제목을 입력하세요.');
        var cv = { start: ce.start, end: ce.end || ce.start, title: String(ce.title).trim(), memo: ce.memo || '', private: !!ce.private };
        if (req.id) Object.assign(calFind('events', req.id), cv); else store.cal.events.push(Object.assign({ id: calId('C'), ownerId: me.id, owner: me.name, at: today() }, cv));
        save(); return calAll();
      case 'cal.eventDelete': store.cal.events = store.cal.events.filter(function (x) { return x.id !== req.id; }); save(); return calAll();
      case 'cal.taskSave':
        var ct = req.task || {}; if (!String(ct.title || '').trim()) fail('할 일을 입력하세요.');
        var tv = { cust: ct.cust || '', title: String(ct.title).trim(), rule: ct.rule || { type: 'once' }, adjust: ct.adjust || 'prev', assigneeId: ct.assigneeId || '', assignee: ct.assignee || '', memo: ct.memo || '', active: ct.active !== false, start: ct.start || '' };
        if (req.id) Object.assign(calFind('tasks', req.id), tv); else store.cal.tasks.push(Object.assign({ id: calId('T'), by: me.name, at: today() }, tv));
        save(); return calAll();
      case 'cal.taskDelete': store.cal.tasks = store.cal.tasks.filter(function (x) { return x.id !== req.id; }); save(); return calAll();
      case 'cal.taskDone':
        store.cal.done = store.cal.done.filter(function (x) { return !(x.taskId === req.id && x.date === req.date); });
        if (!req.undo) store.cal.done.push({ taskId: req.id, date: req.date, at: today(), by: me.name, memo: '' });
        save(); return calAll();
      case 'cal.leaveSave':
        var cl = req.leave || {}, lu = calUsers().filter(function (u) { return u.id === (cl.userId || me.id); })[0] || { id: me.id, name: me.name };
        var lv = Object.assign({ userId: lu.id, name: lu.name }, demoLeave(cl));
        if (lv.end < lv.start) fail('종료일이 시작일보다 빠릅니다.');
        if (req.id) Object.assign(calFind('leaves', req.id), lv); else store.cal.leaves.push(Object.assign({ id: calId('L'), by: me.name, at: today() }, lv));
        save(); return calAll();
      case 'cal.leaveDelete': store.cal.leaves = store.cal.leaves.filter(function (x) { return x.id !== req.id; }); save(); return calAll();
      case 'staff.list': if (me.role !== 'admin') fail('관리자만 할 수 있습니다.'); return { staff: calStore().staff.map(function (x) { return Object.assign({ biz: '', dept: '', team: '', email: '', account: '', active: true, weekly: false }, x); }), accounts: store.users.map(function (u) { return { id: u.id, name: u.name, active: u.active }; }) };
      case 'staff.save':
        if (me.role !== 'admin') fail('관리자만 할 수 있습니다.');
        var seenN = {};
        calStore().staff = (req.staff || []).filter(function (x) { return String(x.name || '').trim(); }).map(function (x) {
          var nm2 = String(x.name).trim(); if (seenN[nm2]) fail('"' + nm2 + '" 이름이 두 번 있어요.'); seenN[nm2] = 1;
          if (x.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.email)) fail(nm2 + ' 메일 주소를 확인하세요.');
          return { id: x.id || calId('S'), name: nm2, biz: x.biz || '', dept: x.dept || '', team: String(x.team || '').trim().slice(0, 30), email: x.email || '', account: x.account || '', active: x.active !== false, weekly: !!x.weekly && !!x.email };
        });
        save(); return { staff: calStore().staff };
      case 'dispatch.day':
        var dc = String(req.cust || ''), dd = String(req.date || ''), dday = {};
        wk('dispOrd').forEach(function (o) { if (o.cust === dc) dday[o.date] = (dday[o.date] || 0) + 1; });
        return demoScrub({ orders: wk('dispOrd').filter(function (o) { return o.cust === dc && o.date === dd; }).sort(function (a, b) { return a.seq - b.seq; }), trucks: demoJoinMark(dc, wk('dispTrk').filter(function (t) { return t.cust === dc && t.date === dd; }).map(function (t) { return Object.assign({ join: '', src: '' }, t); })), days: dday, receipts: wk('rcpt').filter(function (x) { return x.cust === dc && x.date === dd; }) }, me);
      case 'dispatch.month':
        return demoScrub({ orders: wk('dispOrd').filter(function (o) { return o.cust === req.cust && o.date.slice(0, 7) === req.ym; }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq; }), trucks: demoJoinMark(req.cust, wk('dispTrk').filter(function (t) { return t.cust === req.cust && t.date.slice(0, 7) === req.ym; }).map(function (t) { return Object.assign({ join: '', src: '' }, t); })) }, me);
      case 'dispatch.dayAll': case 'dispatch.monthAll':
        var dmk = {}; (req.keys || []).forEach(function (k) { dmk[k] = handle(Object.assign({}, req, { action: req.action === 'dispatch.dayAll' ? 'dispatch.day' : 'dispatch.month', cust: k })); }); return { byKey: dmk };
      case 'dispatch.tabs': return { tabs: demoTabs(req.cust) };
      case 'dispatch.tabsSave':
        var dold = handle({ action: 'dispatch.tabs', cust: req.cust, token: req.token }).tabs, dnm = {}, dlist = (req.tabs || []).map(function (t) { var nm = String(t.name || '').trim(); if (!nm) fail('탭 이름을 넣으세요.'); if (dnm[nm]) fail('"' + nm + '" 탭이 두 개예요.'); dnm[nm] = 1; return { name: nm, suf: t.suf != null && dold.some(function (o) { return o.suf === t.suf; }) ? t.suf : '/' + nm, prefix: String(t.prefix || '').trim(), hidden: !!t.hidden }; });
        if (!dlist.some(function (t) { return !t.hidden; })) fail('보이는 탭이 하나는 있어야 해요.');
        dold.forEach(function (o) { if (!dlist.some(function (t) { return t.suf === o.suf; })) dlist.push(Object.assign({}, o, { hidden: true })); });
        store.dispTabs = store.dispTabs || {}; store.dispTabs[req.cust] = dlist; save(); return { tabs: dlist };
      case 'dispatch.import':
        var dh = {}, dmax = {}, dres = { added: 0, skipped: 0, dates: {} }, dnow = today();
        var dkn = function (k) { var p = String(k || '').split('|'); if (p.length === 8) p.splice(1, 1); return p.join('|'); };
        wk('dispOrd').forEach(function (o) { if (o.cust !== req.cust) return; dh[dkn(o.key)] = 1; dmax[o.date] = Math.max(dmax[o.date] || 0, o.seq); });
        (req.rows || []).forEach(function (x, i) { if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date)) fail('날짜 형식은 YYYY-MM-DD 입니다: ' + x.date); if (dh[dkn(x.key)]) { dres.skipped++; return; } dh[dkn(x.key)] = 1; dmax[x.date] = (dmax[x.date] || 0) + 1; dres.dates[x.date] = (dres.dates[x.date] || 0) + 1; dres.added++;
          wk('dispOrd').push({ id: calId('D') + i, cust: req.cust, date: x.date, key: x.key, d: x.d, truck: '', seq: dmax[x.date], by: me.name, at: dnow }); });
        save(); return dres;
      case 'dispatch.events': return { events: wk('drvEv').filter(function (x) { return x.cust === req.cust && x.date === req.date && !x.undone; }).map(function (x) { return { id: x.id, no: x.no, kind: x.kind, stop: x.stop, fc: x.fc, at: x.at, lat: x.lat, lng: x.lng }; }) };
      case 'dispatch.stamp':
        var dst = store.dstamp || {}, dso = {}; (req.keys || []).forEach(function (k) { dso[k] = dst[k + '|' + req.date] || 0; }); return { stamps: dso };
      case 'dispatch.save':
        var dpset = req.patch ? req.trucks : null, dhb = demoTrkSnap(req.cust, req.date); // 변경 이력: 저장 전 호차 (서버는 DB 트리거)
        if (req.patch) { // 화면이 바뀐 칸만 보냄 → 지금 저장된 호차와 합쳐서 전체 목록으로 (서버 dispMerge_와 같은 규칙)
          var pl = wk('dispTrk').filter(function (t) { return t.cust === req.cust && t.date === req.date; }).map(function (t) { return Object.assign({}, t); }), pu = [];
          var pTok = function (k) { return k ? pl.filter(function (t) { return t.token === k; })[0] : null; }, pNo = function (n) { return pl.filter(function (t) { return t.no === n && pu.indexOf(t) === -1; })[0]; };
          (req.drop || []).forEach(function (d) { var x = pTok(d.token) || (d.token ? null : pNo(Number(d.no))); if (x) pl.splice(pl.indexOf(x), 1); });
          (req.trucks || []).slice().sort(function (a, b) { return (a.token ? 0 : 1) - (b.token ? 0 : 1); }).forEach(function (p) {
            var x = pTok(p.token) || pNo(Number(p.from != null ? p.from : p.no)); if (!x) { x = { no: Number(p.no), token: '' }; pl.push(x); }
            pu.push(x); x.no = Number(p.no); Object.keys(p.set || {}).forEach(function (k) { x[k] = p.set[k]; });
          });
          req = Object.assign({}, req, { patch: 0, trucks: pl });
        }
        var dw = {}; if (me.role !== 'partner') (req.orders || []).forEach(function (o) { dw[o.id] = o; });
        wk('dispOrd').forEach(function (o) { var w = dw[o.id]; if (w && o.cust === req.cust && o.date === req.date) { o.truck = w.truck === '' || w.truck == null ? '' : Number(w.truck); o.seq = Number(w.seq) || 0; } });
        var dtok = {}; wk('dispTrk').forEach(function (t) { if (t.cust === req.cust && t.date === req.date && t.token) dtok[t.no] = t.token; });
        var dold = {}; wk('dispTrk').forEach(function (t) { if (t.cust === req.cust && t.date === req.date) dold[t.no] = t; });
        var dcost = me.perms.indexOf('analysis') !== -1, dmoney = function (v) { var n = Math.round(Number(String(v == null ? '' : v).replace(/[^0-9.-]/g, ''))); return isFinite(n) && n > 0 ? n : 0; };
        var dbt = {}; Object.keys(dold).forEach(function (n) { if (dold[n].token) dbt[dold[n].token] = dold[n]; }); var dcl = {}; (req.trucks || []).forEach(function (t) { if (t.token && dbt[t.token]) dcl[t.token] = 1; });
        var dtr = req.trucks || []; if (me.role === 'partner') { var dg = {}; dtr.forEach(function (t) { dg[Number(t.no)] = t; }); dtr = Object.keys(dold).map(function (n) { var o = dold[n], g = dg[n] || {}; return Object.assign({}, o, ['car', 'driver', 'phone', 'time', 'ton', 'status'].reduce(function (a, k) { if (g[k] != null && !(k === 'status' && (g[k] === '정보넘김' || g[k] === '조일배차') && o.status !== g[k])) a[k] = g[k]; return a; }, {})); }); }
        store.dispTrk = wk('dispTrk').filter(function (t) { return !(t.cust === req.cust && t.date === req.date); }).concat(dtr.map(function (t) { var no = Number(t.no), mine = t.token && dbt[t.token], o = mine || dold[no] || {}, tk = mine ? t.token : dtok[no] && !dcl[dtok[no]] ? dtok[no] : ''; if (tk) dcl[tk] = 1; return { cust: req.cust, date: req.date, no: no, car: t.car || '', driver: t.driver || '', phone: t.phone || '', time: t.time || '', ton: t.ton || '', memo: t.memo || '', status: ['배차완료', '정보넘김', '회차', '정보변경', '조일배차'].indexOf(t.status === '차량변경' ? '정보변경' : t.status) !== -1 ? (t.status === '차량변경' ? '정보변경' : t.status) : '', retCost: dcost ? dmoney(t.retCost) : (o.retCost || 0), wait: dcost ? dmoney(t.wait) : (o.wait || 0), support: dcost ? dmoney(t.support) : (o.support || 0), join: (function (j) { j = String(j || ''); return /^[0-9a-f]{20}$/.test(j) && j !== tk ? j : ''; })(t.join !== undefined ? t.join : o.join), rev: dcost && t.rev !== undefined ? (t.rev === '' || t.rev == null ? null : dmoney(t.rev)) : (o.rev == null ? null : o.rev), cost: dcost && t.cost !== undefined ? (t.cost === '' || t.cost == null ? null : dmoney(t.cost)) : (o.cost == null ? null : o.cost), src: String(me.role !== 'partner' && t.src !== undefined ? t.src == null ? '' : t.src : o.src || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 100), token: tk || (Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2) + '00000000000000000000').slice(0, 20) }; }));
        (req.trucks || []).forEach(function (t) { var car = String(t.car || '').trim(), dr = String(t.driver || '').trim(), ph = String(t.phone || '').trim(); if (!car && !(dr && ph)) return; var k = dKey(car, dr, ph), x = wk('drivers').filter(function (v) { return dKey(v.car, v.driver, v.phone) === k; })[0];
          if (!x) { wk('drivers').push({ id: calId('V'), car: car, driver: dr, phone: ph, ton: String(t.ton || '').trim(), memo: '', pin: false, n: 1, last: req.date, org: me.role === 'partner' ? me.name : '' }); return; }
          if (dr) x.driver = dr; if (ph) x.phone = ph; if (t.ton) x.ton = String(t.ton).trim(); if (x.last !== req.date) { x.n++; if (req.date > x.last) x.last = req.date; } });
        // 합차: 바뀐 차량정보·상태를 묶인 다른 탭 호차에도 (서버 dispJoinSync_와 같음)
        (dpset || []).forEach(function (p) { var me0 = p.token && wk('dispTrk').filter(function (t) { return t.cust === req.cust && t.date === req.date && t.token === p.token; })[0]; if (!me0) return;
          demoJoinGroup(me0).forEach(function (x) { if (x.cust === req.cust) return; var ch = 0; ['car', 'driver', 'phone', 'time', 'ton', 'status'].forEach(function (k) { if (p.set && p.set[k] !== undefined && x[k] !== me0[k]) { x[k] = me0[k]; ch = 1; } }); if (ch) (store.dstamp || (store.dstamp = {}))[x.cust + '|' + x.date] = Date.now() + 1; }); });
        demoAudit(req.cust, req.date, dhb, me); save(); var dsv = handle(Object.assign({}, req, { action: 'dispatch.day' })); dsv.stamp = (store.dstamp || {})[req.cust + '|' + req.date] || 0; dsv.drivers = handle({ action: 'drivers.list', token: req.token }).drivers; return dsv;
      case 'drivers.list': return { drivers: wk('drivers').slice().sort(function (a, b) { return (b.pin - a.pin) || (b.n - a.n) || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0); }) };
      case 'drivers.save':
        var dv = req.driver || {}; if (!String(dv.car || '').trim() && !String(dv.driver || '').trim()) fail('차량정보나 운전원을 넣으세요.');
        if (wk('drivers').some(function (v) { return v.id !== req.id && dKey(v.car, v.driver, v.phone) === dKey(dv.car, dv.driver, dv.phone); })) fail('같은 기사가 이미 있어요.');
        var dvals = { car: String(dv.car || '').trim(), driver: String(dv.driver || '').trim(), phone: String(dv.phone || '').trim(), ton: String(dv.ton || '').trim(), memo: String(dv.memo || '').trim(), pin: !!dv.pin }; if (dv.birth !== undefined) dvals.birth = String(dv.birth || '').trim(); if (dv.org !== undefined) dvals.org = String(dv.org || '').trim(); else if (!req.id && me.role === 'partner') dvals.org = me.name; if (dv.black !== undefined) dvals.black = !!dv.black;
        if (req.id) Object.assign(wk('drivers').filter(function (v) { return v.id === req.id; })[0] || fail('기사를 찾을 수 없어요.'), dvals); else wk('drivers').push(Object.assign({ id: calId('V'), n: 0, last: '' }, dvals));
        save(); return handle({ action: 'drivers.list', token: req.token });
      case 'drivers.bulk':
        var bl = (req.rows || []).filter(function (x) { return x && (String(x.car || '').trim() || String(x.driver || '').trim()); }), badd = 0, bup = 0, bseen = {}; if (!bl.length) fail('올릴 기사가 없어요.');
        bl.forEach(function (x) { var k = dKey(x.car, x.driver, x.phone); if (bseen[k]) return; bseen[k] = 1; var v = { car: String(x.car || '').trim(), driver: String(x.driver || '').trim(), phone: String(x.phone || '').trim(), ton: String(x.ton || '').trim(), org: String(x.org || '').trim(), birth: String(x.birth || '').trim(), black: dBlack(x.black), memo: String(x.memo || '').trim() }, o = wk('drivers').filter(function (d) { return dKey(d.car, d.driver, d.phone) === k; })[0];
          if (o) { Object.assign(o, v); bup++; } else { wk('drivers').push(Object.assign({ id: calId('V'), n: 0, last: '', pin: false }, v)); badd++; } });
        save(); var bres = handle({ action: 'drivers.list', token: req.token }); bres.added = badd; bres.updated = bup; return bres;
      case 'drivers.delete': store.drivers = wk('drivers').filter(function (v) { return v.id !== req.id; }); save(); return handle({ action: 'drivers.list', token: req.token });
      case 'dispatch.editOrder':
        var eo = wk('dispOrd').filter(function (o) { return o.id === req.id && o.cust === req.cust && o.date === req.date; })[0] || fail('오더를 찾을 수 없어요.');
        ['bundle', 'kg', 'item', 'fc', 'addr', 'hours', 'dock', 'm1', 'm2', 'm3', 'rsv', 'rsvCode', 'drop'].forEach(function (k) { if ((req.patch || {}).hasOwnProperty(k)) eo.d[k] = String(req.patch[k] == null ? '' : req.patch[k]).trim().slice(0, k === 'drop' ? 2000 : 300); }); if (eo.d.drop === '') delete eo.d.drop; if (!eo.d.fc) fail('센터명은 비울 수 없어요.');
        var eoc = {}; Object.keys(req.patch || {}).forEach(function (k) { eoc['d.' + k] = ['', String(req.patch[k])]; }); wk('audit').unshift({ id: Date.now(), at: today() + ' ' + new Date().toTimeString().slice(0, 8), who: me.name, tbl: 'order', op: 'edit', cust: req.cust, date: req.date, ref: eo.id, no: eo.truck === '' ? null : eo.truck, chg: eoc }); save(); return { ok: true };
      case 'dispatch.search': // 서버 dispSearch 와 같은 결과 모양 (금액 없음 · 협력사는 자기 탭만)
        var sq = String(req.q || '').trim(), sl = sq.toLowerCase(), st2 = sq.replace(/\s/g, '').toLowerCase(), sdg = sq.replace(/[^0-9]/g, ''); if (st2.length < 2) fail('두 글자 이상 넣어 주세요.');
        var sin = function (k, d) { return (k === req.co || k.indexOf(req.co + '/') === 0) && (!req.from || d >= req.from) && (!req.to || d <= req.to) && (me.role !== 'partner' || (me.dispTabs || []).indexOf(k) !== -1); };
        var shit = {}, sadd = function (c, d, n) { shit[c + '|' + d + '|' + (n === '' || n == null ? '' : n)] = { cust: c, date: d, no: n === '' || n == null ? null : Number(n) }; };
        wk('dispTrk').forEach(function (t) { if (!sin(t.cust, t.date)) return; var tx = [t.car, String(t.car || '').replace(/\s/g, ''), t.driver].join(' ').toLowerCase(); if (tx.indexOf(sl) !== -1 || tx.indexOf(st2) !== -1 || (sdg.length >= 3 && String(t.phone || '').replace(/[^0-9]/g, '').indexOf(sdg) !== -1)) sadd(t.cust, t.date, t.no); });
        wk('dispOrd').forEach(function (o) { if (!sin(o.cust, o.date)) return; var vals = [o.key, o.noteIn, o.noteDrv].concat(Object.keys(o.d || {}).map(function (k) { return o.d[k]; })); if (vals.some(function (v) { return String(v == null ? '' : v).toLowerCase().indexOf(sl) !== -1; })) sadd(o.cust, o.date, o.truck); });
        var slist = Object.keys(shit).map(function (k) { return shit[k]; }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; }).slice(0, 400).map(function (h) {
          var t = wk('dispTrk').filter(function (x) { return x.cust === h.cust && x.date === h.date && x.no === h.no; })[0] || {}, os = wk('dispOrd').filter(function (o) { return o.cust === h.cust && o.date === h.date && (o.truck === '' || o.truck == null ? null : Number(o.truck)) === h.no; }), fcs = [];
          os.forEach(function (o) { if (o.d.fc && fcs.indexOf(o.d.fc) === -1) fcs.push(o.d.fc); });
          return { date: h.date, cust: h.cust, no: h.no, car: t.car || '', driver: t.driver || '', phone: t.phone || '', ton: t.ton || '', status: t.status || '', fcs: fcs, from: (os[0] && os[0].d.from) || '', bundle: os.reduce(function (a, o) { return a + (Number(String(o.d.bundle || '').replace(/[^0-9.]/g, '')) || 0); }, 0), kg: 0, n: os.length };
        });
        var sdm = {}, scm = {}; slist.forEach(function (x) { if (x.car || x.driver) { var dk = String(x.car).replace(/\s/g, '') + '|' + x.driver, d = sdm[dk] = sdm[dk] || { car: x.car, driver: x.driver, phone: x.phone, n: 0, last: '', first: x.date }; d.n++; if (x.date > d.last) d.last = x.date; if (x.date < d.first) d.first = x.date; }
          x.fcs.forEach(function (fc) { var c = scm[fc] = scm[fc] || { fc: fc, n: 0, last: '', first: x.date }; c.n++; if (x.date > c.last) c.last = x.date; if (x.date < c.first) c.first = x.date; }); });
        var sbn = function (a, b) { return b.n - a.n || (a.last < b.last ? 1 : -1); };
        return { list: slist, drivers: Object.keys(sdm).map(function (k) { return sdm[k]; }).sort(sbn), centers: Object.keys(scm).map(function (k) { return scm[k]; }).sort(sbn), more: false };
      case 'alerts.list': // 서버는 함수(urgent.js · 5분마다) · 데모는 부를 때 바로 계산: 오늘 차가 안 잡힌 호차의 상차 마감·출발 마감 (데모 이동시간 = 구간마다 1시간 × 1.2 · 앞 하차 30분)
        var ad = today().slice(0, 10), al = [], anow = window.__demoNow != null ? window.__demoNow : new Date().getHours() * 60 + new Date().getMinutes();
        var aend = demoDayEnd;
        var afm = function (v) { v = Math.max(0, Math.round(v)); return Math.floor(v / 60) + (v % 60 ? ':' + pad(v % 60) : '시'); };
        wk('dispTrk').forEach(function (t) {
          if (t.date !== ad || t.status === '회차' || !(!t.status || t.status === '배차전' || !String(t.car || '').trim())) return;
          if (me.role === 'partner' && (me.dispTabs || []).indexOf(t.cust) === -1) return;
          var rows = wk('dispOrd').filter(function (o) { return o.cust === t.cust && o.date === ad && o.truck === t.no; }).sort(function (a, b) { return a.seq - b.seq; }); if (!rows.length) return;
          var pl = wk('places').filter(function (x) { return x.name === rows[0].d.from; })[0], load = pl ? aend(pl.time) : null, cum = 0, dep = null, last = null;
          rows.forEach(function (o) { if (o.d.addr && o.d.addr === last) return; cum += (last ? 30 : 0) + 72; last = o.d.addr; var e = aend(o.d.hours); if (e != null && (!dep || e - cum < dep.at)) dep = { at: e - cum, fc: o.d.fc, end: e }; });
          var dl = load != null && (!dep || load <= dep.at) ? { load: 1, at: load } : dep; if (!dl || anow < dl.at - 60) return;
          var late = anow > dl.at, msg = t.no + '호차 ' + (dl.load ? (late ? '상차 마감 지남 (' + afm(dl.at) + ')' : '상차 마감 ' + afm(dl.at) + ' 임박') : (late ? '출발 마감 지남 (' + afm(dl.at) + ' · ' : afm(dl.at) + ' 전 출발해야 함 (') + dl.fc + ' ' + afm(dl.end) + '까지 하차)');
          al.push({ kind: 'urg', cust: t.cust, date: ad, n: 1, nos: String(t.no), msg: msg, lvl: late ? 'late' : 'soon', at: '' });
        });
        if (me.role === 'admin' || me.perms.indexOf('search') !== -1) { ofrSync(); wk('ofrAlerts').forEach(function (x) { if (!x.resolved) al.push({ kind: 'ofr', cust: '', date: ad, n: 1, nos: x.id, msg: x.msg, lvl: '', at: x.at }); }); }
        return { list: al };
      case 'dispatch.times': // 호차 칸 걸리는 시간 (서버 urgent.js times 와 같은 모양) · 데모 이동시간 = 구간마다 1시간 × 1.2 · 앞 하차 30분 · 처음 가는 조합은 fetch(버튼) 때만 '조회'
        if (me.role === 'partner') { (req.keys || []).forEach(function (k) { if ((me.dispTabs || []).indexOf(k) === -1) fail('볼 수 없는 탭이에요.'); }); req.fetch = 0; }
        var rk = store.routeKnown = store.routeKnown || {}, tf = 0, tl = [];
        (req.keys || []).forEach(function (key) {
          var tskip = {}; wk('dispTrk').forEach(function (t) { if (t.cust === key && t.date === req.date && (t.join || t.status === '회차')) tskip[t.no] = 1; });
          var tns = []; wk('dispOrd').forEach(function (o) { if (o.cust === key && o.date === req.date && o.truck !== '' && o.truck != null && tns.indexOf(Number(o.truck)) === -1 && !tskip[o.truck]) tns.push(Number(o.truck)); });
          tns.forEach(function (no) {
            var rows = wk('dispOrd').filter(function (o) { return o.cust === key && o.date === req.date && Number(o.truck) === no; }).sort(function (a, b) { return a.seq - b.seq; });
            var pl = wk('places').filter(function (x) { return x.name === rows[0].d.from; })[0], load = pl ? demoDayEnd(pl.time) : null, prev = pl ? pl.addr : '', cum = 0, dep = null, unk = 0, n = 0;
            rows.forEach(function (o) { var a = o.d.addr || ''; if (a && a === prev && n) return; var pk = prev + '\n' + a; if (!prev || !a) unk++; else if (!rk[pk] && req.fetch) { rk[pk] = 1; tf++; } if (prev && a && !rk[pk]) unk++; cum += (n ? 30 : 0) + 72; n++; prev = a; var e = demoDayEnd(o.d.hours); if (!unk && e != null && (!dep || e - cum < dep.at)) dep = { kind: 'dep', at: e - cum, stop: o.d.fc, stopEnd: e }; });
            var dl = load != null && (!dep || load <= dep.at) ? { kind: 'load', at: load } : dep;
            tl.push({ cust: key, no: no, min: unk ? null : cum, vias: Math.max(0, n - 1), unk: unk, dl: dl });
          });
        });
        if (tf) save();
        return { times: tl, fetched: tf };
      case 'admin.routes': return { routes: [{ from: '가상 평택시 1', to: '가상 화성시 1', min: 50, adj: 60, km: 40, at: today() }], x: 1.2 };
      case 'admin.routeRefetch': return { routes: [{ from: req.from, to: req.to, min: 50, adj: 60, km: 40, at: today() }], x: 1.2 };
      case 'dispatch.history':
        var hrefs = (req.ids || []).concat(req.tk ? [req.tk] : []), hcost = me.perms.indexOf('analysis') !== -1;
        return { list: wk('audit').filter(function (x) { return x.cust === req.cust && x.date === req.date && (x.tbl === 'truck' || x.tbl === 'order') && (!hrefs.length || hrefs.indexOf(x.ref) !== -1); }).map(function (x) { var c = Object.assign({}, x.chg); if (!hcost) ['rev', 'cost', 'ret_cost', 'wait', 'support'].forEach(function (k) { delete c[k]; }); return Object.assign({}, x, { chg: c }); }).filter(function (x) { return Object.keys(x.chg).length; }) };
      case 'dispatch.copyOrders':
        var cids = {}; (req.ids || []).forEach(function (x) { cids[x] = 1; });
        var csrc = wk('dispOrd').filter(function (o) { return cids[o.id] && o.cust === req.cust && o.date === req.date; }); if (!csrc.length) fail('복사할 오더를 찾을 수 없어요.');
        var cmax = 0; wk('dispOrd').forEach(function (o) { if (o.cust === req.cust && o.date === req.toDate) cmax = Math.max(cmax, o.seq); });
        csrc.forEach(function (o, i) { var nd = JSON.parse(JSON.stringify(o.d)); nd.date = req.toDate; nd.reFrom = req.date + ' ' + (o.truck === '' ? '' : o.truck + '호차'); wk('dispOrd').push({ id: calId('D') + i, cust: req.cust, date: req.toDate, key: o.key + '#재' + Date.now() + i, d: nd, truck: '', seq: cmax + i + 1, by: me.name, at: today() }); });
        save(); return { copied: csrc.length, toDate: req.toDate };
      case 'dispatch.moveOrders':
        if (req.toDate === req.date) fail('지금과 같은 날짜예요.');
        var mids = {}; (req.ids || []).forEach(function (x) { mids[x] = 1; });
        var msrc = wk('dispOrd').filter(function (o) { return mids[o.id] && o.cust === req.cust && o.date === req.date; }); if (!msrc.length) fail('옮길 오더를 찾을 수 없어요.');
        var mmax = 0, mno = 0, mtot = {}, mpk = {}, mmap = {};
        wk('dispOrd').forEach(function (o) { if (o.cust !== req.cust) return; if (o.date === req.toDate) { if (o.seq < 100000) mmax = Math.max(mmax, o.seq); if (o.truck !== '') mno = Math.max(mno, o.truck); } if (o.date === req.date && o.truck !== '') mtot[o.truck] = (mtot[o.truck] || 0) + 1; });
        wk('dispTrk').forEach(function (t) { if (t.cust === req.cust && t.date === req.toDate) mno = Math.max(mno, t.no); });
        msrc.forEach(function (o) { if (o.truck !== '') mpk[o.truck] = (mpk[o.truck] || 0) + 1; });
        if (req.keepTruck) Object.keys(mpk).sort(function (a, b) { return a - b; }).forEach(function (n) { if (mpk[n] === mtot[n]) mmap[n] = ++mno; });
        msrc.sort(function (a, b) { return a.seq - b.seq; }).forEach(function (o, i) { var nt = mmap[o.truck]; o.date = req.toDate; o.d.date = req.toDate; o.d.movedFrom = req.date; o.truck = nt || ''; o.seq = nt && o.seq > 100000 ? o.seq : mmax + i + 1; if (String(o.key).indexOf(req.date + '|') === 0) o.key = req.toDate + String(o.key).slice(req.date.length); });
        wk('dispTrk').forEach(function (t) { if (t.cust === req.cust && t.date === req.date && mmap[t.no]) { t.date = req.toDate; t.no = mmap[t.no]; } });
        save(); return { moved: msrc.length, toDate: req.toDate, kept: Object.keys(mmap).length, trucks: mmap };
      case 'dispatch.note':
        var no_ = wk('dispOrd').filter(function (o) { return o.id === req.id && o.cust === req.cust && o.date === req.date; })[0] || fail('오더를 찾을 수 없어요.');
        no_.noteIn = String(req.noteIn || '').trim(); no_.noteDrv = String(req.noteDrv || '').trim(); save(); return handle(Object.assign({}, req, { action: 'dispatch.day' }));
      case 'dispatch.deleteOrders':
        var dids = {}; (req.ids || []).forEach(function (x) { dids[x] = 1; }); store.dispOrd = wk('dispOrd').filter(function (o) { return !dids[o.id]; }); save(); return handle(Object.assign({}, req, { action: 'dispatch.day' }));
      case 'dispatch.rates':
        if (!canCost(me) && me.role !== 'partner') fail('매입 단가는 분석 권한자만 볼 수 있습니다.');
        return demoUps(demoRates(null), null);
      case 'dispatch.price': if (me.perms.indexOf('analysis') === -1) fail('매입 단가는 분석 권한자만 볼 수 있습니다.'); return { prices: (store.dispPrice || {})[req.cust] || {} };
      case 'dispatch.priceSave': if (me.perms.indexOf('analysis') === -1) fail('매입 단가는 분석 권한자만 볼 수 있습니다.'); store.dispPrice = store.dispPrice || {}; var dpp = store.dispPrice[req.cust] = store.dispPrice[req.cust] || {}, dpv = Math.round(Number(String(req.price == null ? '' : req.price).replace(/[^0-9.]/g, ''))) || 0; if (dpv > 0) dpp[req.ym] = dpv; else delete dpp[req.ym]; save(); return { prices: dpp };
      case 'dispatch.rateUp': if (!canCost(me)) fail('매입 단가는 분석 권한자만 볼 수 있습니다.'); return { ups: (store.dispUp || {})[req.cust] || {} };
      case 'dispatch.rateUpSave': if (!canCost(me)) fail('매입 단가는 분석 권한자만 볼 수 있습니다.'); if (!/^\d{4}-\d{2}$/.test(String(req.ym || ''))) fail('월을 확인하세요.'); store.dispUp = store.dispUp || {}; var dup2 = store.dispUp[req.cust] = store.dispUp[req.cust] || {}, draw = String(req.pct == null ? '' : req.pct).replace(/[%\s]/g, ''), dv = draw === '' ? null : Math.round(Number(draw) * 10) / 10; if (dv != null && !(dv >= 0 && dv <= 300)) fail('인상률은 0~300% 사이 숫자로 넣어 주세요.'); if (dv == null) delete dup2[req.ym]; else dup2[req.ym] = dv; save(); return { ups: dup2 };
      case 'dispatch.codes': if (me.perms.indexOf('analysis') === -1) fail('매입 단가는 분석 권한자만 볼 수 있습니다.'); return { codes: (store.dispCodes || {})[req.cust] || {} };
      case 'dispatch.codesSave': if (me.perms.indexOf('analysis') === -1) fail('매입 단가는 분석 권한자만 볼 수 있습니다.'); store.dispCodes = store.dispCodes || {}; store.dispCodes[req.cust] = { sale: String((req.codes || {}).sale || ''), buy: (req.codes || {}).buy || {}, jo: String((req.codes || {}).jo || '') }; save(); return { codes: store.dispCodes[req.cust] };
      case 'dispatch.must': return { list: demoNotes(dCust(req.cust)).filter(function (x) { return x.lock; }).map(function (x) { return x.fc; }) };
      case 'dispatch.notes': if (me.role === 'partner' && me.dispTabs.every(function (k) { return String(k).replace(/\/.*$/, '') !== dCust(req.cust); })) fail('볼 수 없는 업체예요.'); return { list: demoNotes(dCust(req.cust)).filter(function (x) { return me.role !== 'partner' || x.ptn || x.drv; }) };
      case 'dispatch.notesSave': store.dispNotes = store.dispNotes || {}; var dns = {}, tt = function (v, n) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n); };
        store.dispNotes[dCust(req.cust)] = (req.list || []).slice(0, 300).map(function (x) { return { fc: tt(x.fc, 40), note: tt(x.note, 100), ptn: !!x.ptn, drv: !!x.drv, lock: !!x.lock }; }).filter(function (x) { var k = cnKey(x.fc) + '|' + x.note; if (!x.fc || !x.note || dns[k]) return false; dns[k] = 1; return true; });
        save(); return { list: store.dispNotes[dCust(req.cust)] };
      case 'dispatch.map': var dm2 = {}; wk('dispMap').forEach(function (x) { dm2[x.fc] = x.dest; }); return { map: dm2 };
      case 'dispatch.ratesSave':
        if (!canCost(me)) fail('매입 단가는 분석 권한자만 볼 수 있습니다.');
        var radd = [], rcs = {}, rmode = req.mode;
        if (req.rows) { var rc = dCust(req.cust); rcs[rc] = 1; radd = req.rows.map(function (x, i) { var f = String(x.from || '').trim(), t = String(x.to || '').trim(), tn = dTon(x.ton), v = Number(String(x.price == null ? '' : x.price).replace(/[,\s원]/g, '')); if (!f || !t || !tn) fail((i + 1) + '번째 줄: 출발·도착·톤수가 비어 있어요.'); if (!(v > 0)) fail((i + 1) + '번째 줄: 단가가 숫자가 아니에요.'); var sd = String(x.start || '').trim(), sm = sd.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})/); if (sd && !sm) fail('적용시작일은 2026-11-01처럼 넣어 주세요: ' + sd); return { cust: rc, from: f, to: t, ton: tn, price: v, start: sm ? sm[1] + '-' + ('0' + sm[2]).slice(-2) + '-' + ('0' + sm[3]).slice(-2) : '', memo: String(x.memo || '').trim(), dist: Number(x.dist) || 0 }; }); }
        else { rmode = 'replace'; (req.rates || []).forEach(function (x) { Object.keys(x.p || {}).forEach(function (k) { var v = Number(String(x.p[k]).replace(/[,\s원]/g, '')); if (v > 0) { var c = k === '18톤' ? '삼다수' : '쿠팡부자재'; rcs[c] = 1; radd.push({ cust: c, from: x.from, to: x.to, ton: k, price: v, start: '', memo: '', dist: Number(x.dist) || 0 }); } }); }); }
        if (!radd.length) fail('올릴 단가가 없어요.');
        var rkey = function (x) { return [dCust(x.cust), x.from, x.to, x.ton, x.start || ''].join('|'); }, rnk = {}; radd.forEach(function (x) { rnk[rkey(x)] = 1; });
        store.dispRates2 = demoRateRows().filter(function (x) { return rmode === 'add' ? !rnk[rkey(x)] : !rcs[dCust(x.cust)]; }).concat(radd);
        save(); var rres = handle(Object.assign({}, req, { action: 'dispatch.rates' })); rres.saved = radd.length; return rres;
      case 'dispatch.mapSave':
        if (!canCost(me)) fail('매입 단가는 분석 권한자만 볼 수 있습니다.');
        store.dispMap = wk('dispMap').filter(function (x) { return x.fc !== req.fc; }); if (req.dest) store.dispMap.push({ fc: req.fc, dest: req.dest }); save(); return handle(Object.assign({}, req, { action: 'dispatch.rates' }));
      case 'dispatch.geo': var dg = {}; (req.addrs || []).forEach(function (a) { var g = demoGeo(a); if (g) dg[a] = g; }); return { coords: dg };
      case 'dispatch.receipt': if (!rcptData[req.id]) fail('데모 모드에서는 새로고침하면 사진이 사라져요.'); return { data: rcptData[req.id], mime: 'image/jpeg' };
      case 'dest.list': return { dests: wk('dests').map(function (x) { return Object.assign({ manager: '', tel: '', hours: '', rateTo: '', memo: '' }, x, { cust: dCust(x.cust), kind: dKind(x.kind) }); }) };
      case 'dest.save': // 그 업체 목록을 통째로 (예전 화면은 cust 없이 kind만 → 쿠팡부자재의 그 종류만)
        var dc = dCust(req.cust), dok = req.cust ? '' : dKind(req.kind === 'glove' ? 'glove' : 'fc'), dt = function (v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); };
        var dr = (req.rows || []).map(function (x) { return { cust: dc, kind: dKind(dok || x.kind), code: dt(x.code), name: dt(x.name), addr: dt(x.addr), manager: dt(x.manager), tel: dt(x.tel), hours: dt(x.hours), rateTo: dt(x.rateTo), memo: dt(x.memo) }; }).filter(function (x) { return x.code || x.name; });
        store.dests = wk('dests').filter(function (x) { return dCust(x.cust) !== dc || (dok && dKind(x.kind) !== dok); }).concat(dr); save(); var dres = handle({ action: 'dest.list', token: req.token }); dres.saved = dr.length; return dres;
      case 'loading.list': return { places: wk('places').map(function (x) { return Object.assign({ manager: '' }, x, { cust: dCust(x.cust) }); }).sort(function (a, b) { return a.name.localeCompare(b.name); }) };
      case 'loading.bulk':
        var lbc = dCust(req.cust), lba = 0, lbu = 0, lbl = (req.rows || []).filter(function (x) { return x && String(x.name || '').trim(); }); if (!lbl.length) fail('올릴 상차지가 없어요.');
        lbl.forEach(function (x) { var nm = String(x.name).trim(), v = { cust: lbc, name: nm, addr: String(x.addr || '').trim(), manager: String(x.manager || '').trim(), contact: String(x.contact || '').trim(), time: String(x.time || '').trim(), rateFrom: String(x.rateFrom || '').trim(), memo: String(x.memo || '').trim() }, o = wk('places').filter(function (p) { return dCust(p.cust) === lbc && p.name === nm; })[0];
          if (o) { if (!o._new) lbu++; Object.assign(o, v); } else { wk('places').push(Object.assign({ id: calId('L'), photos: [], _new: 1 }, v)); lba++; } });
        wk('places').forEach(function (p) { delete p._new; }); save(); var lbr = handle({ action: 'loading.list', token: req.token }); lbr.added = lba; lbr.updated = lbu; return lbr;
      case 'loading.save':
        var lp = req.place || {}, ln = String(lp.name || '').trim(); if (!ln) fail('상차지명을 넣으세요.');
        var lold = req.id ? wk('places').filter(function (x) { return x.id === req.id; })[0] : null, lc = req.cust ? dCust(req.cust) : lold ? dCust(lold.cust) : '쿠팡부자재';
        if (wk('places').some(function (x) { return dCust(x.cust) === lc && x.name === ln && x.id !== req.id; })) fail('"' + ln + '" 상차지가 이미 있어요.');
        var lv = { cust: lc, name: ln, addr: lp.addr || '', time: lp.time || '', contact: lp.contact || '', memo: lp.memo || '', rateFrom: lp.rateFrom || '', manager: lp.manager !== undefined ? lp.manager || '' : (lold && lold.manager) || '' };
        if (req.id) Object.assign(wk('places').filter(function (x) { return x.id === req.id; })[0] || fail('상차지를 찾을 수 없습니다.'), lv); else wk('places').push(Object.assign({ id: calId('L') }, lv));
        save(); return handle(Object.assign({}, req, { action: 'loading.list' }));
      case 'loading.photo': if (!(store.phData || {})[req.id]) fail('사진을 찾을 수 없어요.'); return { data: store.phData[req.id], mime: 'image/jpeg' };
      case 'loading.photoAdd':
        var lp = wk('places').filter(function (x) { return x.id === req.placeId; })[0] || fail('상차지를 먼저 저장하세요.'); lp.photos = lp.photos || [];
        if (lp.photos.length >= 2) fail('상차지 한 곳에 사진은 2장까지예요. 지우고 다시 올려 주세요.');
        var pid = calId('P'); store.phData = store.phData || {}; store.phData[pid] = req.data; lp.photos.push({ id: pid, cap: String(req.cap || '').trim() }); save(); return handle(Object.assign({}, req, { action: 'loading.list' }));
      case 'loading.photoCap': wk('places').forEach(function (x) { (x.photos || []).forEach(function (ph) { if (ph.id === req.id) ph.cap = String(req.cap || '').trim(); }); }); save(); return handle(Object.assign({}, req, { action: 'loading.list' }));
      case 'loading.photoDelete': wk('places').forEach(function (x) { x.photos = (x.photos || []).filter(function (ph) { return ph.id !== req.id; }); }); if (store.phData) delete store.phData[req.id]; save(); return handle(Object.assign({}, req, { action: 'loading.list' }));
      case 'loading.delete': store.places = wk('places').filter(function (x) { return x.id !== req.id; }); save(); return { places: wk('places') };
      case 'manual.list': return { manuals: demoManuals() };
      case 'manual.save':
        var mm = req.manual || {}, mt = String(mm.title || '').trim().slice(0, 100); if (!mt) fail('매뉴얼 제목을 넣으세요.');
        var MF = [['title', '제목'], ['cust', '업체'], ['cat', '분류'], ['steps', '처리 순서'], ['contacts', '연락처'], ['issues', '문제와 대처'], ['cautions', '주의사항'], ['memo', '메모']];
        var mv = { title: mt, cust: String(mm.cust || '').trim(), cat: String(mm.cat || '').trim() }; ['steps', 'contacts', 'issues', 'cautions', 'memo'].forEach(function (k) { mv[k] = String(mm[k] || ''); });
        var mid = req.id;
        if (mid) { var om = manFind(mid), ch = MF.filter(function (x) { return om[x[0]] !== mv[x[0]]; }).map(function (x) { return x[1]; }); Object.assign(om, mv, { updBy: me.name, updAt: today() }); if (ch.length) om.log.push({ at: today(), by: me.name, what: ch.join(', ') + ' 수정' }); }
        else { mid = calId('M'); wk('manuals').push(Object.assign({ id: mid, files: [], by: me.name, at: today(), updBy: me.name, updAt: today(), log: [{ at: today(), by: me.name, what: '작성' }] }, mv)); }
        save(); return { manuals: demoManuals(), id: mid };
      case 'manual.delete': store.manuals = wk('manuals').filter(function (x) { return x.id !== req.id; }); save(); return { manuals: demoManuals() };
      case 'manual.upload':
        var um = manFind(req.id); if (!req.data) fail('파일이 비어 있습니다.');
        var ufid = calId('F'); manFiles[ufid] = req.data;
        um.files.push({ id: ufid, name: String(req.fileName || '파일'), mime: req.mime || 'application/octet-stream', size: Math.round(req.data.length * 3 / 4), by: me.name, at: today() });
        um.log.push({ at: today(), by: me.name, what: '첨부 추가: ' + req.fileName }); save(); return { manuals: demoManuals() };
      case 'manual.file':
        var gm = manOfFile(req.fileId), gf = gm.files.filter(function (f) { return f.id === req.fileId; })[0];
        if (!manFiles[req.fileId]) fail('데모 모드에서는 새로고침하면 첨부 파일이 사라져요.');
        return { data: manFiles[req.fileId], fileName: gf.name, mime: gf.mime };
      case 'manual.fileDelete':
        var dm2 = manOfFile(req.fileId), df = dm2.files.filter(function (f) { return f.id === req.fileId; })[0];
        dm2.files = dm2.files.filter(function (f) { return f.id !== req.fileId; }); delete manFiles[req.fileId]; dm2.log.push({ at: today(), by: me.name, what: '첨부 삭제: ' + df.name }); save(); return { manuals: demoManuals() };
      case 'inq.list': return { inqs: demoInqs() };
      case 'inq.save':
        var iq = req.inq || {}, ib = String(iq.body || '').trim(); if (!ib) fail('문의 내용을 넣으세요.');
        var iv = { cust: String(iq.cust || '').trim(), who: String(iq.who || '').trim(), body: ib, answer: String(iq.answer || ''), status: iq.status === '완료' ? '완료' : '처리 중', faq: !!iq.faq, upd: today() };
        if (req.id) { var oi = wk('inqs').filter(function (x) { return x.id === req.id; })[0]; if (!oi) fail('문의 기록을 찾을 수 없습니다.'); Object.assign(oi, iv); }
        else wk('inqs').push(Object.assign({ id: calId('Q'), at: iq.at || today(), byId: me.id, by: me.name }, iv));
        save(); return { inqs: demoInqs() };
      case 'inq.delete':
        var di = wk('inqs').filter(function (x) { return x.id === req.id; })[0]; if (!di) fail('문의 기록을 찾을 수 없습니다.');
        if (di.byId !== me.id && me.role !== 'admin') fail('응대한 사람이나 관리자만 지울 수 있습니다.');
        store.inqs = wk('inqs').filter(function (x) { return x.id !== req.id; }); save(); return { inqs: demoInqs() };
      case 'owners.list': return demoOwners();
      case 'owners.save':
        var ow = req.owner || {}, ot = String(ow.task || '').trim(); if (!ot) fail('업무 이름을 넣으세요.');
        var ov = { task: ot, cust: String(ow.cust || '').trim(), main: String(ow.main || '').trim(), sub: String(ow.sub || '').trim(), memo: String(ow.memo || ''), by: me.name, at: today() };
        if (req.id) {
          var oo = wk('owners').filter(function (x) { return x.id === req.id; })[0]; if (!oo) fail('업무를 찾을 수 없습니다.'); var och = [];
          if (oo.main !== ov.main) och.push('주담당 ' + (oo.main || '없음') + ' → ' + (ov.main || '없음')); if (oo.sub !== ov.sub) och.push('부담당 ' + (oo.sub || '없음') + ' → ' + (ov.sub || '없음'));
          if (och.length) wk('ownerLog').push({ at: today(), task: ot, text: och.join(' · '), by: me.name }); Object.assign(oo, ov);
        } else { wk('owners').push(Object.assign({ id: calId('W') }, ov)); wk('ownerLog').push({ at: today(), task: ot, text: '추가 (주담당 ' + (ov.main || '없음') + ', 부담당 ' + (ov.sub || '없음') + ')', by: me.name }); }
        save(); return demoOwners();
      case 'owners.delete':
        var xo = wk('owners').filter(function (x) { return x.id === req.id; })[0]; if (!xo) fail('업무를 찾을 수 없습니다.');
        wk('ownerLog').push({ at: today(), task: xo.task, text: '삭제', by: me.name }); store.owners = wk('owners').filter(function (x) { return x.id !== req.id; }); save(); return demoOwners();
      case 'notice.list': return { notices: demoNotices() };
      case 'notice.save':
        var nn2 = req.notice || {}; if (!String(nn2.title || '').trim()) fail('공지 제목을 넣으세요.');
        store.notices = store.notices || [];
        if (req.id) { var ex = store.notices.filter(function (x) { return x.id === req.id; })[0]; if (!ex) fail('공지를 찾을 수 없습니다.'); if (ex.ownerId !== me.id && me.role !== 'admin') fail('쓴 사람이나 관리자만 고칠 수 있습니다.'); Object.assign(ex, { title: nn2.title.trim(), body: nn2.body || '', pinned: me.role === 'admin' ? !!nn2.pinned : ex.pinned, updated: today() }); }
        else store.notices.push({ id: calId('G'), title: nn2.title.trim(), body: nn2.body || '', pinned: me.role === 'admin' && !!nn2.pinned, ownerId: me.id, owner: me.name, at: today() + ':00', updated: '' });
        save(); return { notices: demoNotices() };
      case 'notice.delete': store.notices = (store.notices || []).filter(function (x) { return x.id !== req.id; }); save(); return { notices: demoNotices() };
      case 'custs.list': return { custs: demoCusts() };
      case 'tariffs.list': if (me.role !== 'admin') return joilTariffNames(store.tariffs); var tl = joilTariffList(store.tariffs); return { main: tl.main, tariffs: tl.list };
      case 'custs.save':
        var cc = req.cust || {}; if (!String(cc.name || '').trim()) fail('거래처 이름을 넣으세요.');
        store.custs = store.custs || [];
        if (store.custs.some(function (x) { return x.id !== req.id && x.name === cc.name.trim(); })) fail('같은 이름의 거래처가 이미 있어요.');
        var co2 = { name: cc.name.trim(), aliases: String(cc.aliases || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean), biz: cc.biz || '', owner: cc.owner || '', contact: cc.contact || '', phone: cc.phone || '', email: cc.email || '', start: cc.start || '', end: cc.end || '', payment: cc.payment || '', memo: cc.memo || '', by: me.name, at: today(), tariff: /^[A-Za-z0-9_-]{1,40}$/.test(String(cc.tariff || '')) ? String(cc.tariff) : '' };
        var cid = req.id; if (cid) Object.assign(store.custs.filter(function (x) { return x.id === cid; })[0], co2); else { cid = calId('K'); store.custs.push(Object.assign({ id: cid }, co2)); }
        save(); return { custs: demoCusts(), id: cid };
      case 'custs.delete': store.custs = (store.custs || []).filter(function (x) { return x.id !== req.id; }); save(); return { custs: demoCusts() };
      case 'weekly.get': return { weekly: demoWeekly(req.week) };
      case 'weekly.send': fail('데모 모드에서는 메일을 보낼 수 없어요. (실제 서버에서는 됩니다)');
      case 'cal.import':
        var cs = calStore(), res = { leaves: 0, events: 0, grants: 0, skipped: 0, staff: 0 }, byN = {};
        calUsers().forEach(function (u) { byN[u.name] = u.id; });
        var whoId = function (n) { if (!byN[n]) { var sid = calId('S'); cs.staff.push({ id: sid, name: n, active: true }); byN[n] = sid; res.staff++; } return byN[n]; };
        var lk = {}; cs.leaves.forEach(function (l) { lk[l.name + '|' + l.kind + '|' + l.start] = 1; });
        (req.leaves || []).forEach(function (l) { var v = demoLeave(l), k = l.name + '|' + v.kind + '|' + v.start; if (lk[k]) { res.skipped++; return; } lk[k] = 1; cs.leaves.push(Object.assign({ id: calId('L'), userId: whoId(l.name), name: l.name, by: me.name + ' (가져오기)', at: today() }, v)); res.leaves++; });
        var ek = {}; cs.events.forEach(function (e) { ek[e.title + '|' + e.start] = 1; });
        (req.events || []).forEach(function (e) { if (!e.title || ek[e.title + '|' + e.start]) { res.skipped++; return; } ek[e.title + '|' + e.start] = 1; cs.events.push({ id: calId('C'), start: e.start, end: e.end || e.start, title: e.title, memo: e.memo || '', private: false, ownerId: me.id, owner: me.name, at: today() }); res.events++; });
        (req.grants || []).forEach(function (g) { var id = whoId(g.name); cs.grants = cs.grants.filter(function (x) { return !(x.year === String(g.year) && x.userId === id); }); cs.grants.push({ year: String(g.year), userId: id, name: g.name, days: Number(g.days) || 0 }); res.grants++; });
        save(); return { result: res, cal: calAll() };
      case 'cal.dutyRuleSave':
        if (me.role !== 'admin') fail('관리자만 할 수 있습니다.');
        var dr = req.rule || {}, ul = calUsers(); if (!String(dr.name || '').trim()) fail('규칙 이름을 넣으세요.');
        var mem = (dr.members || []).map(function (n) { var u = ul.filter(function (x) { return x.name === n; })[0]; if (!u) fail('"' + n + '"은(는) 계정이나 직원 명단에 없습니다. 먼저 직원 명단에 추가하세요.'); return { id: u.id, name: u.name }; });
        if (!mem.length) fail('순번에 들어갈 사람을 한 명 이상 넣으세요.');
        var sd = new Date(dr.start + 'T00:00:00Z'); sd = new Date(sd.getTime() - ((sd.getUTCDay() + 6) % 7) * 86400000);
        var ro = { id: dr.id || calId('R'), name: dr.name.trim(), members: mem, start: sd.toISOString().slice(0, 10), mode: dr.mode === 'days' ? 'days' : 'week', hours: Number(dr.hours) || 0, days: dr.days || [], holidays: !!dr.holidays, active: dr.active !== false };
        var cr = calStore(); cr.dutyRules = cr.dutyRules.filter(function (x) { return x.id !== ro.id; }).concat([ro]); save(); return calAll();
      case 'cal.dutyRuleDelete': if (me.role !== 'admin') fail('관리자만 할 수 있습니다.'); calStore().dutyRules = calStore().dutyRules.filter(function (x) { return x.id !== req.id; }); save(); return calAll();
      case 'cal.dutyOverride':
        var co = calStore(); co.dutyOvr = co.dutyOvr.filter(function (o) { return !(o.ruleId === req.ruleId && o.week === req.week); });
        if (!req.clear) { var ou = req.cancel ? null : calUsers().filter(function (x) { return x.name === req.name; })[0]; if (!req.cancel && !ou) fail('바꿀 사람을 고르세요.');
          co.dutyOvr.push({ ruleId: req.ruleId, week: req.week, userId: ou ? ou.id : '', name: ou ? ou.name : '', hours: req.hours === '' || req.hours == null ? null : Number(req.hours), cancel: !!req.cancel, memo: req.memo || '', by: me.name, at: today() }); }
        save(); return calAll();
      case 'cal.grantsSave':
        if (me.role !== 'admin') fail('관리자만 할 수 있습니다.');
        store.cal.grants = store.cal.grants.filter(function (g) { return g.year !== String(req.year); });
        Object.keys(req.grants || {}).forEach(function (id) { store.cal.grants.push({ year: String(req.year), userId: id, name: id, days: Number(req.grants[id]) || 0 }); });
        save(); return calAll();
      case 'cal.refreshHolidays': if (me.role !== 'admin') fail('관리자만 할 수 있습니다.'); return { result: { ok: true, source: '데모 목록', count: demoHolidays().length, errors: [] }, cal: calAll() };
      case 'cal.companyHolidays':
        if (me.role !== 'admin') fail('관리자만 할 수 있습니다.');
        store.cal.companyHolidays = (req.list || []).filter(function (h) { return /^\d{4}-\d\d-\d\d$/.test(h.date); }); save(); return calAll();
      case 'notes.list': return { notes: notesSorted() };
      case 'notes.save':
        store.notes = store.notes || [];
        var nn = noteClean(req.note || {});
        if (req.id) { var en = store.notes.filter(function (x) { return x.id === req.id; })[0]; if (!en) fail('기록을 찾을 수 없습니다.'); Object.assign(en, nn, { updated: today() + ' · ' + me.name }); }
        else store.notes.push(Object.assign({ id: 'N' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), by: me.name + ' (' + me.id + ')', at: today(), updated: '' }, nn));
        save(); return { notes: notesSorted() };
      case 'notes.import':
        store.notes = store.notes || [];
        (req.rows || []).forEach(function (r, i) { var c; try { c = noteClean(r); } catch (e) { fail((i + 1) + '번째 줄: ' + e.message); } store.notes.push(Object.assign({ id: 'N' + Date.now().toString(36) + i, by: me.name + ' (' + me.id + ')', at: today(), updated: '' }, c)); });
        save(); return { count: (req.rows || []).length, notes: notesSorted() };
      case 'notes.delete': store.notes = (store.notes || []).filter(function (x) { return x.id !== req.id; }); save(); return { notes: notesSorted() };
      case 'reqs.list':
        return { reqs: (store.reqs || []).slice().reverse().map(function (r) { var o = JSON.parse(JSON.stringify(r)); o.snippet = String(r.body || '').replace(/\s+/g, ' ').slice(0, 120); o.files = { in: (r.files || []).filter(function (f) { return f.kind !== '제출'; }).length, out: (r.files || []).filter(function (f) { return f.kind === '제출'; }).length }; var ss = r.steps || []; o.steps = { n: ss.length, submit: ss.filter(function (x) { return x.kind === '제출'; }).length, discount: ss.filter(function (x) { return x.kind === '할인 요청'; }).length, revise: ss.filter(function (x) { return x.kind === '수정 요청'; }).length, partner: ss.filter(function (x) { return x.kind === '협력사 견적'; }).length }; o.prevId = r.prevId || ''; o.linkType = r.linkType || ''; o.contact = r.contact || ''; delete o.body; delete o.log; return o; }) };
      case 'reqs.get':
        var gr = (store.reqs || []).filter(function (x) { return x.id === req.id; })[0]; if (!gr) fail('접수 건을 찾을 수 없습니다.');
        return reqOut(gr, me);
      case 'reqs.stepSave':
        var sr = (store.reqs || []).filter(function (x) { return x.id === req.reqId; })[0]; if (!sr) fail('접수 건을 찾을 수 없습니다.');
        var sv = stepClean(req.step); sr.steps = sr.steps || [];
        if (req.id) { var so = sr.steps.filter(function (x) { return x.id === req.id; })[0]; if (!so) fail('단계를 찾을 수 없습니다.'); var keep = so.cost; Object.assign(so, sv); if (!canCost(me)) so.cost = keep; sr.log.push({ at: today(), by: me.name, text: '진행 기록 수정: ' + sv.kind }); }
        else { if (!canCost(me)) sv.cost = null; sr.steps.push(Object.assign({ id: 'P' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), reqId: sr.id, by: me.name, at: today() }, sv)); sr.log.push({ at: today(), by: me.name, text: '진행 기록 추가: ' + sv.kind }); }
        stepApply(sr, sv, me); save(); return reqOut(sr, me);
      case 'reqs.stepDelete':
        var dr2 = (store.reqs || []).filter(function (x) { return (x.steps || []).some(function (y) { return y.id === req.id; }); })[0]; if (!dr2) fail('단계를 찾을 수 없습니다.');
        dr2.steps = dr2.steps.filter(function (y) { return y.id !== req.id; }); dr2.files.forEach(function (f) { if (f.stepId === req.id) f.stepId = ''; }); save(); return reqOut(dr2, me);
      case 'reqs.import':
        store.reqs = store.reqs || []; var have = {}, byKey = {}, ri = { added: 0, skipped: 0, steps: 0 };
        store.reqs.forEach(function (x) { have[String(x.title).trim() + '|' + (x.received || '')] = x.id; });
        (req.items || []).forEach(function (it, i) {
          var t = String(it.title || '').trim(); if (!t) fail((i + 1) + '번째 견적: 제목을 입력하세요.');
          var k = t + '|' + (it.received || ''); if (have[k]) { ri.skipped++; if (it.key) byKey[it.key] = have[k]; return; }
          var nr = { id: 'Q' + Date.now().toString(36) + i, by: me.name + ' (' + me.id + ')', at: today(), files: [], log: [{ at: today(), by: me.name, text: '가져오기로 등록' }], biz: '', cust: String(it.cust || '(거래처 미정)'), title: t, body: String(it.body || ''), received: it.received || '', due: it.due || '',
            status: ['접수', '검토중', '제출', '수주', '미수주', '보류'].indexOf(it.status) !== -1 ? it.status : '접수', submitted: '', summary: '', quoteId: '', owner: '', contact: String(it.contact || ''), prevId: it.prev ? byKey[it.prev] || '' : '', linkType: '', steps: [] };
          if (nr.prevId) nr.linkType = ['수정 요청', '재계약', '관련 건'].indexOf(it.prevType) !== -1 ? it.prevType : '관련 건';
          (it.steps || []).forEach(function (x, j) { var v = stepClean(x); if (!canCost(me)) v.cost = null; nr.steps.push(Object.assign({ id: 'P' + Date.now().toString(36) + i + '_' + j, reqId: nr.id, by: me.name, at: today() }, v)); if (v.kind === '제출' && v.date > nr.submitted) nr.submitted = v.date; ri.steps++; });
          store.reqs.push(nr); have[k] = nr.id; if (it.key) byKey[it.key] = nr.id; ri.added++;
        });
        save(); return ri;
      case 'reqs.save':
        store.reqs = store.reqs || [];
        var rr = req.req || {}; if (!String(rr.cust || '').trim()) fail('거래처를 입력하세요.'); if (!String(rr.title || '').trim()) fail('제목을 입력하세요.');
        var fields = ['biz', 'cust', 'title', 'body', 'received', 'due', 'status', 'submitted', 'summary', 'quoteId', 'owner', 'contact', 'prevId', 'linkType'];
        if (rr.prevId && (rr.prevId === req.id || !(store.reqs || []).some(function (x) { return x.id === rr.prevId; }))) fail('연결할 이전 견적을 찾을 수 없습니다.');
        var tgt;
        if (req.id) {
          tgt = store.reqs.filter(function (x) { return x.id === req.id; })[0]; if (!tgt) fail('접수 건을 찾을 수 없습니다.');
          if (tgt.status !== (rr.status || '접수')) tgt.log.push({ at: today(), by: me.name, text: '상태 ' + tgt.status + ' → ' + (rr.status || '접수') });
          if ((tgt.quoteId || '') !== (rr.quoteId || '')) tgt.log.push({ at: today(), by: me.name, text: rr.quoteId ? '견적모음 연결' : '견적모음 연결 해제' });
        } else {
          tgt = { id: 'Q' + Date.now().toString(36), by: me.name + ' (' + me.id + ')', at: today(), files: [], log: [{ at: today(), by: me.name, text: '접수 등록' }] };
          store.reqs.push(tgt);
        }
        fields.forEach(function (k) { tgt[k] = String(rr[k] == null ? '' : rr[k]); });
        tgt.status = tgt.status || '접수'; tgt.updated = today(); if (!tgt.prevId) tgt.linkType = ''; else if (!tgt.linkType) tgt.linkType = '관련 건';
        if (tgt.quoteId) { var lq = store.quotes.filter(function (x) { return x.id === tgt.quoteId; })[0]; if (!lq) fail('연결할 견적모음 건을 찾을 수 없습니다.'); lq.status = { '접수': '작성', '검토중': '작성', '보류': '작성', '제출': '제출', '수주': '수주', '미수주': '미수주' }[tgt.status]; }
        save(); return reqOut(tgt, me);
      case 'reqs.upload':
        var ur = (store.reqs || []).filter(function (x) { return x.id === req.id; })[0]; if (!ur) fail('접수 건을 찾을 수 없습니다.');
        var fid = 'RF' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        reqFiles[fid] = req.data;
        var ust = req.stepId ? (ur.steps || []).filter(function (x) { return x.id === req.stepId; })[0] : null; if (req.stepId && !ust) fail('단계를 찾을 수 없습니다.');
        ur.files.push({ id: fid, kind: ust ? (ust.kind === '제출' ? '제출' : '받은') : (req.kind === '제출' ? '제출' : '받은'), stepId: req.stepId || '', fileName: req.fileName, mime: req.mime, size: Math.round(String(req.data).length * 3 / 4), by: me.name, at: today() });
        ur.log.push({ at: today(), by: me.name, text: (req.kind === '제출' ? '제출 파일' : '받은 파일') + ' 추가: ' + req.fileName });
        save(); return reqOut(ur, me);
      case 'reqs.file': if (!reqFiles[req.fileId]) fail('데모 모드에서는 새로고침하면 파일 내용이 사라져요.'); return { data: reqFiles[req.fileId] };
      case 'reqs.fileDelete':
        var dr = (store.reqs || []).filter(function (x) { return (x.files || []).some(function (f) { return f.id === req.fileId; }); })[0]; if (!dr) fail('파일을 찾을 수 없습니다.');
        dr.files = dr.files.filter(function (f) { return f.id !== req.fileId; }); delete reqFiles[req.fileId]; save(); return reqOut(dr, me);
      case 'reqs.zip': fail('데모 모드에서는 ZIP 묶음을 만들 수 없어요. (실제 서버에서는 됩니다)');
      case 'reqs.delete': store.reqs = (store.reqs || []).filter(function (x) { return x.id !== req.id; }); save(); return {};
      case 'docs.list': return { docs: docs.slice() };
      case 'docs.upload':
        var dm = docMeta(req);
        if (!req.data) fail('파일이 비어 있습니다.');
        var did = 'D' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        docData[did] = req.data;
        var nd = Object.assign({ id: did, fileName: String(req.fileName || dm.name), mime: req.mime || 'application/octet-stream', size: Math.round(req.data.length * 3 / 4), by: me.name + ' (' + me.id + ')', at: today(), updated: today() }, dm);
        docs.push(nd); return { doc: nd };
      case 'docs.update':
        var ud = docs.filter(function (x) { return x.id === req.id; })[0]; if (!ud) fail('서류를 찾을 수 없습니다.');
        Object.assign(ud, docMeta(Object.assign({}, ud, req.patch || {})), { updated: today() }); return { doc: ud };
      case 'docs.get':
        var gd = docs.filter(function (x) { return x.id === req.id; })[0]; if (!gd) fail('서류를 찾을 수 없습니다.');
        return { doc: gd, data: docData[gd.id] };
      case 'docs.zip': fail('데모 모드에서는 ZIP 묶음을 만들 수 없어요. (실제 서버에서는 됩니다)');
      case 'docs.delete': docs = docs.filter(function (x) { return x.id !== req.id; }); delete docData[req.id]; return {};
      case 'addr.list':
        var seenA = {}, al = [];
        store.logs.slice().reverse().forEach(function (l) { [l.from, l.to].forEach(function (a) { if (a && !/^하차지 \d+곳$/.test(a) && !seenA[a]) { seenA[a] = true; al.push([a, '']); } }); });
        CITIES.forEach(function (c) { if (!seenA[c[0]]) al.push([c[0], c[1]]); });
        return { list: al };
      case 'companies':
        var co = JSON.parse(JSON.stringify(store.companies));
        ['조일물류', '명일로지스', '조일로지스'].forEach(function (b) { co[b] = co[b] || {}; });
        return { companies: co };
      case 'quotes.delete':
        var dq = quoteOf(me, req.id);
        store.quotes = store.quotes.filter(function (q) { return q !== dq; }); save();
        return {};
    }
    if (me.role !== 'admin') fail('관리자만 사용할 수 있습니다.');
    switch (req.action) {
      case 'admin.bootstrap': return { settings: s, keys: store.keys, users: userList(), logs: store.logs, cache: { addresses: 0, routes: 0 } };
      case 'admin.getSettings': return { settings: s, keys: store.keys };
      case 'admin.saveSettings': store.settings = joilMergeSettings(req.settings); save(); return { settings: store.settings };
      case 'admin.getTariff': return { tariff: store.tariff };
      case 'admin.tariffs':
        var ta = joilTariffsApply(store.tariffs, req, s.tons.map(function (t) { return t.name; })); if (ta.error) fail(ta.error);
        store.tariffs = ta.saved; save(); var tl2 = joilTariffList(store.tariffs), to2 = { main: tl2.main, tariffs: tl2.list }; if (ta.id) to2.id = ta.id; return to2;
      case 'admin.saveTariff':
        var tnames = s.tons.map(function (t) { return t.name; }), ttons = Array.isArray(req.tariff && req.tariff.tons) && req.tariff.tons.length && req.tariff.tons.every(function (n) { return tnames.indexOf(n) !== -1; }) ? req.tariff.tons : tnames;
        var err = joilValidateTariff(req.tariff, ttons.length, Number(s.maxKm) || 600);
        if (err) fail(err);
        store.tariff = { tons: ttons, rows: req.tariff.rows.map(function (r) { return r.map(Number); }) };
        save(); return {};
      case 'admin.listUsers': return { users: userList() };
      case 'admin.usage': return { db: 21 * 1048576, limit: 500 * 1048576, tables: [{ t: 'joil.disp_orders', bytes: 2 * 1048576, rows: wk('dispOrd').length }, { t: 'joil.disp_trucks', bytes: 1048576, rows: wk('dispTrk').length }], counts: { audit: wk('audit').length, alerts: 0, positions: 0, sessions: 1 } };
      case 'admin.audit': return { list: wk('audit').filter(function (x) { return x.tbl !== 'truck' && x.tbl !== 'order' && (!req.tbl || x.tbl === req.tbl); }) };
      case 'analysis.upload':
        if (['조일물류', '명일로지스', '조일로지스'].indexOf(req.biz) === -1) fail('사업자를 선택하세요.');
        var key = req.biz + '|' + req.month;
        anData[key] = req.data;
        anIndex = anIndex.filter(function (x) { return x.key !== key; });
        anIndex.push({ key: key, biz: req.biz, month: req.month, count: req.count, sales: req.sales || 0, buys: req.buys || 0, fileName: req.fileName || '', uploadedAt: today(), uploader: me.name + ' (' + me.id + ')' });
        return { key: key };
      case 'analysis.delete': delete anData[req.key]; anIndex = anIndex.filter(function (x) { return x.key !== req.key; }); return {};
      case 'analysis.saveMap': anMap = (req.map || []).slice(); return { count: anMap.length };
      case 'analysis.saveRules':
        (req.rules || []).forEach(function (r) { if (!String(r.word || '').trim()) fail('단어가 비어 있는 규칙이 있습니다.'); if (r.action === 'class' && !String(r.cat || '').trim()) fail('분류 규칙은 분류 이름이 필요합니다.'); });
        anRules = JSON.parse(JSON.stringify(req.rules || [])).map(function (r) { r.word = String(r.word).trim(); r.on = r.on !== false; return r; });
        return { rules: anRules };
      case 'admin.dieselHistory': return { rows: dieselRows.slice(), status: dieselStatus() };
      case 'admin.dieselRecordNow': fail('데모 모드에서는 오피넷을 부르지 않습니다.');
      case 'admin.dieselImport':
        var byD = {}; dieselRows.forEach(function (r) { byD[r[0]] = r; });
        (req.rows || []).forEach(function (r) { if (/^\d{4}-\d{2}-\d{2}$/.test(r[0]) && r[1] > 0) byD[r[0]] = [r[0], Number(r[1]), '엑셀 가져오기']; });
        dieselRows = Object.keys(byD).sort().map(function (k) { return byD[k]; });
        return { count: (req.rows || []).length, status: dieselStatus() };
      case 'analysis.accessLog': return { logs: anLog.slice(0, 50) };
      case 'admin.saveNews': return { rules: req.rules };
      case 'rates.delete': store.rates = (store.rates || []).filter(function (r) { return r[0] !== req.cust; }); if (store.custSp) delete store.custSp[req.cust]; save(); return {};
      case 'admin.saveCompanies':
        var nc = {};
        ['조일물류', '명일로지스', '조일로지스'].forEach(function (b) {
          var c = (req.companies || {})[b] || {}; nc[b] = {};
          ['name', 'ceo', 'bizNo', 'addr', 'tel', 'fax', 'email', 'manager', 'bank', 'stamp'].forEach(function (k) { nc[b][k] = String(c[k] || ''); });
          if (nc[b].stamp && !/^data:image\/(png|jpeg|webp);base64,/.test(nc[b].stamp)) fail(b + ' 직인 이미지 형식이 맞지 않습니다.');
        });
        store.companies = nc; save(); return { companies: JSON.parse(JSON.stringify(nc)) };
      case 'admin.createUser':
        var id = String(req.id || '').trim();
        if (!/^[A-Za-z0-9_.-]{3,30}$/.test(id)) fail('아이디는 영문/숫자 3~30자로 입력하세요.');
        if (!String(req.name || '').trim()) fail('이름을 입력하세요.');
        if (store.users.some(function (u) { return u.id === id; })) fail('이미 있는 아이디입니다.');
        var t = temp();
        store.users.push({ id: id, name: String(req.name).trim(), role: req.role === 'admin' || req.role === 'partner' ? req.role : 'user', dispTabs: req.role === 'partner' ? (req.dispTabs || []) : [], perms: req.perms || ['quote'], active: true, mustChange: true, pw: t, createdAt: today(), lastLogin: '' });
        save(); return { tempPassword: t };
      case 'admin.updateUser':
        var uu = user(req.id), p = req.patch || {};
        if (uu.id === me.id && (p.active === false || p.role === 'user')) fail('본인 계정은 중지하거나 권한을 낮출 수 없습니다.');
        if (p.hasOwnProperty('active')) uu.active = !!p.active;
        if (p.role) uu.role = p.role === 'admin' || p.role === 'partner' ? p.role : 'user';
        if (Array.isArray(p.dispTabs)) uu.dispTabs = p.dispTabs.slice();
        if (Array.isArray(p.perms)) uu.perms = p.perms.filter(function (x) { return x === 'quote' || x === 'analysis' || x === 'search' || x === 'track'; });
        if (p.name != null) { var nn = String(p.name).trim().slice(0, 30); if (!nn) fail('이름을 넣으세요.'); uu.name = nn; calStore().staff.forEach(function (x) { if (x.account === uu.id) x.name = nn; }); }
        save(); return {};
      case 'admin.resetPassword':
        var ru = user(req.id), tp = temp(); ru.pw = tp; ru.mustChange = true; save(); return { tempPassword: tp };
      case 'admin.getLogs': return { logs: store.logs };
      case 'admin.saveTrackKeys': if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(String(req.url || 'https://demo.supabase.co'))) fail('Supabase 주소는 https://○○○.supabase.co 형식이에요.'); store.keys.track = true; save(); return { keys: store.keys };
      case 'admin.sbStatus': return { connected: !!store.keys.track, counts: {}, error: '', sbAuth: false, backupOn: false, backupLast: null }; // 서버 이전 도구: 데모엔 Supabase·구글 시트가 없어서 상태만
      case 'admin.sbCopy': case 'admin.sbCompare': case 'admin.sbCopyAll': case 'admin.sbCompareAll': case 'admin.sbBackupNow': case 'admin.sbBackupOn': case 'admin.sbBackupOff': fail('데모 모드에서는 서버 이전 도구를 쓸 수 없어요. (실제 서버에서 눌러 주세요)');
      case 'admin.saveKeys':
        if (req.kakao) store.keys.kakao = true;
        if (req.opinet) store.keys.opinet = true;
        save(); return { keys: store.keys };
      case 'admin.testKakao': return { message: '데모 모드에서는 실제 카카오 연결을 시험하지 않습니다.' };
      case 'admin.cacheInfo': return { cache: { addresses: 0, routes: 0 } };
      case 'admin.clearCache': return { cache: { addresses: 0, routes: 0 } };
    }
    fail('알 수 없는 요청입니다: ' + req.action);
  }

  /* 차량 위치 (데모): 가짜 차량 3대 · 위치는 시각으로 만들어 냄(5분 간격, 한 대는 오래 안 들어옴) — 실제는 Supabase */
  function demoTrack(req, me) {
    if (!store.track) {
      store.track = [
        { id: 1, plate: '00가0001', device_id: '00가0001', driver_name: '가짜기사1', driver_phone: '', affiliation: '지입', company: '데모업체', ton: '5톤', body_type: '윙바디', memo: '', active: true, base: [37.40, 127.10], stale: 0 },
        { id: 2, plate: '00나0002', device_id: '00나0002', driver_name: '가짜기사2', driver_phone: '', affiliation: '용차', company: '데모업체', ton: '11톤', body_type: '카고', memo: '', active: true, base: [36.35, 127.38], stale: 0, park: 95 },
        { id: 3, plate: '00다0003', device_id: '00다0003', driver_name: '가짜기사3', driver_phone: '', affiliation: '직영', company: '데모업체', ton: '1톤', body_type: '탑차', memo: '앱 꺼짐 예시', active: true, base: [35.18, 129.07], stale: 50 }
      ];
      save();
    }
    // park: 그 분만큼 전부터 한곳에 서 있음(머문 시작 표시 예시)
    var parkAt = function (v) { return v.park ? Math.floor((Date.now() - v.park * 60000) / 300000) * 300000 : Infinity; };
    var at = function (v, t) { t = Math.min(t, parkAt(v)); var k = t / 3.6e6; return { lat: v.base[0] + Math.sin(k + v.id) * 0.08, lng: v.base[1] + Math.cos(k * 0.8 + v.id) * 0.1 }; };
    var view = function (v) {
      var o = {}; Object.keys(v).forEach(function (k) { if (k !== 'base' && k !== 'stale') o[k] = v[k]; });
      if (v.base) { var t = Math.floor((Date.now() - (v.stale || 0) * 60000) / 300000) * 300000, p = at(v, t); o.last_time = new Date(t).toISOString(); o.last_lat = p.lat; o.last_lng = p.lng; o.last_speed = v.park ? 0 : 40; o.last_battery = 70 + v.id * 5; o.stay_since = new Date(Math.min(t, parkAt(v))).toISOString(); }
      else { o.stay_since = null; o.last_time = null; o.last_lat = null; o.last_lng = null; o.last_speed = null; o.last_battery = null; }
      return o;
    };
    store.trackLinks = store.trackLinks || [];
    var list = function () { return { vehicles: store.track.slice().sort(function (a, b) { return a.plate < b.plate ? -1 : 1; }).map(view), appUrl: 'https://demo.supabase.co/functions/v1/track/demo-key', now: new Date().toISOString(), today: today().slice(0, 10),
      links: store.trackLinks.filter(function (l) { return l.date >= today().slice(0, 10); }) }; };
    var norm = function (x) { return String(x || '').replace(/[\s-]/g, '').toUpperCase(); };
    if (req.action === 'track.list') return list();
    if (req.action === 'track.route') {
      var v = store.track.filter(function (x) { return x.id === Number(req.id); })[0];
      if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(String(req.date))) fail('차량과 날짜를 확인해 주세요.');
      if (!v.base) return { points: [] };
      var from = new Date(req.date + 'T06:00:00+09:00').getTime(), end = Math.min(new Date(req.date + 'T19:00:00+09:00').getTime(), Date.now() - (v.stale || 0) * 60000), pts = [];
      for (var t = from; t <= end; t += 300000) { var q = at(v, t); pts.push({ t: new Date(t).toISOString(), lat: q.lat, lng: q.lng, speed: 40, battery: 80 }); }
      return { points: pts };
    }
    if (req.action === 'track.linkMake') {
      var lp = String(req.plate || '').trim(), ld = String(req.date || today().slice(0, 10));
      if (!lp) fail('차량번호를 넣어 주세요.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ld) || ld < today().slice(0, 10)) fail('오늘이나 이후 날짜를 골라 주세요.');
      var lv = store.track.filter(function (y) { return y.plate === lp; })[0];
      if (!lv) { lv = { id: store.track.reduce(function (a, y) { return Math.max(a, y.id); }, 0) + 1, plate: lp, device_id: norm(lp), driver_name: '', driver_phone: '', affiliation: '용차', company: '', ton: '', body_type: '', memo: '' }; store.track.push(lv); }
      lv.active = true; ['driver_name', 'driver_phone', 'company'].forEach(function (k) { var x = String(req[k] || '').trim(); if (x) lv[k] = x; });
      var tk = ''; for (var i = 0; i < 40; i++) tk += '0123456789abcdef'[Math.floor(Math.random() * 16)];
      store.trackLinks.push({ token: tk, vehicle_id: lv.id, date: ld, started_at: null, ended_at: null });
      save(); var lo = list(); lo.token = tk; return lo;
    }
    if (req.action === 'track.linkEnd') {
      store.trackLinks.forEach(function (l) { if (l.token === req.link && !l.ended_at) l.ended_at = new Date().toISOString(); });
      save(); return list();
    }
    if (req.action === 'track.delete') {
      if (me.role !== 'admin') fail('차량 지우기는 관리자만 할 수 있어요.');
      store.track = store.track.filter(function (y) { return y.id !== Number(req.id); });
      store.trackLinks = store.trackLinks.filter(function (l) { return l.vehicle_id !== Number(req.id); });
      save(); return list();
    }
    if (req.action === 'track.save') {
      var x = req.vehicle || {}, plate = String(x.plate || '').trim(), dev = norm(x.device_id || plate), id = Number(x.id) || 0;
      if (!plate) fail('차량번호를 넣어 주세요.');
      if (['', '지입', '직영', '용차'].indexOf(String(x.affiliation || '')) === -1) fail('소속은 지입·직영·용차 중 하나예요.');
      if (store.track.some(function (y) { return y.id !== id && (y.plate === plate || norm(y.device_id) === dev); })) fail('같은 차량번호나 기기 ID가 이미 등록돼 있어요.');
      var row = id ? store.track.filter(function (y) { return y.id === id; })[0] : null;
      if (id && !row) fail('차량을 찾지 못했어요. 새로고침해 주세요.');
      if (!row) { row = { id: store.track.reduce(function (a, y) { return Math.max(a, y.id); }, 0) + 1 }; store.track.push(row); }
      ['driver_name', 'driver_phone', 'affiliation', 'company', 'ton', 'body_type', 'memo'].forEach(function (k) { row[k] = String(x[k] == null ? '' : x[k]).trim(); });
      row.plate = plate; row.device_id = dev; row.active = x.active !== false; if (x.track_mode != null) row.track_mode = x.track_mode === 'work' ? 'work' : 'always';
      save(); return list();
    }
    fail('알 수 없는 요청입니다: ' + req.action);
  }

  window.JoilDemo = {
    call: function (req) {
      return new Promise(function (resolve, reject) {
        setTimeout(function () {
          try { var out = handle(JSON.parse(JSON.stringify(req))); resolve(JSON.parse(JSON.stringify(out))); }
          catch (e) { reject(e); }
        }, req.action === 'quote' ? 450 : req.action === 'quoteBatch' ? 250 + 15 * ((req.pairs || []).length) : 180);
      });
    },
    reset: function () { try { localStorage.removeItem('joil-demo'); } catch (e) { } location.reload(); }
  };
})();
