// 타리프 여러 개: 공식형 운임(기본운임 + (km − 기준 km) × km당, 단위 반올림) · 할증 켜고 끄기 · 전사 기본 · 거래처 기본 · 기록에 타리프 · 다마스·18톤 기본값
// 숫자는 모두 가짜(실제 타리프 아님)
var M = require('../lib/mock.js'), ok = M.ok, call = M.call, r;
require('vm').runInContext(require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'apps-script', 'Calc.js'), 'utf8'), M.ctx);
var X = M.ctx, ss = X.SpreadsheetApp.getActive();
// 시트: 기존 타리프(시연용 9톤 표) · 조회기록 · 주소·경로 캐시 (서울 → 남쪽 지방 100km, 지방 → 지방 95km)
var t = X.joilDummyTariff(), ts = ss.insertSheet('타리프'); ts.d.push(['km'].concat(t.tons)); t.rows.forEach(function (row, i) { ts.d.push([i + 1].concat(row)); });
ss.insertSheet('조회기록').d.push(['일시', '아이디', '이름', '상차지', '하차지', '거리(km)', '비고', '기록ID', '종류', '건수']);
var G = { '서울 가상구 1': [37.5, 127.0, '서울'], '가상도 남쪽 2': [36.5, 127.2, '가상도'], '가상도 아래 3': [36.0, 127.4, '가상도'] }, g = ss.insertSheet('주소캐시'), rc = ss.insertSheet('경로캐시');
g.d.push(['주소(입력)', '위도', '경도', '시도', '찾은 주소', '저장일']); rc.d.push(['경로키', '거리(km)', '통행료', '저장일']);
Object.keys(G).forEach(function (n) { g.d.push([n, G[n][0], G[n][1], G[n][2], n, '2026-11-01 09:00:00']); });
var key = function (a, b) { return G[a][1].toFixed(6) + ',' + G[a][0].toFixed(6) + '>' + G[b][1].toFixed(6) + ',' + G[b][0].toFixed(6) + '#3'; };
var S1 = '서울 가상구 1', P2 = '가상도 남쪽 2', P3 = '가상도 아래 3';
rc.d.push([key(S1, P2), 99.4, 0, '2026-11-01 09:00:00']); rc.d.push([key(P2, P3), 94.2, 0, '2026-11-01 09:00:00']);
var row = function (res, ton) { return res.result.rows.filter(function (x) { return x.ton === ton; })[0]; };

// 기본 설정: 다마스·18톤 (버전 3 전 설정에도 한 번 채움)
var names = X.joilDefaultSettings().tons.map(function (x) { return x.name; });
ok('기본 톤 목록에 다마스(맨 앞)·18톤(25톤 앞)', names[0] === '다마스' && names.indexOf('18톤') === names.indexOf('25톤') - 1, names);
var old = X.joilDefaultSettings(); old.version = 2; old.tons = old.tons.filter(function (x) { return x.name !== '다마스' && x.name !== '18톤'; });
ok('예전 설정에 다마스·18톤 채움', X.joilMergeSettings(old).tons.map(function (x) { return x.name; }).join() === names.join());
var v3 = X.joilDefaultSettings(); v3.tons = v3.tons.filter(function (x) { return x.name !== '다마스'; });
ok('버전 3 설정에서 지운 톤은 다시 안 채움', X.joilMergeSettings(v3).tons[0].name === '1톤');
ok('공식: 5톤 100km = 110,000 + 90 × 850 = 186,500', X.joilFormulaPrice(110000, 850, 100, 10, 100) === 186500);
ok('공식: 1톤 95km = 50,000 + 85 × 600 = 101,000', X.joilFormulaPrice(50000, 600, 95, 10, 100) === 101000);
ok('공식: 기준 km 안은 기본운임 · .5 는 올림', X.joilFormulaPrice(50000, 600, 7, 10, 100) === 50000 && X.joilFormulaPrice(50, 0, 1, 0, 100) === 100 && X.joilFormulaPrice(49, 0, 1, 0, 100) === 0);

// 처음: 기존 타리프만 · 예전처럼 계산
r = call('stf', 'tariffs.list', {});
ok('처음 목록 = 기존 타리프 하나 (직원은 이름만)', r.main === 'default' && r.tariffs.length === 1 && r.tariffs[0].name === '기존 타리프' && !('opt' in r.tariffs[0]), r);
var before = call('stf', 'quote', { origin: S1, dest: P2 });
ok('기존 타리프 견적: 타리프 표시 · 다마스·18톤은 –', before.result.tariff.id === 'default' && row(before, '다마스').total === null && row(before, '18톤').total === null && row(before, '5톤').total > 0, before.error || before.result.tariff);
ok('기존 타리프: 지역 할증(서울) 그대로', before.result.regionTotal > 0);
ok('관리자 경고: 표에 없는 톤은 경고 아님', X.tariffWarn_().tonMismatch === false);
ok('기존 표 저장: 표 톤 칸(9개) 그대로 받음', !call('adm', 'admin.saveTariff', { tariff: JSON.parse(JSON.stringify(t)) }).error && ss.getSheetByName('타리프').d[0].length === 10);

// 공식형 추가 (가짜 숫자)
var DEF = { name: '가짜 거리별', baseKm: 10, unit: 100, opt: { region: false, downhill: false, round: { unit: 100, mode: 'round' } },
  tons: [{ name: '다마스', base: 41000, perKm: 510 }, { name: '1톤', base: 50000, perKm: 600 }, { name: '5톤', base: 110000, perKm: 850 }, { name: '18톤', base: 181000, perKm: 1060 }, { name: '25톤', base: '' }] };
ok('직원은 못 고침', !!call('stf', 'admin.tariffs', { op: 'save', tariff: DEF }).error);
r = call('adm', 'admin.tariffs', { op: 'save', tariff: DEF });
ok('공식형 추가 → T1 · 빈 톤급(25톤)은 빠짐', r.id === 'T1' && r.tariffs[1].tons.length === 4 && r.tariffs[1].opt.region === false, r.error || r);
ok('같은 이름 거절', /같은 이름/.test(call('adm', 'admin.tariffs', { op: 'save', tariff: DEF }).error || ''));
var f = call('stf', 'quote', { origin: S1, dest: P2, tariff: 'T1' });
ok('5톤 100km = 186,500 (지역 할증 끔)', row(f, '5톤').total === 186500 && f.result.regionTotal === 0 && f.result.regionHits.length === 0, f.error || row(f, '5톤'));
ok('18톤·다마스도 계산 · 표에 없는 25톤은 –', row(f, '18톤').total === 181000 + 90 * 1060 && row(f, '다마스').total === 41000 + 90 * 510 && row(f, '25톤').total === null);
ok('결과·기록에 타리프 이름', f.result.tariff.id === 'T1' && f.result.tariff.name === '가짜 거리별');
var f2 = call('stf', 'quote', { origin: P2, dest: P3, tariff: 'T1' });
ok('1톤 95km = 101,000', row(f2, '1톤').total === 101000, row(f2, '1톤'));
var h = call('stf', 'history.get', { recordId: f.recordId });
ok('스냅샷 meta 에 타리프', h.meta.tariff && h.meta.tariff.id === 'T1' && h.meta.tariff.name === '가짜 거리별' && h.meta.ver, h.error || h.meta);

// 옵션: 지역 할증 켜고 최종 1,000원 올림
var D2 = JSON.parse(JSON.stringify(DEF)); D2.id = 'T1'; D2.opt = { region: true, downhill: false, round: { unit: 1000, mode: 'ceil' } };
call('adm', 'admin.tariffs', { op: 'save', tariff: D2 });
var f3 = call('stf', 'quote', { origin: S1, dest: P2, tariff: 'T1' });
ok('지역 할증 켬 + 1,000원 올림', f3.result.regionTotal > 0 && row(f3, '5톤').total === Math.ceil((186500 + f3.result.regionTotal) / 1000) * 1000, row(f3, '5톤'));
ok('설정이 바뀌면 다른 버전', call('stf', 'history.get', { recordId: f3.recordId }).meta.ver !== h.meta.ver);

// 전사 기본 · 거래처 기본 · 지우기
ok('기존 타리프는 못 지움', /지울 수 없/.test(call('adm', 'admin.tariffs', { op: 'delete', id: 'default' }).error || ''));
call('adm', 'admin.tariffs', { op: 'main', id: 'T1' });
ok('타리프를 안 보내면 전사 기본(T1)', call('stf', 'quote', { origin: S1, dest: P2 }).result.tariff.id === 'T1');
ok('없는 타리프 id 도 전사 기본', call('stf', 'quote', { origin: S1, dest: P2, tariff: 'T99' }).result.tariff.id === 'T1');
r = call('adm', 'custs.save', { cust: { name: '가짜상사', tariff: 'T1' } });
ok('거래처 기본 타리프 저장·읽기', r.custs[0].tariff === 'T1' && ss.getSheetByName('거래처').d.every(function (x) { return x.length === ss.getSheetByName('거래처').d[0].length; }), r.error || r.custs);
r = call('adm', 'admin.tariffs', { op: 'delete', id: 'T1' });
ok('지우면 전사 기본은 기존 타리프로', r.main === 'default' && r.tariffs.length === 1);
ok('예전 기록은 그때 타리프 그대로', call('stf', 'history.get', { recordId: f.recordId }).meta.tariff.name === '가짜 거리별');
r = call('adm', 'admin.tariffs', { op: 'save', tariff: { name: '다음', baseKm: 10, unit: 100, opt: { round: { unit: 100 } }, tons: [{ name: '1톤', base: 1, perKm: 1 }] } });
ok('지운 번호는 다시 안 씀', r.id === 'T2', r.id);
ok('견적 기록 줄 너비 그대로', !M.errors.length, M.errors);
