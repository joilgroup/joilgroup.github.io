// 배차검색 기사 메모(024): 오늘 전화완료(두 번 눌러도 한 줄 · 취소해도 기록은 남음 · 지난 날짜는 안 보임) · 기사 비고(계속 남음 · 빈 값 = 지우기) · 배차검색 권한만 · 협력사 막힘 (가짜 데이터)
var L = require('../sb/lib.js'), ok = require('../lib/mock.js').ok;
(async function () {
  var S = await L.boot(); if (!S) { console.log('PASS (건너뜀) 시험용 Postgres 가 없어요'); return; }
  try {
    await L.users(S, [{ id: 'a', name: '관리', role: 'admin', perms: 'quote' }, { id: 's', name: '검색직원', role: 'staff', perms: 'search' }, { id: 'q', name: '견적직원', role: 'staff', perms: 'quote' }, { id: 'p', name: '협력', role: 'partner', perms: 'none', tabs: ['애플'] }]);
    var tok = {}; for (var u of ['a', 's', 'q', 'p']) tok[u] = (await S.call('', 'login', { id: u, password: 'test1234' })).token;
    var K = '01000001111', K2 = '00가2222';
    var m = await S.call(tok.s, 'search.drvMemo', { keys: [K, K2] });
    ok('처음: 빈 목록 · 오늘 날짜', m.ok && !Object.keys(m.notes).length && !Object.keys(m.calls).length && /^\d{4}-\d\d-\d\d$/.test(m.today), m);
    var c = await S.call(tok.s, 'search.drvCall', { key: K, name: '가짜기사' });
    ok('전화완료: 시각·이름', c.ok && /^\d\d:\d\d$/.test(c.call.at) && c.call.by === '검색직원', c);
    var c2 = await S.call(tok.a, 'search.drvCall', { key: K });
    ok('두 번 눌러도 한 줄(먼저 누른 사람 그대로)', c2.call.by === '검색직원' && Number((await S.sql.unsafe('select count(*) n from joil.drv_calls'))[0].n) === 1, c2);
    m = await S.call(tok.a, 'search.drvMemo', { keys: [K, K2] });
    ok('읽기: 오늘 전화 보임 · 다른 기사는 없음', m.calls[K] && m.calls[K].by === '검색직원' && !m.calls[K2], m);
    var un = await S.call(tok.a, 'search.drvCall', { key: K, undo: true });
    var rows = await S.sql.unsafe('select by, undone_at, undone_by from joil.drv_calls');
    ok('취소: 안 보이고 기록은 남음(누가 취소했는지)', un.ok && un.call === null && !(await S.call(tok.s, 'search.drvMemo', { keys: [K] })).calls[K] && rows.length === 1 && rows[0].undone_by === '관리' && rows[0].undone_at, rows);
    await S.call(tok.s, 'search.drvCall', { key: K });
    await S.sql.unsafe("update joil.drv_calls set date = '2000-01-01'");
    ok('지난 날짜 전화완료는 안 보임', !(await S.call(tok.s, 'search.drvMemo', { keys: [K] })).calls[K]);

    var n = await S.call(tok.s, 'search.drvNote', { key: '00가 2222', note: '  금요일 안 감 ', name: '가짜기사2', car: '00가 2222' });
    ok('비고 저장 (키 띄어쓰기 빼고 · 앞뒤 공백 정리)', n.ok && n.key === K2 && n.note.note === '금요일 안 감' && n.note.by === '검색직원' && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(n.note.at), n);
    m = await S.call(tok.a, 'search.drvMemo', { keys: [K2] });
    ok('다른 사람이 읽어도 보임', m.notes[K2] && m.notes[K2].note === '금요일 안 감', m);
    await S.call(tok.a, 'search.drvNote', { key: K2, note: '야간 가능' });
    var mr = (await S.sql.unsafe('select name, car, note, note_by from joil.drv_memo where key = $1', [K2]))[0];
    ok('고치면 덮어씀 · 이름은 빈 값으로 안 지움', mr.note === '야간 가능' && mr.note_by === '관리' && mr.name === '가짜기사2' && mr.car === '00가 2222', mr);
    var d = await S.call(tok.s, 'search.drvNote', { key: K2, note: '' });
    ok('빈 값 = 지우기', d.ok && d.note === null && !(await S.call(tok.s, 'search.drvMemo', { keys: [K2] })).notes[K2]);
    ok('빈 키 거절', !(await S.call(tok.s, 'search.drvNote', { key: ' ', note: 'x' })).ok);
    ok('비고 500자까지', (await S.call(tok.s, 'search.drvNote', { key: K, note: 'ㄱ'.repeat(600) })).note.note.length === 500);

    var q = await S.call(tok.q, 'search.drvMemo', { keys: [K] });
    ok('배차검색 권한 없는 직원 막힘', !q.ok && /배차검색 권한/.test(q.error), q);
    ok('협력사 막힘', !(await S.call(tok.p, 'search.drvCall', { key: K })).ok && !(await S.call(tok.p, 'search.drvMemo', { keys: [K] })).ok);
  } finally { await S.stop(); }
})().catch(function (e) { ok('실행 오류', false, e.stack || String(e)); });
