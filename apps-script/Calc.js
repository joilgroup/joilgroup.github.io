/**
 * JOIL — 견적 계산 핵심 로직 (공용)
 *
 * 이 파일은 두 곳에서 똑같이 쓰입니다.
 *  1) 구글 Apps Script 프로젝트에 "Calc" 파일로 붙여넣어 실제 계산에 사용
 *  2) 웹 화면의 데모 모드에서 그대로 불러와 사용
 * 브라우저 전용 / Apps Script 전용 기능을 쓰지 않는 순수 함수만 둡니다.
 *
 * 계산 구조
 *  - 톤수별 견적 = 타리프 + 지역 할증(상·하차지 합산) + 하행 할증 + 특수 추가운임(고른 것만)
 *  - 밀크런     = 기준 톤수 1개의 유류비 + 통행료 (편도 / 왕복)
 */

var JOIL_TONS = ['1톤', '1.4톤', '2.5톤', '3.5톤', '5톤', '8톤', '11톤', '14톤', '25톤']; // 시연용 임의 타리프 표의 톤 칸 (다마스·18톤은 표에 없음 → '–')

function joilDefaultSettings() {
  return {
    version: 3, // 3: 다마스·18톤 추가
    maxKm: 600,
    kmRounding: 'ceil', // ceil 올림 | round 반올림 | floor 내림
    priceRounding: { unit: 1000, mode: 'round' },
    regionRules: [
      { name: '서울', amount: 10000, target: 'sido', keywords: ['서울'] },
      { name: '강원', amount: 20000, target: 'sido', keywords: ['강원'] },
      { name: '전라권', amount: 20000, target: 'sido', keywords: ['전북', '전남', '전라', '광주'] },
      { name: '경상권', amount: 10000, target: 'sido', keywords: ['경북', '경남', '경상', '부산', '대구', '울산'] },
      { name: '오지', amount: 30000, target: 'address', keywords: [] }
    ],
    downhill: { enabled: true, minKm: 200, percent: 0 },
    fuel: { mode: 'manual', manualPrice: 1500 },
    milkrun: { baseTon: '5톤', roundTrip: false },
    batch: { maxRows: 1000 },
    snapshot: { retentionDays: 90 },
    tons: [
      { name: '다마스', tollClass: 1, kmPerL: 10 },
      { name: '1톤', tollClass: 1, kmPerL: 9 },
      { name: '1.4톤', tollClass: 1, kmPerL: 8 },
      { name: '2.5톤', tollClass: 2, kmPerL: 6.5 },
      { name: '3.5톤', tollClass: 2, kmPerL: 6 },
      { name: '5톤', tollClass: 3, kmPerL: 4.5 },
      { name: '8톤', tollClass: 3, kmPerL: 4 },
      { name: '11톤', tollClass: 4, kmPerL: 3.5 },
      { name: '14톤', tollClass: 4, kmPerL: 3.2 },
      { name: '18톤', tollClass: 5, kmPerL: 2.6 },
      { name: '25톤', tollClass: 5, kmPerL: 2.8 }
    ],
    quoteFooter: '※ 부가세 별도 / 대기·수작업 발생 시 별도 협의',
    // 특수 추가운임: 톤수별 금액(amount) 또는 타리프의 %(percent). 금액은 관리자 화면에서 넣음
    specials: ['냉동', '냉장', '위험물', '유독물', '리프트', '무진동', '야간상차', '수작업', '구내이송', '파렛 폐기'].map(function (n, i) {
      return { id: 'sp' + (i + 1), name: n, mode: 'amount', values: {} };
    })
  };
}

/** 특수 추가운임 한 톤수 금액 (기본 타리프 기준) */
function joilSpecialAmount(sp, ton, base) {
  var v = Number((sp.values || {})[ton]) || 0;
  if (!v || base == null) return 0;
  return sp.mode === 'percent' ? Math.round(base * v / 100) : v;
}

/** 저장된 설정에 빠진 항목이 있으면 기본값으로 채우고, 없어진 항목은 버립니다. */
function joilMergeSettings(saved) {
  var d = joilDefaultSettings();
  if (!saved) return d;
  var out = {};
  for (var k in d) out[k] = saved.hasOwnProperty(k) ? saved[k] : d[k];
  ['priceRounding', 'downhill', 'fuel', 'milkrun', 'batch', 'snapshot'].forEach(function (k) {
    var merged = {};
    for (var x in d[k]) merged[x] = (out[k] && out[k].hasOwnProperty(x)) ? out[k][x] : d[k][x];
    out[k] = merged;
  });
  // 버전 3 전에 저장된 설정: 다마스(맨 앞)·18톤(25톤 앞)을 한 번 채움 — 그 뒤 관리자가 지우면 그대로
  if (Number(saved.version || 0) < 3 && Array.isArray(out.tons)) {
    out.tons = out.tons.slice();
    d.tons.forEach(function (t, i) {
      if (joilFindTon(out, t.name)) return;
      var next = d.tons[i + 1], at = next ? out.tons.map(function (x) { return x.name; }).indexOf(next.name) : -1;
      if (at === -1) out.tons.push(t); else out.tons.splice(at, 0, t);
    });
  }
  if (!joilFindTon(out, out.milkrun.baseTon)) out.milkrun.baseTon = out.tons[0].name;
  out.version = d.version;
  return out;
}

function joilFindTon(settings, name) {
  for (var i = 0; i < settings.tons.length; i++) if (settings.tons[i].name === name) return settings.tons[i];
  return null;
}

/** 개발·시연용 임의 타리프 (실제 단가 아님). rows[km-1][톤수 index] */
function joilDummyTariff() {
  var base = [45000, 50000, 65000, 75000, 95000, 120000, 150000, 175000, 230000];
  var perKm = [900, 1000, 1250, 1400, 1700, 2100, 2500, 2800, 3500];
  var rows = [];
  for (var km = 1; km <= 600; km++) {
    var row = [];
    for (var i = 0; i < base.length; i++) {
      row.push(Math.round((base[i] + perKm[i] * km) / 1000) * 1000);
    }
    rows.push(row);
  }
  return { tons: JOIL_TONS.slice(), rows: rows };
}

function joilRound(value, unit, mode) {
  unit = Number(unit) || 1;
  var fn = mode === 'ceil' ? Math.ceil : mode === 'floor' ? Math.floor : Math.round;
  return fn(value / unit) * unit;
}

/** 주소 캐시 키: 공백을 정리해서 같은 주소는 같은 키가 되도록 */
function joilNormalizeAddress(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

/** 한 지점(상차지 또는 하차지)에 해당하는 지역 할증 목록 */
function joilMatchRegions(point, rules) {
  var hits = [];
  (rules || []).forEach(function (rule) {
    var text = rule.target === 'address' ? (point.address || '') : (point.sido || point.address || '');
    var matched = (rule.keywords || []).some(function (kw) {
      kw = String(kw || '').trim();
      return kw && text.indexOf(kw) !== -1;
    });
    if (matched) hits.push({ name: rule.name, amount: Number(rule.amount) || 0 });
  });
  return hits;
}

/**
 * 견적 계산
 * @param {Object} input
 *   origin / dest : { lat, lng, sido, address }
 *   distanceKm    : 실제 경로 거리 (km, 소수 가능, 편도)
 *   toll          : 기준 톤수 차종의 편도 통행료 (원)
 *   dieselPrice   : 경유가 (원/L)
 *   baseTon       : 밀크런 기준 톤수 이름 (없으면 관리자 기본값)
 * @param {Object} settings  joilMergeSettings 결과
 * @param {Object} tariff    { tons: [...], rows: [[...], ...] }
 */
function joilComputeQuote(input, settings, tariff) {
  var s = settings, opt = joilTariffOpt(tariff), pr = opt.round || s.priceRounding;
  var rawKm = Number(input.distanceKm) || 0;
  var kmFn = s.kmRounding === 'round' ? Math.round : s.kmRounding === 'floor' ? Math.floor : Math.ceil;
  var km = Math.max(1, kmFn(rawKm));
  var maxKm = Number(s.maxKm) || 600;
  var overMax = km > maxKm || km > tariff.rows.length;

  var isDownhill = Number(input.dest.lat) < Number(input.origin.lat);
  var downhillApplies = !!(opt.downhill && s.downhill.enabled && isDownhill && km >= Number(s.downhill.minKm) && Number(s.downhill.percent) > 0);

  var regionHits = [];
  if (opt.region) {
  joilMatchRegions(input.origin, s.regionRules).forEach(function (h) { regionHits.push({ point: '상차지', name: h.name, amount: h.amount }); });
  joilMatchRegions(input.dest, s.regionRules).forEach(function (h) { regionHits.push({ point: '하차지', name: h.name, amount: h.amount }); });
  }
  var regionTotal = regionHits.reduce(function (sum, h) { return sum + h.amount; }, 0);

  var rows = s.tons.map(function (t) {
    var col = tariff.tons.indexOf(t.name);
    var base = (!overMax && col !== -1) ? Number(tariff.rows[km - 1][col]) || 0 : null;
    var downhill = (base != null && downhillApplies) ? Math.round(base * Number(s.downhill.percent) / 100) : 0;
    var special = 0;
    (input.specials || []).forEach(function (sp) { special += joilSpecialAmount(sp, t.name, base); });
    var total = base == null ? null : joilRound(base + regionTotal + downhill + special, pr.unit, pr.mode);
    return { ton: t.name, tariff: base, region: regionTotal, downhill: downhill, special: special, total: total };
  });

  // 밀크런: 기준 톤수 하나로 유류비 + 통행료
  var baseTon = joilFindTon(s, input.baseTon) || joilFindTon(s, s.milkrun.baseTon) || s.tons[0];
  var trips = s.milkrun.roundTrip ? 2 : 1;
  var diesel = Number(input.dieselPrice) || 0;
  var mrKm = rawKm * trips;
  var liters = Number(baseTon.kmPerL) > 0 ? mrKm / Number(baseTon.kmPerL) : 0;
  var fuel = Math.round(liters * diesel / 10) * 10;
  var toll = Math.round((Number(input.toll) || 0) * trips / 10) * 10;

  return {
    distanceKm: Math.round(rawKm * 10) / 10,
    km: km,
    tariff: { id: (tariff && tariff.id) || JOIL_TARIFF_DEFAULT, name: (tariff && tariff.name) || '' },
    rounding: { unit: Number(pr.unit) || 1, mode: pr.mode || 'round' }, // 엑셀 수식도 이 반올림으로
    overMax: overMax,
    maxKm: maxKm,
    direction: isDownhill ? '하행' : '상행',
    downhillApplied: downhillApplies,
    downhillPercent: downhillApplies ? Number(s.downhill.percent) : 0,
    regionHits: regionHits,
    regionTotal: regionTotal,
    specials: (input.specials || []).map(function (sp) { return { id: sp.id, name: sp.name, mode: sp.mode, values: sp.values || {}, cust: sp.cust || '' }; }),
    rows: rows,
    milkrun: {
      ton: baseTon.name,
      tollClass: Number(baseTon.tollClass) || 1,
      kmPerL: Number(baseTon.kmPerL) || 0,
      roundTrip: trips === 2,
      distanceKm: Math.round(mrKm * 10) / 10,
      liters: Math.round(liters * 10) / 10,
      dieselPrice: diesel,
      fuel: fuel,
      toll: toll,
      total: fuel + toll
    }
  };
}

/** 관리자 페이지에서 저장하기 전 타리프 검증 */
function joilValidateTariff(tariff, tonCount, maxKm) {
  if (!tariff || !Array.isArray(tariff.rows)) return '타리프 형식이 올바르지 않습니다.';
  if (tariff.rows.length < maxKm) return '타리프는 1km~' + maxKm + 'km까지 ' + maxKm + '줄이 필요합니다. (현재 ' + tariff.rows.length + '줄)';
  for (var i = 0; i < tariff.rows.length; i++) {
    var r = tariff.rows[i];
    if (!Array.isArray(r) || r.length !== tonCount) return (i + 1) + 'km 줄의 칸 수가 ' + tonCount + '개가 아닙니다.';
    for (var j = 0; j < r.length; j++) {
      var v = Number(r[j]);
      if (!isFinite(v) || v < 0) return (i + 1) + 'km, ' + (j + 1) + '번째 톤수 값이 숫자가 아닙니다.';
    }
  }
  return null;
}

/* ───────────── 타리프 여러 개 ─────────────
 * 'default' = 시트 '타리프'(km × 톤 표, 예전 그대로) · 공식형 = 톤급마다 '기준km 이하 기본운임'과 'km당 단가'로 표를 만듦
 * 저장 형식(스크립트 속성 TARIFFS): { main: 전사 기본 id, list: [{ id, name, kind: 'table'|'formula', tons: [{ name, base, perKm }], baseKm, unit, opt }] }
 * opt = { region: 지역 할증, downhill: 하행 할증, round: { unit, mode } | null(관리자 기본 설정의 금액 반올림) }
 */
var JOIL_TARIFF_DEFAULT = 'default';

function joilTariffOpt(t) {
  var o = (t && t.opt) || {}, r = o.round;
  return { region: o.region !== false, downhill: o.downhill !== false, round: r && Number(r.unit) > 0 ? { unit: Number(r.unit), mode: r.mode === 'ceil' || r.mode === 'floor' ? r.mode : 'round' } : null };
}

/** 저장된 값 → 늘 '기존 타리프'가 맨 앞인 목록 */
function joilTariffList(saved) {
  saved = saved || {};
  var list = Array.isArray(saved.list) ? saved.list : [], def = null, rest = [];
  list.forEach(function (t) { if (!t || !t.id) return; if (t.id === JOIL_TARIFF_DEFAULT) def = t; else if (t.kind === 'formula') rest.push(t); });
  def = { id: JOIL_TARIFF_DEFAULT, name: (def && def.name) || '기존 타리프', kind: 'table', opt: joilTariffOpt(def) };
  var all = [def].concat(rest.map(function (t) { return { id: t.id, name: t.name, kind: 'formula', tons: t.tons || [], baseKm: Number(t.baseKm) || 0, unit: Number(t.unit) || 100, opt: joilTariffOpt(t) }; }));
  var main = all.some(function (t) { return t.id === saved.main; }) ? saved.main : JOIL_TARIFF_DEFAULT;
  return { main: main, list: all };
}

/** id → 타리프 정의 (없거나 지워졌으면 전사 기본) */
function joilTariffPick(saved, id) {
  var L = joilTariffList(saved), hit = null;
  L.list.forEach(function (t) { if (t.id === String(id || '')) hit = t; });
  if (!hit) L.list.forEach(function (t) { if (t.id === L.main) hit = t; });
  return hit;
}

/** 견적 권한 직원용: 이름만 (금액 없음) */
function joilTariffNames(saved) {
  var L = joilTariffList(saved);
  return { main: L.main, tariffs: L.list.map(function (t) { return { id: t.id, name: t.name, kind: t.kind }; }) };
}

/** 공식형 한 칸: ROUND((기본운임 + MAX(0, km − 기준km) × km당) / 단위) × 단위 (엑셀 ROUND 처럼 .5 는 올림) */
function joilFormulaPrice(base, perKm, km, baseKm, unit) {
  unit = Number(unit) || 100;
  var v = Number(base) + Math.max(0, km - Number(baseKm)) * Number(perKm);
  return Math.floor(v / unit + 0.5 + 1e-9) * unit;
}

/** 공식형 → 계산용 표 { id, name, tons, rows[km-1][톤], opt } */
function joilFormulaTable(t, maxKm) {
  var tons = (t.tons || []), rows = [];
  for (var km = 1; km <= maxKm; km++) rows.push(tons.map(function (x) { return joilFormulaPrice(x.base, x.perKm, km, t.baseKm, t.unit); }));
  return { id: t.id, name: t.name, tons: tons.map(function (x) { return x.name; }), rows: rows, opt: joilTariffOpt(t) };
}

/**
 * 관리자 고치기: req.op = 'save'(공식형 추가·고치기, 기존 타리프는 이름·할증만) | 'delete' | 'main'
 * → { saved } 또는 { error }
 */
function joilTariffsApply(saved, req, tonNames) {
  var L = joilTariffList(saved), list = L.list.slice(), main = L.main, op = String(req.op || ''), seq = Number((saved || {}).seq) || 0;
  var find = function (id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return i; return -1; };
  var pack = function () { return { saved: { main: main, seq: seq, list: list } }; };
  if (op === 'main') { if (find(String(req.id)) === -1) return { error: '타리프를 찾을 수 없어요.' }; main = String(req.id); return pack(); }
  if (op === 'delete') {
    var di = find(String(req.id));
    if (di === -1) return { error: '타리프를 찾을 수 없어요.' };
    if (list[di].id === JOIL_TARIFF_DEFAULT) return { error: '기존 타리프는 지울 수 없어요.' };
    list.splice(di, 1); if (main === String(req.id)) main = JOIL_TARIFF_DEFAULT; return pack();
  }
  if (op !== 'save') return { error: '알 수 없는 요청입니다.' };
  var t = req.tariff || {}, name = String(t.name || '').trim().slice(0, 40);
  if (!name) return { error: '타리프 이름을 넣으세요.' };
  var id = String(t.id || ''), at = id ? find(id) : -1;
  if (id && at === -1) return { error: '타리프를 찾을 수 없어요.' };
  if (list.some(function (x) { return x.name === name && x.id !== id; })) return { error: '같은 이름의 타리프가 이미 있어요.' };
  var o = t.opt || {}, opt = { region: !!o.region, downhill: !!o.downhill, round: null };
  if (id === JOIL_TARIFF_DEFAULT) { list[at] = { id: id, name: name, kind: 'table', opt: opt }; return pack(); }
  var r = o.round || {}, ru = Number(r.unit);
  if (!(ru >= 1 && ru <= 100000)) return { error: '최종 반올림 단위가 올바르지 않아요.' };
  opt.round = { unit: ru, mode: r.mode === 'ceil' || r.mode === 'floor' ? r.mode : 'round' };
  var baseKm = Number(t.baseKm), unit = Number(t.unit);
  if (!(baseKm >= 0 && baseKm <= 200)) return { error: '기준 km가 올바르지 않아요.' };
  if (!(unit >= 1 && unit <= 100000)) return { error: '반올림 단위가 올바르지 않아요.' };
  var seen = {}, tons = [], bad = null;
  (Array.isArray(t.tons) ? t.tons : []).forEach(function (x) {
    if (bad) return;
    var tn = String(x && x.name || ''), b = Number(x.base), p = Number(x.perKm);
    if (x.base === '' || x.base == null) return; // 빈 톤급 = 이 타리프에 없음
    if ((tonNames || []).indexOf(tn) === -1) { bad = '"' + tn + '" 톤수가 기본 설정에 없어요.'; return; }
    if (seen[tn]) { bad = tn + ' 톤수가 두 번 있어요.'; return; }
    if (!isFinite(b) || b < 0 || b > 100000000 || !isFinite(p) || p < 0 || p > 1000000) { bad = tn + ' 금액이 올바르지 않아요.'; return; }
    seen[tn] = true; tons.push({ name: tn, base: b, perKm: p });
  });
  if (bad) return { error: bad };
  if (!tons.length) return { error: '톤급을 하나 이상 넣으세요.' };
  tons.sort(function (a, b) { return tonNames.indexOf(a.name) - tonNames.indexOf(b.name); });
  // 새 id = T1, T2 … (지운 번호는 다시 안 씀 — 그 번호를 기본으로 쓰던 거래처가 엉뚱한 타리프로 가지 않게)
  if (!id) { list.forEach(function (x) { var m = /^T(\d+)$/.exec(x.id); if (m) seq = Math.max(seq, Number(m[1])); }); id = 'T' + (++seq); at = list.length; }
  list[at] = { id: id, name: name, kind: 'formula', tons: tons, baseKm: baseKm, unit: unit, opt: opt };
  var out = pack(); out.id = id; return out;
}
