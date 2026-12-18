/**
 * JOIL 조일그룹 견적·실적 시스템 — 서버 (구글 Apps Script)
 *
 * 설치 방법은 저장소의 SETUP.md 를 보세요.
 * 이 코드는 대리님 구글 계정에서 실행되며, 단가표·계정·API 키는
 * 이 스프레드시트와 스크립트 속성에만 저장됩니다. (GitHub에는 올라가지 않음)
 */

var SHEET_TARIFF = '타리프';
var SHEET_USERS = '계정';
var SHEET_LOG = '조회기록';
var SESSION_SECONDS = 6 * 60 * 60; // 6시간
var LOGIN_MAX_FAIL = 5;
var HASH_ROUNDS = 300;
var TZ = 'Asia/Seoul';

var USER_COLS = ['아이디', '이름', '권한', '사용여부', '비밀번호해시', '솔트', '비밀번호변경필요', '생성일', '마지막로그인', '메뉴권한', '배차탭'];

/* 메뉴 권한: quote(견적 계산·조회기록·견적모음), analysis(매출매입 분석). 관리자는 전부. */
var PERMS = ['quote', 'analysis', 'search', 'track']; // track = 차량 위치
function permsOf_(role, raw) {
  if (role === 'admin') return ['quote', 'analysis', 'search', 'track', 'admin'];
  if (role === 'partner') return ['dispatch']; // 협력사: 배차시트만
  if (raw == null || raw === '') return ['quote']; // 예전에 만든 계정은 견적만
  return String(raw).split(',').map(function (x) { return x.trim(); }).filter(function (x) { return PERMS.indexOf(x) !== -1; });
}
function requirePerm_(session, perm) {
  if (session.perms.indexOf(perm) === -1) throw new Error({ analysis: '분석 메뉴 권한이 없습니다. 관리자에게 요청하세요.', search: '배차검색 권한이 없습니다. 관리자에게 요청하세요.', track: '차량 위치 권한이 없습니다. 관리자에게 요청하세요.' }[perm] || '견적 메뉴 권한이 없습니다. 관리자에게 요청하세요.');
}

/* ───────────── 메뉴 & 초기 설정 ───────────── */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('조일그룹 시스템')
    .addItem('초기 설정 (처음 한 번)', 'setup')
    .addItem('관리자 비밀번호 초기화', 'resetAdminPassword')
    .addItem('유가 자동 기록 켜기', 'installDieselTrigger')
    .addItem('서류함 준비 (드라이브 권한)', 'setupDocs')
    .addItem('공휴일 받기 (캘린더 권한)', 'setupHolidays')
    .addItem('주간 요약 메일 켜기 (메일 권한)', 'installWeeklyTrigger')
    .addItem('서버 이전: 무료 자동 백업 켜기 (전환 뒤)', 'installSbBackupTrigger')
    .addToUi();
}

/** 처음 한 번 실행: 시트 생성, 임의 타리프, 기본 설정, 관리자 계정 */
function setup() {
  var ss = SpreadsheetApp.getActive();
  var props = PropertiesService.getScriptProperties();

  if (!ss.getSheetByName(SHEET_TARIFF)) {
    writeTariff_(joilDummyTariff());
  }
  if (!ss.getSheetByName(SHEET_USERS)) {
    var us = ss.insertSheet(SHEET_USERS);
    us.getRange(1, 1, 1, USER_COLS.length).setValues([USER_COLS]).setFontWeight('bold');
    us.setFrozenRows(1);
  }
  if (!ss.getSheetByName(SHEET_LOG)) {
    var ls = ss.insertSheet(SHEET_LOG);
    ls.getRange(1, 1, 1, LOG_HEADER.length).setValues([LOG_HEADER]).setFontWeight('bold');
    ls.setFrozenRows(1);
  }
  if (!props.getProperty('SETTINGS')) {
    props.setProperty('SETTINGS', JSON.stringify(joilDefaultSettings()));
  }

  var msg;
  if (!findUser_('admin')) {
    var temp = randomPassword_();
    createUserRow_('admin', '관리자', 'admin', temp);
    msg = '초기 설정 완료!\n\n관리자 아이디: admin\n임시 비밀번호: ' + temp + '\n\n첫 로그인 때 비밀번호를 바꾸게 됩니다. 이 창을 닫기 전에 적어 두세요.';
  } else {
    msg = '이미 설정되어 있습니다. (관리자 계정 있음)';
  }
  notify_(msg);
}

function resetAdminPassword() {
  var temp = randomPassword_();
  var u = findUser_('admin');
  if (!u) { notify_('admin 계정이 없습니다. 먼저 "초기 설정"을 실행하세요.'); return; }
  setPassword_(u.row, temp, true);
  setUserCell_(u.row, '사용여부', '사용');
  dropUserCache_('admin');
  notify_('admin 임시 비밀번호: ' + temp);
}

function notify_(msg) {
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* 편집기에서 실행하면 실행 로그에서 확인 */ }
}

/* ───────────── 웹 요청 처리 ───────────── */

function doGet() {
  return ContentService.createTextOutput('조일그룹 견적·실적 시스템 서버가 정상 작동 중입니다.');
}

function doPost(e) {
  var out, t0 = Date.now(), act = '';
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); act = String(req.action || '');
    out = handle_(req);
    out.ok = true;
  } catch (err) {
    out = { ok: false, error: (err && err.message) || String(err) };
  }
  var ms = Date.now() - t0; out.ms = ms;
  if (ms > 3000) try { console.log('느린 요청 ' + act + ' ' + ms + 'ms'); } catch (e2) { /* 기록 실패는 무시 */ } // Apps Script '실행' 기록에서 어떤 요청이 느린지 보려고
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(req) {
  CAL_LINK_ = null;
  var action = String(req.action || '');
  if (action === 'login') return login_(req.id, req.password, req.keep);
  if (action === 'drv.get') return drvGet_(req.t);
  if (action === 'drv.upload') return drvUpload_(req);
  if (action === 'drv.photo') return drvPhoto_(req);
  if (/^int\./.test(action)) return sbInternal_(req); // Supabase 서버가 사진·좌표를 맡길 때 (비밀값 확인)

  var session = requireSession_(req.token);
  var allowedBeforeChange = ['me', 'logout', 'changePassword', 'publicSettings'];
  if (session.mustChange && allowedBeforeChange.indexOf(action) === -1) throw new Error('임시 비밀번호입니다. 비밀번호를 먼저 변경하세요.');
  if (session.role === 'partner') return partnerHandle_(session, action, req);
  switch (action) {
    case 'me': return { user: session, settings: publicSettings_() };
    case 'logout': CacheService.getScriptCache().remove('S_' + req.token); try { PropertiesService.getScriptProperties().deleteProperty(keepKey_(req.token)); } catch (e) {} return {};
    case 'changePassword': return changePassword_(session, req.current, req.next);
    case 'publicSettings': return { settings: publicSettings_() };
    case 'info.diesel': return dieselAll_();
    case 'info.news': return news_(!!req.force && session.role === 'admin');
    case 'info.weather': return weather_();
    case 'stock.quotes': return stockQuotes_(req.codes);
    case 'stock.search': return stockSearch_(req.q);
    case 'stock.chart': return stockChart_(req.code);
    case 'cal.all': return calAll_(session);
    case 'cal.eventSave': return eventSave_(session, req);
    case 'cal.eventDelete': return eventDelete_(session, req.id);
    case 'cal.taskSave': return taskSave_(session, req);
    case 'cal.taskDelete': return taskDelete_(session, req.id);
    case 'cal.taskDone': return taskDone_(session, req);
    case 'cal.leaveSave': return leaveSave_(session, req);
    case 'cal.leaveDelete': return leaveDelete_(session, req.id);
    case 'staff.list': if (session.role !== 'admin') throw new Error('관리자만 사용할 수 있습니다.'); return { staff: calStaff_(), accounts: listUsers_().map(function (u) { return { id: String(u.id), name: String(u.name), active: u.active }; }) };
    case 'staff.save': if (session.role !== 'admin') throw new Error('관리자만 사용할 수 있습니다.'); return staffSave_(session, req);
    case 'work.list': return workList_(session, req);
    case 'work.stamp': return { stamp: workStamp_(workWho_(session, req.uid)) };
    case 'work.op': return workOp_(session, req);
    case 'notice.list': return { notices: noticesList_() };
    case 'notice.save': return noticeSave_(session, req);
    case 'notice.delete': return noticeDelete_(session, req.id);
    case 'weekly.get': return { weekly: weekly_(req.week, session) };
    case 'weekly.send': if (session.role !== 'admin') throw new Error('관리자만 사용할 수 있습니다.'); return weeklySend_(req.week, req.onlyMe ? session : null);
    case 'cal.dutyRuleSave': if (session.role !== 'admin') throw new Error('관리자만 사용할 수 있습니다.'); return dutyRuleSave_(session, req);
    case 'cal.dutyRuleDelete': if (session.role !== 'admin') throw new Error('관리자만 사용할 수 있습니다.'); return dutyRuleDelete_(session, req.id);
    case 'cal.dutyOverride': return dutyOverride_(session, req);
    case 'cal.import': if (session.role !== 'admin') throw new Error('관리자만 사용할 수 있습니다.'); return calImport_(session, req);
    case 'cal.grantsSave': if (session.role !== 'admin') throw new Error('관리자만 사용할 수 있습니다.'); return grantsSave_(session, req);
    case 'cal.refreshHolidays': if (session.role !== 'admin') throw new Error('관리자만 사용할 수 있습니다.'); return { result: refreshHolidays_(), cal: calAll_(session) };
    case 'cal.companyHolidays': if (session.role !== 'admin') throw new Error('관리자만 사용할 수 있습니다.'); saveCompanyHolidays_(req.list); return calAll_(session);
  }

  var QUOTE_ACTIONS = ['dieselPrice', 'quote', 'quoteBatch', 'tariffs.list', 'history.list', 'history.get', 'quotes.save', 'quotes.list', 'quotes.get', 'quotes.update', 'quotes.delete',
    'docs.list', 'docs.upload', 'docs.update', 'docs.get', 'docs.zip', 'docs.delete', 'addr.list', 'companies', 'diesel.recent', 'quotes.addRoutes', 'rates.list', 'rates.get', 'rates.upload', 'rates.saveSpecials',
    'reqs.list', 'reqs.get', 'reqs.save', 'reqs.upload', 'reqs.file', 'reqs.fileDelete', 'reqs.zip', 'reqs.delete', 'reqs.stepSave', 'reqs.stepDelete', 'reqs.import', 'custs.list', 'custs.save', 'custs.delete', 'manual.list', 'manual.save', 'manual.delete', 'manual.upload', 'manual.file', 'manual.fileDelete', 'inq.list', 'inq.save', 'inq.delete', 'owners.list', 'owners.save', 'owners.delete', 'dispatch.day', 'dispatch.month', 'dispatch.dayAll', 'dispatch.monthAll', 'dispatch.stamp', 'dispatch.tabs', 'dispatch.tabsSave', 'dispatch.import', 'dispatch.save', 'dispatch.deleteOrders', 'dispatch.note', 'dispatch.copyOrders', 'dispatch.moveOrders', 'dispatch.editOrder', 'dispatch.rates', 'dispatch.ratesSave', 'dispatch.mapSave', 'dispatch.map', 'dispatch.price', 'dispatch.priceSave', 'dispatch.codes', 'dispatch.codesSave', 'dispatch.must', 'dispatch.mustSave', 'dispatch.notes', 'dispatch.notesSave', 'dispatch.geo', 'dispatch.receipt', 'loading.list', 'loading.save', 'loading.delete', 'loading.photo', 'loading.photoAdd', 'loading.photoCap', 'loading.photoDelete', 'drivers.list', 'drivers.save', 'drivers.delete', 'dest.list', 'dest.save', 'loading.bulk', 'drivers.bulk'];
  if (QUOTE_ACTIONS.indexOf(action) !== -1) requirePerm_(session, 'quote');
  // 배차검색도 분석 데이터(월별 엑셀)를 같이 씀
  if (action === 'analysis.index' || action === 'analysis.load') { if (session.perms.indexOf('analysis') === -1 && session.perms.indexOf('search') === -1) requirePerm_(session, 'analysis'); }
  if (/^notes\./.test(action)) requirePerm_(session, 'analysis');
  if (/^track\./.test(action) && session.role !== 'admin') requirePerm_(session, 'track'); // 관리자는 예전에 로그인한 세션(권한 목록에 track 없음)도 바로
  switch (action) {
    case 'track.list': return trackList_();
    case 'track.route': return trackRoute_(req.id, req.date);
    case 'track.save': return trackSave_(req.vehicle || {});
    case 'track.delete': return trackDelete_(session, req.id);
    case 'track.linkMake': return trackLinkMake_(session, req);
    case 'track.linkEnd': return trackLinkEnd_(req.link); // token 은 로그인 토큰이라 이름을 link 로
    case 'analysis.index': return analysisIndex_(session);
    case 'analysis.load': return analysisLoad_(req.keys);
    case 'dieselPrice': return dieselPrice_();
    case 'quote': return quote_(session, req);
    case 'quoteBatch': return quoteBatch_(session, req);
    case 'tariffs.list': return tariffsOut_(session);
    case 'history.list': return historyList_(session, req);
    case 'history.get': return historyGet_(session, req.recordId);
    case 'quotes.save': return quotesSave_(session, req);
    case 'quotes.list': return quotesList_(session, req);
    case 'quotes.get': return quotesGet_(session, req.id);
    case 'quotes.update': return quotesUpdate_(session, req.id, req.patch);
    case 'quotes.delete': return quotesDelete_(session, req.id);
    case 'quotes.addRoutes': return quotesAddRoutes_(session, req);
    case 'rates.list': return ratesList_();
    case 'rates.get': return ratesGet_(req.cust);
    case 'rates.upload': return ratesUpload_(session, req);
    case 'rates.saveSpecials': return saveCustSpecials_(req.cust, req.specials);
    case 'manual.list': return manualList_();
    case 'manual.save': return manualSave_(session, req);
    case 'manual.delete': return manualDelete_(session, req.id);
    case 'manual.upload': return manualUpload_(session, req);
    case 'manual.file': return manualFile_(req.fileId);
    case 'manual.fileDelete': return manualFileDelete_(session, req.fileId);
    case 'inq.list': return inqList_();
    case 'inq.save': return inqSave_(session, req);
    case 'inq.delete': return inqDelete_(session, req.id);
    case 'dispatch.day': return dispScrub_(dispDay_(req.cust, req.date), session);
    case 'dispatch.month': return dispScrub_(dispMonth_(req.cust, req.ym), session);
    case 'dispatch.dayAll': return dispScrub_(dispMulti_(req.keys, function (k) { return dispDay_(k, req.date); }), session);
    case 'dispatch.monthAll': return dispScrub_(dispMulti_(req.keys, function (k) { return dispMonth_(k, req.ym); }), session);
    case 'dispatch.tabs': return { tabs: dispTabs_(req.cust) };
    case 'dispatch.tabsSave': return dispTabsSave_(req);
    case 'dispatch.import': var imr = dispImport_(session, req); Object.keys(imr.dates || {}).forEach(function (d) { dispTouch_(req.cust, d); }); return imr;
    case 'dispatch.save': return dispScrub_(dispSave_(session, req), session);
    case 'dispatch.stamp': return { stamps: dispStamps_(req.keys, req.date) };
    case 'dispatch.deleteOrders': return dispTouched_(req, dispDeleteOrders_(session, req));
    case 'dispatch.note': return dispTouched_(req, dispNote_(req));
    case 'dispatch.copyOrders': var cpr = dispCopyOrders_(session, req); dispTouch_(req.cust, req.toDate); return dispTouched_(req, cpr);
    case 'dispatch.moveOrders': var mvr = dispMoveOrders_(session, req); dispTouch_(req.cust, req.toDate); return dispTouched_(req, mvr);
    case 'dispatch.editOrder': return dispTouched_(req, dispEditOrder_(session, req));
    case 'dispatch.rates': return dispRates_(session);
    case 'dispatch.ratesSave': return dispRatesSave_(session, req);
    case 'dispatch.mapSave': return dispMapSave_(session, req);
    case 'dispatch.price': dispNeedCost_(session); return { prices: dispPrices_(req.cust) };
    case 'dispatch.priceSave': dispNeedCost_(session); return { prices: dispPriceSave_(req) };
    case 'dispatch.codes': dispNeedCost_(session); return { codes: dispCodes_(req.cust) };
    case 'dispatch.codesSave': dispNeedCost_(session); return { codes: dispCodesSave_(req) };
    case 'dispatch.notes': return { list: dispNotes_(req.cust) };
    case 'dispatch.notesSave': return { list: dispNotesSave_(session, req) };
    case 'dispatch.must': return { list: dispMust_(req.cust) };
    case 'dispatch.mustSave': throw new Error('사이트를 새로고침해 주세요. (도착지 특이사항으로 바뀌었어요)');
    case 'dispatch.map': return { map: dispMap_() }; // 하차지 이름(삼다수 대리점 → 인천백석동 등)은 금액이 없어서 직원 모두 봐요
    case 'dispatch.geo': return { coords: dispGeo_(req.addrs) };
    case 'dispatch.receipt': return dispReceipt_(req.id);
    case 'loading.list': return { places: loadingList_() };
    case 'drivers.list': return { drivers: driverList_() };
    case 'drivers.save': return driverSave_(session, req);
    case 'drivers.delete': return driverDelete_(req.id);
    case 'loading.save': return loadingSave_(session, req);
    case 'dest.list': return { dests: destList_() };
    case 'dest.save': return destSave_(session, req);
    case 'loading.bulk': return loadingBulk_(session, req);
    case 'drivers.bulk': return driverBulk_(session, req);
    case 'loading.delete': return loadingDelete_(req.id);
    case 'loading.photo': return placePhoto_(req.id);
    case 'loading.photoAdd': return placePhotoAdd_(session, req);
    case 'loading.photoCap': return placePhotoCap_(req);
    case 'loading.photoDelete': return placePhotoDelete_(req.id);
    case 'owners.list': return ownersList_();
    case 'owners.save': return ownerSave_(session, req);
    case 'owners.delete': return ownerDelete_(session, req.id);
    case 'custs.list': return custsList_();
    case 'custs.save': return custSave_(session, req);
    case 'custs.delete': return custDelete_(req.id);
    case 'reqs.list': return reqsList_();
    case 'reqs.get': return reqsGet_(req.id, session);
    case 'reqs.save': return reqsSave_(session, req);
    case 'reqs.stepSave': return reqStepSave_(session, req);
    case 'reqs.stepDelete': return reqStepDelete_(session, req.id);
    case 'reqs.import': return reqsImport_(session, req);
    case 'reqs.upload': return reqsUpload_(session, req);
    case 'reqs.file': return reqsFile_(req.fileId);
    case 'reqs.fileDelete': return reqsFileDelete_(session, req.fileId);
    case 'reqs.zip': return reqsZip_(req.id);
    case 'reqs.delete': return reqsDelete_(session, req.id);
    case 'notes.list': return { notes: notesList_() };
    case 'notes.save': return notesSave_(session, req);
    case 'notes.import': return notesImport_(session, req.rows);
    case 'notes.delete': return notesDelete_(req.id);
    case 'docs.list': return docsList_();
    case 'docs.upload': return docsUpload_(session, req);
    case 'docs.update': return docsUpdate_(session, req.id, req.patch);
    case 'docs.get': return docsGet_(req.id);
    case 'docs.zip': return docsZip_(req.ids);
    case 'docs.delete': return docsDelete_(session, req.id);
    case 'addr.list': return addrList_();
    case 'companies': return { companies: companies_() };
    case 'diesel.recent': return dieselRecent_(60);
  }

  if (session.role !== 'admin') throw new Error('관리자만 사용할 수 있습니다.');
  switch (action) {
    case 'admin.bootstrap': cleanupSnapshots_(); return { settings: getSettings_(), keys: keyStatus_(), users: listUsers_(), logs: getLogs_(200), cache: cacheInfo_(), diesel: dieselStatus_(), tariffWarn: tariffWarn_() };
    case 'admin.getSettings': return { settings: getSettings_(), keys: keyStatus_() };
    case 'admin.saveSettings': return saveSettings_(req.settings);
    case 'admin.getTariff': return { tariff: readTariff_() };
    case 'admin.saveTariff': return saveTariff_(req.tariff);
    case 'admin.tariffs': return tariffsEdit_(req);
    case 'admin.listUsers': return { users: listUsers_() };
    case 'admin.createUser': return createUser_(req.id, req.name, req.role, req.perms, req.dispTabs);
    case 'admin.updateUser': return updateUser_(session, req.id, req.patch || {});
    case 'admin.resetPassword': return resetPassword_(req.id);
    case 'admin.getLogs': return { logs: getLogs_(Number(req.limit) || 200) };
    case 'admin.saveKeys': return saveKeys_(req.kakao, req.opinet);
    case 'admin.saveTrackKeys': return trackKeysSave_(req.url, req.key);
    case 'admin.testKakao': return testKakao_();
    case 'admin.cacheInfo': return { cache: cacheInfo_() };
    case 'admin.clearCache': return { cache: clearCache_() };
    case 'analysis.upload': return analysisUpload_(session, req);
    case 'analysis.delete': return analysisDelete_(req.key);
    case 'analysis.saveMap': return analysisSaveMap_(req.map);
    case 'analysis.saveRules': return analysisSaveRules_(req.rules);
    case 'admin.dieselHistory': return dieselHistory_();
    case 'admin.dieselRecordNow': recordDieselDaily(); return dieselHistory_();
    case 'admin.dieselImport': return dieselImport_(req.rows);
    case 'analysis.accessLog': return { logs: analysisAccessLog_(50) };
    case 'admin.saveCompanies': return saveCompanies_(req.companies);
    case 'admin.saveNews': return saveNewsRules_(req.rules);
    case 'rates.delete': return ratesDelete_(req.cust);
    case 'admin.sbStatus': return sbStatus_();
    case 'admin.sbCopy': return sbCopy_(req);
    case 'admin.sbCompare': return sbCompare_(req);
    case 'admin.sbBackupNow': return { rows: sbBackupNightly(), status: sbStatus_() };
    case 'admin.sbBackupOn': installSbBackupTrigger(); return sbStatus_();
    case 'admin.sbBackupOff': sbBackupOff_(); return sbStatus_();
    case 'admin.sbCopyAll': return sbCopyAll_(req);
    case 'admin.sbCompareAll': return sbCompareAll_();
  }
  throw new Error('알 수 없는 요청입니다: ' + action);
}

/* ───────────── 로그인 / 세션 ───────────── */

/* 로그인 유지: 세션은 스크립트 캐시(최대 6시간)라 밤새 지나면 사라져요 → '이 기기에서 로그인 유지'면 토큰(해시)을
   스크립트 속성에 30일 보관하고, 캐시에 없을 때 여기서 되살려요. 로그아웃·비밀번호 변경·사용중지하면 지워져요 */
var KEEP_DAYS = 30;
function keepKey_(token) { return 'RT_' + toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(token), Utilities.Charset.UTF_8)).slice(0, 40); }
function keepPut_(token, id) {
  var pr = PropertiesService.getScriptProperties(), now = Date.now();
  try { var all = pr.getProperties(); Object.keys(all).forEach(function (k) { if (k.indexOf('RT_') === 0) { var v = parseJson_(all[k], null); if (!v || v.exp < now) pr.deleteProperty(k); } }); } catch (e) { /* 정리 실패는 무시 */ }
  pr.setProperty(keepKey_(token), JSON.stringify({ id: id, exp: now + KEEP_DAYS * 86400000, day: ymd_(new Date()) }));
}
function keepGet_(token) {
  var pr = PropertiesService.getScriptProperties(), k = keepKey_(token), v = parseJson_(pr.getProperty(k), null);
  if (!v || v.exp < Date.now()) { if (v) pr.deleteProperty(k); return null; }
  var today = ymd_(new Date()); if (v.day !== today) { v.exp = Date.now() + KEEP_DAYS * 86400000; v.day = today; pr.setProperty(k, JSON.stringify(v)); } // 쓰는 동안은 30일씩 연장 (하루 한 번만 기록)
  return v;
}
function keepDropUser_(id) {
  var pr = PropertiesService.getScriptProperties(), all = pr.getProperties();
  Object.keys(all).forEach(function (k) { if (k.indexOf('RT_') === 0) { var v = parseJson_(all[k], null); if (v && v.id === id) pr.deleteProperty(k); } });
}
function login_(id, password, keep) {
  id = String(id || '').trim();
  if (!id || !password) throw new Error('아이디와 비밀번호를 입력하세요.');
  var cache = CacheService.getScriptCache();
  var failKey = 'LF_' + id;
  var fails = Number(cache.get(failKey) || 0);
  if (fails >= LOGIN_MAX_FAIL) throw new Error('로그인 실패가 많아 10분간 잠겼습니다.');

  var u = findUser_(id);
  if (!u || u.data['사용여부'] !== '사용' || hash_(password, u.data['솔트']) !== u.data['비밀번호해시']) {
    cache.put(failKey, String(fails + 1), 600);
    throw new Error('아이디 또는 비밀번호가 올바르지 않습니다.');
  }
  cache.remove(failKey);
  setUserCell_(u.row, '마지막로그인', now_());

  var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  var session = { id: id, name: u.data['이름'], role: u.data['권한'], mustChange: u.data['비밀번호변경필요'] === 'Y', perms: permsOf_(u.data['권한'], u.data['메뉴권한']), dispTabs: tabsOf_(u.data['배차탭']) };
  cache.put('S_' + token, JSON.stringify({ id: id }), SESSION_SECONDS);
  if (keep) keepPut_(token, id);
  return { token: token, user: session, settings: publicSettings_(), keep: !!keep };
}

/** 매 요청마다 계정 시트를 다시 확인 → 사용중지하면 즉시 차단 */
function requireSession_(token) {
  if (!token) throw new Error('로그인이 필요합니다.');
  var cache = CacheService.getScriptCache();
  var raw = cache.get('S_' + token);
  if (!raw) { var kp = keepGet_(token); if (!kp) { var sbs = sbWho_(token); if (sbs) return sbs; throw new Error('로그인이 만료되었습니다. 다시 로그인하세요.'); } raw = JSON.stringify({ id: kp.id }); } // 로그인 유지: 캐시가 비어도 되살려요 · 서버 이전 뒤엔 Supabase 토큰도(sbWho_)
  var id = JSON.parse(raw).id;
  var u = cachedUser_(id);
  if (!u || !u.active) {
    cache.remove('S_' + token); try { PropertiesService.getScriptProperties().deleteProperty(keepKey_(token)); } catch (e) {}
    throw new Error('사용이 중지된 계정입니다.');
  }
  cache.put('S_' + token, raw, SESSION_SECONDS);
  return { id: id, name: u.name, role: u.role, mustChange: u.mustChange, perms: permsOf_(u.role, u.perms), dispTabs: tabsOf_(u.tabs) };
}

/**
 * 계정 정보를 5분간 서버 캐시에 둡니다. (매 요청마다 시트를 열지 않도록)
 * 이 화면에서 계정을 바꾸면 즉시 지워지고, 시트를 직접 고친 경우엔 최대 5분 뒤 반영됩니다.
 */
function cachedUser_(id) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('U_' + id);
  if (hit) return JSON.parse(hit);
  var u = findUser_(id);
  if (!u) return null;
  var v = { name: String(u.data['이름']), role: String(u.data['권한']), active: u.data['사용여부'] === '사용', mustChange: u.data['비밀번호변경필요'] === 'Y', perms: u.data['메뉴권한'] == null ? '' : String(u.data['메뉴권한']), tabs: String(u.data['배차탭'] || '') };
  cache.put('U_' + id, JSON.stringify(v), 300);
  return v;
}

function dropUserCache_(id) {
  CacheService.getScriptCache().remove('U_' + id);
}

function changePassword_(session, current, next) {
  var u = findUser_(session.id);
  if (hash_(current || '', u.data['솔트']) !== u.data['비밀번호해시']) throw new Error('현재 비밀번호가 올바르지 않습니다.');
  checkPasswordRule_(next);
  setPassword_(u.row, next, false);
  dropUserCache_(session.id);
  keepDropUser_(session.id); // 비밀번호를 바꾸면 다른 기기의 로그인 유지도 풀어요
  return {};
}

function checkPasswordRule_(pw) {
  pw = String(pw || '');
  if (pw.length < 8) throw new Error('비밀번호는 8자 이상이어야 합니다.');
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) throw new Error('비밀번호에 영문과 숫자를 모두 넣어 주세요.');
}

/* ───────────── 계정 시트 ───────────── */

function usersSheet_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_USERS);
  if (sh && String(sh.getRange(1, USER_COLS.length).getValue()) !== USER_COLS[USER_COLS.length - 1]) {
    sh.getRange(1, 1, 1, USER_COLS.length).setValues([USER_COLS]).setFontWeight('bold');
  }
  return sh;
}

function findUser_(id) {
  var sh = usersSheet_();
  if (!sh) return null;
  var values = sh.getDataRange().getValues();
  var head = values[0];
  for (var r = 1; r < values.length; r++) {
    if (String(values[r][0]) === String(id)) {
      var data = {};
      head.forEach(function (h, i) { data[h] = values[r][i]; });
      return { row: r + 1, data: data };
    }
  }
  return null;
}

function setUserCell_(row, col, value) {
  usersSheet_().getRange(row, USER_COLS.indexOf(col) + 1).setValue(value);
}

function setPassword_(row, pw, mustChange) {
  var salt = Utilities.getUuid();
  setUserCell_(row, '솔트', salt);
  setUserCell_(row, '비밀번호해시', hash_(pw, salt));
  setUserCell_(row, '비밀번호변경필요', mustChange ? 'Y' : 'N');
}

function createUserRow_(id, name, role, pw, perms) {
  var salt = Utilities.getUuid();
  usersSheet_().appendRow([id, name, role, '사용', hash_(pw, salt), salt, 'Y', now_(), '', perms || 'quote']);
}

/** 협력사가 볼 배차 탭 (저장 키 목록, 줄바꿈으로 구분) */
function tabsOf_(raw) { return String(raw || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean); }
function permsToCell_(list) {
  var p = (list || []).filter(function (x) { return PERMS.indexOf(x) !== -1; });
  return p.length ? p.join(',') : 'none';
}

function listUsers_() {
  var values = usersSheet_().getDataRange().getValues();
  return values.slice(1).map(function (r) {
    return { id: r[0], name: r[1], role: r[2], active: r[3] === '사용', mustChange: r[6] === 'Y', createdAt: fmt_(r[7]), lastLogin: fmt_(r[8]), perms: permsOf_(r[2], r[9]), dispTabs: tabsOf_(r[10]) };
  });
}

function createUser_(id, name, role, perms, dispTabs) {
  id = String(id || '').trim();
  name = String(name || '').trim();
  if (!/^[A-Za-z0-9_.-]{3,30}$/.test(id)) throw new Error('아이디는 영문/숫자 3~30자로 입력하세요.');
  if (!name) throw new Error('이름을 입력하세요.');
  if (findUser_(id)) throw new Error('이미 있는 아이디입니다.');
  var temp = randomPassword_();
  role = role === 'admin' || role === 'partner' ? role : 'user';
  createUserRow_(id, name, role, temp, role === 'partner' ? 'none' : permsToCell_(perms || ['quote']));
  if (role === 'partner') { var nu = findUser_(id); setUserCell_(nu.row, '배차탭', (dispTabs || []).map(String).join('\n')); }
  return { tempPassword: temp };
}

function updateUser_(session, id, patch) {
  var u = findUser_(id);
  if (!u) throw new Error('계정을 찾을 수 없습니다.');
  if (id === session.id && (patch.active === false || patch.role === 'user')) throw new Error('본인 계정은 중지하거나 권한을 낮출 수 없습니다.');
  if (patch.hasOwnProperty('active')) setUserCell_(u.row, '사용여부', patch.active ? '사용' : '중지');
  if (patch.role) setUserCell_(u.row, '권한', patch.role === 'admin' || patch.role === 'partner' ? patch.role : 'user');
  if (Array.isArray(patch.dispTabs)) setUserCell_(u.row, '배차탭', patch.dispTabs.map(String).join('\n'));
  if (patch.name != null) {
    var nm = String(patch.name).trim().slice(0, 30); if (!nm) throw new Error('이름을 넣으세요.');
    var oldName = String(u.data['이름']);
    setUserCell_(u.row, '이름', nm);
    var st = calStaff_(), ch = false; // 직원 목록에서 이 계정과 연결된 직원 이름도 같이
    st.forEach(function (s) { if (s.account === String(id) && s.name !== nm) { s.name = nm; ch = true; } });
    if (ch) { if (st.filter(function (s) { return s.name === nm; }).length > 1) { setUserCell_(u.row, '이름', oldName); throw new Error('직원 목록에 "' + nm + '" 이름이 이미 있어요.'); } staffWrite_(st); CAL_LINK_ = null; }
  }
  if (Array.isArray(patch.perms)) setUserCell_(u.row, '메뉴권한', permsToCell_(patch.perms));
  dropUserCache_(id);
  return {};
}

function resetPassword_(id) {
  var u = findUser_(id);
  if (!u) throw new Error('계정을 찾을 수 없습니다.');
  var temp = randomPassword_();
  setPassword_(u.row, temp, true);
  dropUserCache_(id); keepDropUser_(id);
  return { tempPassword: temp };
}

/* ───────────── 설정 / 키 ───────────── */

function getSettings_() {
  var raw = PropertiesService.getScriptProperties().getProperty('SETTINGS');
  return joilMergeSettings(raw ? JSON.parse(raw) : null);
}

/** 일반 직원 화면에 필요한 것만 (단가 정보 없음) */
function publicSettings_() {
  var s = getSettings_();
  return {
    tons: s.tons.map(function (t) { return t.name; }),
    fuelMode: s.fuel.mode,
    manualPrice: s.fuel.manualPrice,
    baseTon: s.milkrun.baseTon,
    roundTrip: s.milkrun.roundTrip,
    maxRows: s.batch.maxRows,
    retentionDays: s.snapshot.retentionDays,
    quoteFooter: s.quoteFooter,
    maxKm: s.maxKm,
    priceRounding: s.priceRounding,
    specials: (s.specials || []).map(function (x) { return { id: x.id, name: x.name, mode: x.mode, set: Object.keys(x.values || {}).some(function (k) { return Number(x.values[k]); }) }; })
  };
}

function saveSettings_(settings) {
  if (!settings || !Array.isArray(settings.tons) || !Array.isArray(settings.regionRules)) throw new Error('설정 형식이 올바르지 않습니다.');
  var merged = joilMergeSettings(settings);
  var tonNames = merged.tons.map(function (t) { return t.name; }), seen = {};
  merged.specials = (Array.isArray(merged.specials) ? merged.specials : []).slice(0, 40).map(function (sp, i) {
    var name = String(sp && sp.name || '').trim().slice(0, 30);
    if (!name) throw new Error('특수 운임 ' + (i + 1) + '번째 항목의 이름을 입력하세요.');
    var id = /^[A-Za-z0-9_-]{1,20}$/.test(String(sp.id || '')) && !seen[sp.id] ? String(sp.id) : 'sp' + Date.now().toString(36) + i;
    seen[id] = true;
    var vals = {};
    tonNames.forEach(function (t) { var v = Number((sp.values || {})[t]); if (v) { if (!isFinite(v) || v < 0 || v > 100000000) throw new Error(name + ' ' + t + ' 금액이 올바르지 않습니다.'); vals[t] = Math.round(v * 100) / 100; } });
    return { id: id, name: name, mode: sp.mode === 'percent' ? 'percent' : 'amount', values: vals };
  });
  PropertiesService.getScriptProperties().setProperty('SETTINGS', JSON.stringify(merged));
  dropCalcCache_();
  return { settings: merged };
}

function keyStatus_() {
  var p = PropertiesService.getScriptProperties();
  return { kakao: !!p.getProperty('KAKAO_REST_KEY'), opinet: !!p.getProperty('OPINET_KEY'), track: !!p.getProperty('SB_KEY') };
}

/** 키는 저장만 하고 절대 화면으로 돌려보내지 않습니다. */
function saveKeys_(kakao, opinet) {
  var p = PropertiesService.getScriptProperties();
  if (kakao) p.setProperty('KAKAO_REST_KEY', String(kakao).trim());
  if (opinet) p.setProperty('OPINET_KEY', String(opinet).trim());
  return { keys: keyStatus_() };
}

/* ───────────── 타리프 ───────────── */

function readTariff_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('TARIFF');
  if (hit) return JSON.parse(hit);
  var values = SpreadsheetApp.getActive().getSheetByName(SHEET_TARIFF).getDataRange().getValues();
  var tariff = {
    tons: values[0].slice(1).map(String),
    rows: values.slice(1).map(function (r) { return r.slice(1).map(function (v) { return Number(v) || 0; }); })
  };
  try { cache.put('TARIFF', JSON.stringify(tariff), 21600); } catch (e) { /* 용량 초과 시 캐시 생략 */ }
  return tariff;
}

function writeTariff_(tariff) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(SHEET_TARIFF) || ss.insertSheet(SHEET_TARIFF);
  sh.clear();
  var header = [['km'].concat(tariff.tons)];
  var body = tariff.rows.map(function (r, i) { return [i + 1].concat(r); });
  sh.getRange(1, 1, 1, header[0].length).setValues(header).setFontWeight('bold');
  sh.getRange(2, 1, body.length, header[0].length).setValues(body);
  sh.getRange(2, 2, body.length, tariff.tons.length).setNumberFormat('#,##0');
  sh.setFrozenRows(1);
  dropCalcCache_();
}

/** 표의 톤 칸: 보낸 톤 이름이 모두 기본 설정에 있으면 그대로(다마스·18톤처럼 표에 없는 톤은 '–'), 아니면 기본 설정 톤 전부 */
function tariffTons_(tariff, s) {
  var names = s.tons.map(function (t) { return t.name; }), t = tariff && tariff.tons;
  return Array.isArray(t) && t.length && t.every(function (n) { return names.indexOf(String(n)) !== -1; }) ? t.map(String) : names;
}

/* ───────────── 타리프 여러 개 (목록 = 스크립트 속성 TARIFFS · 계산·검증은 Calc.js) ───────────── */
function tariffsSaved_() { return parseJson_(PropertiesService.getScriptProperties().getProperty('TARIFFS'), null); }
/** 직원은 이름만, 관리자는 공식 숫자까지 */
function tariffsOut_(session) {
  var saved = tariffsSaved_();
  if (session.role !== 'admin') return joilTariffNames(saved);
  var L = joilTariffList(saved); return { main: L.main, tariffs: L.list };
}
function tariffsEdit_(req) {
  var s = getSettings_(), r = joilTariffsApply(tariffsSaved_(), req, s.tons.map(function (t) { return t.name; }));
  if (r.error) throw new Error(r.error);
  PropertiesService.getScriptProperties().setProperty('TARIFFS', JSON.stringify(r.saved));
  dropCalcCache_();
  var out = tariffsOut_({ role: 'admin' }); if (r.id) out.id = r.id; return out;
}
/** 계산에 쓸 표 { id, name, tons, rows, opt } · 없는 id 는 전사 기본 */
function tariffFor_(id, s) {
  var t = joilTariffPick(tariffsSaved_(), id);
  if (t.kind === 'formula') return joilFormulaTable(t, Number(s.maxKm) || 600);
  var tb = readTariff_();
  return { id: t.id, name: t.name, tons: tb.tons, rows: tb.rows, opt: t.opt };
}

function saveTariff_(tariff) {
  var s = getSettings_();
  var tons = tariffTons_(tariff, s);
  var err = joilValidateTariff(tariff, tons.length, Number(s.maxKm) || 600);
  if (err) throw new Error(err);
  tariff.tons = tons;
  tariff.rows = tariff.rows.map(function (r) { return r.map(Number); });
  writeTariff_(tariff);
  return {};
}

/* ───────────── 견적 ───────────── */

var BATCH_CHUNK_MAX = 50;          // 한 번 요청에 받는 최대 경로 수 (화면은 20개씩 보냄)
var SHEET_GEO_CACHE = '주소캐시';
var SHEET_ROUTE_CACHE = '경로캐시';

/** 단건 견적 */
function quote_(session, req) {
  var originQ = joilNormalizeAddress(req.origin);
  var destQ = joilNormalizeAddress(req.dest);
  if (!originQ || !destQ) throw new Error('상차지와 하차지를 모두 입력하세요.');
  var out = quoteMany_([{ origin: originQ, dest: destQ }], req);
  var item = out.items[0];
  if (item.error) throw new Error(item.error);
  var recordId = newId_('R');
  var r = item.result;
  log_(session, r.origin.address, r.dest.address, r.distanceKm, '', recordId, '단건', 1);
  saveSnapshotSafe_(recordId, session, snapshotMeta_(session, '단건', 1, out), [{ no: 1, origin: originQ, dest: destQ, result: r }]);
  return { result: r, recordId: recordId };
}

/**
 * 대량 견적 (화면이 20건씩 나눠 여러 번 동시에 보냄)
 * req.pairs: [{ no, origin, dest }], req.batch: { id, index, total, count } — 첫 묶음일 때만 기록 1줄
 * 묶음마다 결과를 같은 기록ID로 스냅샷에 쌓아 둡니다.
 */
function quoteBatch_(session, req) {
  var pairs = (req.pairs || []).map(function (p, i) {
    return { no: Number(p.no) || i + 1, origin: joilNormalizeAddress(p.origin), dest: joilNormalizeAddress(p.dest) };
  });
  if (!pairs.length) throw new Error('계산할 경로가 없습니다.');
  if (pairs.length > BATCH_CHUNK_MAX) throw new Error('한 번에 ' + BATCH_CHUNK_MAX + '건까지만 보낼 수 있습니다.');
  var s = getSettings_();
  var b = req.batch || {};
  var count = Number(b.count) || pairs.length;
  if (count > Number(s.batch.maxRows)) throw new Error('대량 계산은 최대 ' + s.batch.maxRows + '건까지입니다.');
  var recordId = /^[A-Za-z0-9_-]{6,40}$/.test(String(b.id || '')) ? String(b.id) : null;

  var out = quoteMany_(pairs, req);
  if (Number(b.index) === 0) {
    var origins = {};
    pairs.forEach(function (p) { origins[p.origin] = true; });
    var originText = Object.keys(origins).length === 1 ? pairs[0].origin : '여러 상차지';
    log_(session, originText, '하차지 ' + count + '곳', '', '대량 ' + count + '건', recordId || '', '대량', count);
  }
  if (recordId) {
    saveSnapshotSafe_(recordId, session, snapshotMeta_(session, '대량', count, out), pairs.map(function (p, i) {
      var it = out.items[i];
      return { no: p.no, origin: p.origin, dest: p.dest, result: it.result || null, error: it.error || null };
    }));
  }
  out.recordId = recordId;
  return out;
}

/* ───────────── 조회기록 ───────────── */

var LOG_HEADER = ['일시', '아이디', '이름', '상차지', '하차지', '거리(km)', '비고', '기록ID', '종류', '건수'];

function logSheet_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_LOG);
  if (sh && String(sh.getRange(1, 8).getValue()) !== '기록ID') {
    sh.getRange(1, 1, 1, LOG_HEADER.length).setValues([LOG_HEADER]).setFontWeight('bold');
  }
  return sh;
}

function log_(session, from, to, km, note, recordId, type, count) {
  var sh = logSheet_();
  if (sh) sh.appendRow([now_(), session.id, session.name, from, to, km, note, recordId || '', type || '', count || '']);
}

function logRowToObj_(r) {
  return { at: fmt_(r[0]), id: String(r[1]), name: String(r[2]), from: r[3], to: r[4], km: r[5], note: r[6], recordId: String(r[7] || ''), type: String(r[8] || ''), count: r[9] };
}

function getLogs_(limit) {
  var sh = logSheet_();
  var last = sh.getLastRow();
  if (last < 2) return [];
  var n = Math.min(limit, last - 1);
  return sh.getRange(last - n + 1, 1, n, LOG_HEADER.length).getValues().reverse().map(logRowToObj_);
}

/** 조회기록 목록: 직원은 본인 것만, 관리자는 전체 (+사용자 필터) */
function historyList_(session, req) {
  cleanupSnapshots_();
  var sh = logSheet_();
  var last = sh.getLastRow();
  var isAdmin = session.role === 'admin';
  var days = Number(req.days) || 0;
  var since = days ? Date.now() - days * 86400000 : 0;
  var q = String(req.q || '').trim();
  var who = isAdmin ? String(req.userId || '') : session.id;
  var type = String(req.type || '');
  var limit = Math.min(Number(req.limit) || 300, 1000);

  var snapIds = snapshotIdSet_();
  var out = [];
  if (last >= 2) {
    var values = sh.getRange(2, 1, last - 1, LOG_HEADER.length).getValues();
    for (var i = values.length - 1; i >= 0 && out.length < limit; i--) {
      var r = values[i];
      var t = r[0] instanceof Date ? r[0].getTime() : Date.parse(String(r[0]).replace(' ', 'T') + '+09:00');
      if (since && t < since) break; // 아래로 갈수록 오래된 기록
      var o = logRowToObj_(r);
      if (who && o.id !== who) continue;
      if (type && (o.type || (o.note && /^대량/.test(o.note) ? '대량' : '단건')) !== type) continue;
      if (q && (o.from + ' ' + o.to + ' ' + o.name + ' ' + o.id).indexOf(q) === -1) continue;
      o.hasSnapshot = !!(o.recordId && snapIds[o.recordId]);
      out.push(o);
    }
  }
  var res = { logs: out };
  if (isAdmin) res.users = listUsers_().map(function (u) { return { id: u.id, name: u.name }; });
  return res;
}

function findLogByRecord_(recordId) {
  var sh = logSheet_();
  if (!recordId || sh.getLastRow() < 2) return null;
  var hit = sh.getRange(2, 8, sh.getLastRow() - 1, 1).createTextFinder(recordId).matchEntireCell(true).findNext();
  if (!hit) return null;
  return logRowToObj_(sh.getRange(hit.getRow(), 1, 1, LOG_HEADER.length).getValues()[0]);
}

function historyGet_(session, recordId) {
  var log = findLogByRecord_(String(recordId || ''));
  if (!log) throw new Error('기록을 찾을 수 없습니다.');
  if (session.role !== 'admin' && log.id !== session.id) throw new Error('본인 기록만 볼 수 있습니다.');
  var snap = readPacked_(SHEET_SNAP, log.recordId);
  if (!snap) throw new Error('보관 기간(' + getSettings_().snapshot.retentionDays + '일)이 지나 상세 내용이 삭제된 기록입니다.');
  return { log: log, meta: snap.meta, items: snap.items };
}

/* ───────────── 스냅샷 (그때 결과 그대로 보관) ───────────── */
/*
 * 결과를 압축(gzip+base64)해서 시트 한 칸에 넣습니다. 한 칸 제한(5만 자)을 넘으면 나눠서 여러 줄로 저장.
 * 스냅샷: 기록ID | 저장시각(ms) | 아이디 | 데이터       견적데이터: 견적ID | 저장시각 | 아이디 | 데이터
 */

var SHEET_SNAP = '스냅샷';
var SHEET_QUOTES = '견적모음';
var SHEET_QDATA = '견적데이터';
var PACK_HEADER = ['ID', '저장시각', '아이디', '데이터'];
var CELL_LIMIT = 45000;

function newId_(prefix) {
  return prefix + Utilities.formatDate(new Date(), TZ, 'yyMMddHHmmss') + Utilities.getUuid().replace(/-/g, '').slice(0, 5);
}

function packJson_(obj) {
  var blob = Utilities.newBlob(JSON.stringify(obj), 'application/json');
  return Utilities.base64Encode(Utilities.gzip(blob).getBytes());
}

function unpackJson_(s) {
  var blob = Utilities.newBlob(Utilities.base64Decode(String(s)), 'application/x-gzip');
  return JSON.parse(Utilities.ungzip(blob).getDataAsString('UTF-8'));
}

function snapshotMeta_(session, type, count, out) {
  var s = getSettings_();
  var ver = '';
  try { ver = currentVersion_(session, tariffFor_(out.tariff && out.tariff.id, s)); } catch (e) { /* 버전 기록 실패해도 조회는 계속 */ }
  return {
    ver: ver, tariff: out.tariff || null,
    type: type, at: now_(), user: { id: session.id, name: session.name }, count: count,
    baseTon: out.baseTon, diesel: out.diesel, roundTrip: !!s.milkrun.roundTrip, specials: out.specials || [], cust: out.cust || '',
    tons: s.tons.map(function (t) { return t.name; })
  };
}

/** items를 한 칸에 들어가는 크기로 나눠 [데이터문자열] 반환 */
function packChunks_(meta, items) {
  var packed = packJson_({ meta: meta, items: items });
  if (packed.length <= CELL_LIMIT || items.length <= 1) return [packed];
  var half = Math.ceil(items.length / 2);
  return packChunks_(meta, items.slice(0, half)).concat(packChunks_(meta, items.slice(half)));
}

function appendPacked_(sheetName, id, userId, meta, items) {
  var sh = cacheSheet_(sheetName, PACK_HEADER);
  var now = Date.now();
  var rows = packChunks_(meta, items).map(function (d) { return [id, now, userId, d]; });
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, PACK_HEADER.length).setValues(rows);
  } finally {
    lock.releaseLock();
  }
}

/** 스냅샷 저장이 실패해도 견적 계산 결과는 그대로 돌려줍니다. */
function saveSnapshotSafe_(recordId, session, meta, items) {
  try { appendPacked_(SHEET_SNAP, recordId, session.id, meta, items); } catch (e) { Logger.log('스냅샷 저장 실패: ' + e); }
}

function packedRows_(sheetName, id) {
  var sh = SpreadsheetApp.getActive().getSheetByName(sheetName);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findAll().map(function (rg) { return rg.getRow(); });
}

/** 같은 ID로 나뉘어 저장된 줄을 합칩니다. 같은 번호는 나중 것(재계산 성공분)이 우선. */
function readPacked_(sheetName, id) {
  var rows = packedRows_(sheetName, id);
  if (!rows.length) return null;
  var sh = SpreadsheetApp.getActive().getSheetByName(sheetName);
  var meta = null, byNo = {};
  rows.forEach(function (row) {
    var d = unpackJson_(sh.getRange(row, 4).getValue());
    meta = d.meta; // 나중에 붙인 묶음(구간 추가)의 정보가 최신
    d.items.forEach(function (it) {
      var prev = byNo[it.no];
      if (!prev || it.result || !prev.result) byNo[it.no] = it;
    });
  });
  var items = Object.keys(byNo).map(function (k) { return byNo[k]; }).sort(function (a, b) { return a.no - b.no; });
  return { meta: meta, items: items };
}

function snapshotIdSet_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_SNAP);
  var set = {};
  if (!sh || sh.getLastRow() < 2) return set;
  sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().forEach(function (r) { set[r[0]] = true; });
  return set;
}

/** 보관 기간이 지난 스냅샷 삭제 (하루 한 번만 실제로 검사) */
function cleanupSnapshots_() {
  var props = PropertiesService.getScriptProperties();
  var lastRun = Number(props.getProperty('SNAP_CLEAN_AT') || 0);
  if (Date.now() - lastRun < 86400000) return;
  props.setProperty('SNAP_CLEAN_AT', String(Date.now()));
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_SNAP);
  if (!sh || sh.getLastRow() < 2) return;
  var cutoff = Date.now() - Number(getSettings_().snapshot.retentionDays || 90) * 86400000;
  var times = sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues();
  var n = 0;
  while (n < times.length && Number(times[n][0]) < cutoff) n++;
  if (n) sh.deleteRows(2, n);
}

/* ───────────── 타리프 버전 ─────────────
 * 계산에 영향을 주는 것(타리프 표 + 톤수·지역할증·하행·반올림 설정)을 묶어 내용이 바뀔 때마다 버전으로 보관합니다.
 * 버전 ID = 내용의 지문(MD5) → 사이트에서 저장하든 시트를 직접 고치든 내용이 같으면 같은 버전.
 * 견적에는 계산할 때의 버전 ID가 남아서, 나중에 구간을 추가해도 그때 기준으로 계산합니다.
 */
var SHEET_VER = '타리프버전';
var VER_HEADER = ['버전ID', '처음 사용', '사용자', '데이터1', '데이터2', '데이터3'];
var CALC_KEYS = ['tons', 'maxKm', 'kmRounding', 'priceRounding', 'regionRules', 'downhill', 'specials'];

function calcPart_(s) { var o = {}; CALC_KEYS.forEach(function (k) { o[k] = s[k]; }); return o; }
/** 버전 내용: 기존 타리프(할증 예전 그대로)는 예전과 같은 모양 → 같은 버전 ID · 그 밖은 타리프 정보(tf)를 같이 */
function verContent_(s, tf) {
  var c = { s: calcPart_(s), t: tf.rows }, o = joilTariffOpt(tf);
  if ((tf.id && tf.id !== JOIL_TARIFF_DEFAULT) || !o.region || !o.downhill || o.round) c.tf = { id: tf.id, name: tf.name, tons: tf.tons, opt: o };
  return c;
}

/** 지금 기준의 버전 ID (없으면 새로 기록) */
function currentVersion_(session, tf) {
  var s = getSettings_();
  tf = tf || tariffFor_('', s);
  var cache = CacheService.getScriptCache(), ck = 'VER_CUR_' + (tf.id || JOIL_TARIFF_DEFAULT);
  var hit = cache.get(ck);
  if (hit) return hit;
  var content = verContent_(s, tf);
  var id = 'V' + md5_(JSON.stringify(content)).slice(0, 12);
  var sh = cacheSheet_(SHEET_VER, VER_HEADER);
  var exists = sh.getLastRow() >= 2 && sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext();
  if (!exists) {
    var packed = packJson_(content), parts = [];
    for (var i = 0; i < packed.length; i += CELL_LIMIT) parts.push(packed.slice(i, i + CELL_LIMIT));
    if (parts.length > 3) throw new Error('타리프 버전 데이터가 너무 큽니다.');
    while (parts.length < 3) parts.push('');
    sh.appendRow([id, now_(), session ? session.name + ' (' + session.id + ')' : ''].concat(parts));
  }
  cache.put(ck, id, 21600);
  return id;
}

/** 버전 ID → { settings(지금 설정에 그때 계산 기준을 덮어씀), tariff, at } */
function loadVersion_(id) {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_VER);
  if (!id || !sh || sh.getLastRow() < 2) return null;
  var hit = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
  if (!hit) return null;
  var row = sh.getRange(hit.getRow(), 1, 1, VER_HEADER.length).getValues()[0];
  var c = unpackJson_(String(row[3]) + String(row[4]) + String(row[5]));
  var s = getSettings_();
  CALC_KEYS.forEach(function (k) { s[k] = c.s[k]; });
  var tf = c.tf ? { id: c.tf.id, name: c.tf.name, tons: c.tf.tons, rows: c.t, opt: c.tf.opt }
    : { id: JOIL_TARIFF_DEFAULT, name: joilTariffPick(tariffsSaved_(), JOIL_TARIFF_DEFAULT).name, tons: c.s.tons.map(function (t) { return t.name; }), rows: c.t };
  return { settings: s, tariff: tf, at: fmt_(row[1]) };
}

function dropCalcCache_() { CacheService.getScriptCache().removeAll(['TARIFF', 'VER_CUR'].concat(joilTariffList(tariffsSaved_()).list.map(function (t) { return 'VER_CUR_' + t.id; }))); }

/** 시트에서 타리프 탭을 직접 고치면 바로 반영 (단순 트리거 · 따로 설치할 필요 없음) */
function onEdit(e) {
  try { if (e && e.range && e.range.getSheet().getName() === SHEET_TARIFF) dropCalcCache_(); } catch (x) { /* 무시 */ }
}

/** 관리자 화면 경고용: 0원·빈칸 개수 */
function tariffWarn_() {
  var t = readTariff_(), zeros = 0, first = null;
  t.rows.forEach(function (r, i) { r.forEach(function (v, j) { if (!(v > 0)) { zeros++; if (!first) first = (i + 1) + 'km ' + (t.tons[j] || ''); } }); });
  var s = getSettings_();
  var names = s.tons.map(function (x) { return x.name; }), tonMismatch = t.tons.some(function (n) { return names.indexOf(n) === -1; }); // 기본 설정에 없는 톤 이름만 (표에 없는 톤은 '–')
  return { zeros: zeros, first: first, rows: t.rows.length, tonMismatch: tonMismatch };
}

/* ───────────── 견적 금액 조정 · 구간 추가 ───────────── */

var ADJ_MAX = 5000;
function cleanAdj_(adj) {
  if (!adj) return null;
  var out = { rows: {}, cols: {}, cells: {} }, n = 0;
  var num = function (v) { v = Math.round(Number(v)); if (!isFinite(v) || Math.abs(v) > 100000000) throw new Error('조정 금액이 올바르지 않습니다.'); return v; };
  ['rows', 'cols', 'cells'].forEach(function (k) {
    Object.keys(adj[k] || {}).forEach(function (key) {
      var v = num(adj[k][key]);
      if (k !== 'cells' && !v) return;
      if (++n > ADJ_MAX) throw new Error('조정이 너무 많습니다. (최대 ' + ADJ_MAX + '개)');
      out[k][String(key).slice(0, 60)] = v;
    });
  });
  return n ? out : null;
}
function parseJson_(v, dflt) { try { return v ? JSON.parse(String(v)) : dflt; } catch (e) { return dflt; } }
function addAdjLog_(row, session, note) {
  var sh = quotesSheet_(), cell = sh.getRange(row, 18);
  var list = parseJson_(cell.getValue(), []);
  list.push({ at: now_(), by: session.name + ' (' + session.id + ')', note: String(note || '').slice(0, 300) });
  if (list.length > 60) list = list.slice(-60);
  cell.setValue(JSON.stringify(list));
}

/** 저장된 견적에 구간 추가: 견적 낼 때의 버전·밀크런 기준·경유가 그대로 계산해서 마지막에 붙임 */
function quotesAddRoutes_(session, req) {
  var found = quoteAccess_(session, req.id);
  var data = readPacked_(SHEET_QDATA, found.data.id);
  if (!data) throw new Error('견적 데이터가 없습니다.');
  var pairs = (req.pairs || []).map(function (p) { return { origin: joilNormalizeAddress(p.origin), dest: joilNormalizeAddress(p.dest) }; })
    .filter(function (p) { return p.origin && p.dest; });
  if (!pairs.length) throw new Error('추가할 구간을 입력하세요.');
  if (pairs.length > BATCH_CHUNK_MAX) throw new Error('한 번에 ' + BATCH_CHUNK_MAX + '건까지 추가할 수 있습니다.');
  var meta = data.meta;
  var ver = meta.ver ? loadVersion_(meta.ver) : null;
  var used = null;
  data.items.some(function (it) { if (it.result && it.result.specials) { used = it.result.specials; return true; } return false; });
  var out = quoteMany_(pairs, { baseTon: meta.baseTon, dieselMode: 'manual', dieselPrice: meta.diesel && meta.diesel.price, specialsResolved: used || [], tariff: meta.tariff && meta.tariff.id }, ver);
  if (meta.diesel) out.items.forEach(function (it) { if (it.result) it.result.dieselSource = meta.diesel.source; });
  var maxNo = data.items.reduce(function (m, it) { return Math.max(m, Number(it.no) || 0); }, 0);
  var added = [], failed = [], stamp = { at: now_(), by: session.name };
  out.items.forEach(function (it, i) {
    if (it.error) failed.push({ origin: pairs[i].origin, dest: pairs[i].dest, error: it.error });
    else added.push({ no: ++maxNo, origin: pairs[i].origin, dest: pairs[i].dest, result: it.result, added: stamp });
  });
  if (added.length) {
    var total = data.items.length + added.length;
    var newMeta = JSON.parse(JSON.stringify(meta));
    newMeta.type = '대량'; newMeta.count = total;
    if (!newMeta.ver && !newMeta.verNote) newMeta.verNote = '버전 기록 이전 견적 · 추가 구간은 ' + stamp.at.slice(0, 10) + ' 기준';
    appendPacked_(SHEET_QDATA, found.data.id, session.id, newMeta, added);
    var sh = quotesSheet_();
    sh.getRange(found.row, 9, 1, 2).setValues([['대량', total]]);
    var origins = {};
    data.items.concat(added).forEach(function (x) { origins[x.origin] = true; });
    sh.getRange(found.row, 11, 1, 2).setValues([[Object.keys(origins).length === 1 ? data.items[0].origin : '여러 상차지', '하차지 ' + total + '곳']]);
    sh.getRange(found.row, 15).setValue(now_());
    addAdjLog_(found.row, session, '구간 ' + added.length + '건 추가' + (ver ? ' (견적 당시 기준 ' + meta.ver + ')' : ' (현재 기준)'));
  }
  var res = quotesGet_(session, req.id);
  res.added = added.map(function (x) { return x.no; });
  res.failed = failed;
  res.usedVersion = ver ? meta.ver : null;
  return res;
}

/* ───────────── 업체별 단가표 · 특수 추가운임 ─────────────
 * 업체단가: 업체마다 상차지·하차지·톤수·단가 (엑셀 양식으로 올림)
 * 업체설정: 업체마다 특수 추가운임을 회사 기준과 다르게 쓸 때 (항목별로 덮어씀)
 * 보기·올리기: 견적 권한자 · 업체 삭제: 관리자
 */
var SHEET_RATES = '업체단가';
var RATES_HEADER = ['업체', '상차지', '하차지', '톤수', '단가', '적용시작일', '비고', '올린사람', '올린일시'];
var SHEET_CUST = '업체설정';
var CUSTSET_HEADER = ['업체', '특수운임', '메모', '수정일시']; // 거래처 표의 CUST_HEADER 와 이름이 겹쳐 업체설정 시트가 거래처 제목으로 만들어지던 것 고침

function custSpecials_(cust) {
  if (!cust) return null;
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_CUST);
  if (!sh || sh.getLastRow() < 2) return null;
  var hit = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(cust)).matchEntireCell(true).findNext();
  return hit ? parseJson_(sh.getRange(hit.getRow(), 2).getValue(), null) : null;
}

/** 고른 특수운임 id → 계산용 목록 (업체 설정이 있으면 그 값으로 덮어씀) */
function resolveSpecials_(s, ids, cust) {
  ids = (ids || []).map(String);
  if (!ids.length) return [];
  var over = custSpecials_(cust) || {};
  return (s.specials || []).filter(function (sp) { return ids.indexOf(sp.id) !== -1; }).map(function (sp) {
    var o = over[sp.id];
    return o ? { id: sp.id, name: sp.name, mode: o.mode || sp.mode, values: o.values || {}, cust: cust } : { id: sp.id, name: sp.name, mode: sp.mode, values: sp.values || {} };
  });
}

function ratesSheet_() { return cacheSheet_(SHEET_RATES, RATES_HEADER); }

function ratesList_() {
  var sh = ratesSheet_(), by = {};
  if (sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, RATES_HEADER.length).getValues().forEach(function (r) {
    var c = String(r[0]); if (!c) return;
    var x = by[c] || (by[c] = { cust: c, count: 0, updated: '', by: '' });
    x.count++;
    var at = fmt_(r[8]); if (at > x.updated) { x.updated = at; x.by = String(r[7]); }
  });
  var cs = SpreadsheetApp.getActive().getSheetByName(SHEET_CUST);
  if (cs && cs.getLastRow() >= 2) cs.getRange(2, 1, cs.getLastRow() - 1, 3).getValues().forEach(function (r) {
    var c = String(r[0]); if (!c) return;
    var x = by[c] || (by[c] = { cust: c, count: 0, updated: '', by: '' });
    x.hasSpecial = !!String(r[1]); x.memo = String(r[2] || '');
  });
  return { custs: Object.keys(by).sort().map(function (k) { return by[k]; }) };
}

function ratesGet_(cust) {
  cust = String(cust || '');
  var sh = ratesSheet_(), rows = [];
  if (sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, RATES_HEADER.length).getValues().forEach(function (r) {
    if (String(r[0]) === cust) rows.push([String(r[1]), String(r[2]), String(r[3]), Number(r[4]) || 0, textDate_(r[5]), String(r[6] || '')]);
  });
  return { cust: cust, rows: rows, specials: custSpecials_(cust) || {} };
}

function checkCustName_(c) {
  c = String(c || '').trim();
  if (!c) throw new Error('업체 이름을 입력하세요.');
  if (c.length > 60) throw new Error('업체 이름이 너무 깁니다.');
  return c;
}

/** 단가표 올리기 (mode: replace = 그 업체 것을 모두 바꿈 / append = 뒤에 추가) */
function ratesUpload_(session, req) {
  var cust = checkCustName_(req.cust);
  var tons = getSettings_().tons.map(function (t) { return t.name; });
  var rows = (req.rows || []).map(function (r, i) {
    var from = String(r[0] || '').trim(), to = String(r[1] || '').trim(), ton = String(r[2] || '').trim(), price = Number(r[3]);
    if (!from || !to) throw new Error((i + 1) + '번째 줄: 상차지·하차지를 확인하세요.');
    if (tons.indexOf(ton) === -1) throw new Error((i + 1) + '번째 줄: 톤수 "' + ton + '"를 알 수 없습니다.');
    if (!(price > 0)) throw new Error((i + 1) + '번째 줄: 단가를 확인하세요.');
    var since = String(r[4] || '').trim();
    if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error((i + 1) + '번째 줄: 적용 시작일은 YYYY-MM-DD 입니다.');
    return [cust, from.slice(0, 200), to.slice(0, 200), ton, Math.round(price), "'" + since, String(r[5] || '').slice(0, 200), session.name + ' (' + session.id + ')', now_()];
  });
  if (!rows.length) throw new Error('올릴 단가가 없습니다.');
  if (rows.length > 5000) throw new Error('한 번에 5,000줄까지 올릴 수 있습니다.');
  var sh = ratesSheet_();
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (req.mode !== 'append') removeCustRows_(sh, cust);
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, RATES_HEADER.length).setValues(rows);
  } finally { lock.releaseLock(); }
  if (req.specials) saveCustSpecials_(cust, req.specials);
  return { count: rows.length };
}

function removeCustRows_(sh, cust) {
  if (sh.getLastRow() < 2) return;
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (var i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][0]) !== cust) continue;
    var end = i; while (i > 0 && String(vals[i - 1][0]) === cust) i--;
    sh.deleteRows(i + 2, end - i + 1);
  }
}

function cleanSpecialsOverride_(sp) {
  var s = getSettings_(), ids = (s.specials || []).map(function (x) { return x.id; }), tons = s.tons.map(function (t) { return t.name; }), out = {};
  Object.keys(sp || {}).forEach(function (id) {
    if (ids.indexOf(id) === -1) return;
    var o = sp[id] || {}, vals = {};
    tons.forEach(function (t) { var v = Number((o.values || {})[t]); if (v) vals[t] = Math.round(v * 100) / 100; });
    out[id] = { mode: o.mode === 'percent' ? 'percent' : 'amount', values: vals };
  });
  return out;
}
function saveCustSpecials_(cust, specials) {
  cust = checkCustName_(cust);
  var clean = cleanSpecialsOverride_(specials);
  var sh = cacheSheet_(SHEET_CUST, CUSTSET_HEADER);
  var hit = sh.getLastRow() >= 2 && sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(cust).matchEntireCell(true).findNext();
  var json = Object.keys(clean).length ? JSON.stringify(clean) : '';
  if (hit) sh.getRange(hit.getRow(), 2, 1, 3).setValues([[json, sh.getRange(hit.getRow(), 3).getValue(), now_()]]);
  else sh.appendRow([cust, json, '', now_()]);
  return { specials: clean };
}

function ratesDelete_(cust) {
  cust = checkCustName_(cust);
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    removeCustRows_(ratesSheet_(), cust);
    var cs = SpreadsheetApp.getActive().getSheetByName(SHEET_CUST);
    if (cs && cs.getLastRow() >= 2) {
      var hit = cs.getRange(2, 1, cs.getLastRow() - 1, 1).createTextFinder(cust).matchEntireCell(true).findNext();
      if (hit) cs.deleteRow(hit.getRow());
    }
  } finally { lock.releaseLock(); }
  return {};
}

/* ───────────── 단가 변경 기록 (분석 비고) ─────────────
 * 매출처별로 언제부터 어떤 단가가 왜 바뀌었는지. 매출매입 엑셀에 없는 구두 합의·유가연동 등을 직접 기록.
 * 보기·쓰기: 분석 권한자 (관리자 포함)
 */
var SHEET_NOTES = '단가변경';
var NOTE_HEADER = ['ID', '매출처', '적용월', '구분', '대상', '변동', '근거', '내용', '발지', '착지', '중량', '작성자', '작성일시', '수정일시'];
var NOTE_KINDS = ['유가연동', '재계약', '신규', '인하', '기사 운임', '기타'];

function notesSheet_() { return cacheSheet_(SHEET_NOTES, NOTE_HEADER); }
function noteRowToObj_(r) {
  return { id: String(r[0]), cust: String(r[1]), month: String(r[2]).replace(/^'/, '').slice(0, 7), kind: String(r[3]), target: String(r[4]), change: noteChange_(r[5]), basis: String(r[6]),
    memo: String(r[7]), from: String(r[8] || ''), to: String(r[9] || ''), weight: String(r[10] || ''), by: String(r[11]), at: fmt_(r[12]), updated: fmt_(r[13]) };
}
function notesList_() {
  var sh = notesSheet_();
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, NOTE_HEADER.length).getValues().filter(function (r) { return r[0]; }).map(noteRowToObj_)
    .sort(function (a, b) { return a.month < b.month ? 1 : a.month > b.month ? -1 : 0; });
}
function checkNote_(n) {
  n = n || {};
  var month = String(n.month || '').replace(/^'/, '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('적용 시작 월을 YYYY-MM 형식으로 넣으세요.');
  var cust = String(n.cust || '').trim();
  if (!cust) throw new Error('매출처를 고르세요. (모든 매출처라면 "(전체)")');
  var memo = String(n.memo || '').trim(), change = String(n.change || '').trim();
  if (!memo && !change) throw new Error('변동 내용이나 메모를 입력하세요.');
  var cut = function (v, k) { return String(v || '').trim().slice(0, k); };
  return { cust: cut(cust, 100), month: month, kind: NOTE_KINDS.indexOf(n.kind) !== -1 ? n.kind : '기타', target: ['매출', '매입', '매출·매입'].indexOf(n.target) !== -1 ? n.target : '매출',
    change: cut(change, 100), basis: ['계약서', '메일', '구두', '내부'].indexOf(n.basis) !== -1 ? n.basis : '', memo: cut(memo, 1000), from: cut(n.from, 100), to: cut(n.to, 100), weight: cut(n.weight, 30) };
}
function noteRow_(id, n, by, at, upd) { return [id, n.cust, "'" + n.month, n.kind, n.target, "'" + n.change, n.basis, n.memo, n.from, n.to, n.weight, by, at, upd]; }
/** 시트가 "+2.2%"를 숫자 0.022로 바꿔 둔 예전 기록은 다시 퍼센트 글자로 */
function noteChange_(v) {
  if (typeof v === 'number') { var p = Math.round(v * 10000) / 100; return (p > 0 ? '+' : '') + p + '%'; }
  return String(v).replace(/^'/, '');
}

function notesSave_(session, req) {
  var n = checkNote_(req.note), sh = notesSheet_(), now = now_(), who = session.name + ' (' + session.id + ')';
  if (req.id) {
    var hit = sh.getLastRow() >= 2 && sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(req.id)).matchEntireCell(true).findNext();
    if (!hit) throw new Error('기록을 찾을 수 없습니다.');
    var old = sh.getRange(hit.getRow(), 1, 1, NOTE_HEADER.length).getValues()[0];
    sh.getRange(hit.getRow(), 1, 1, NOTE_HEADER.length).setValues([noteRow_(String(req.id), n, old[11], old[12], now + ' · ' + session.name)]);
  } else sh.appendRow(noteRow_(newId_('N'), n, who, now, ''));
  return { notes: notesList_() };
}
function notesImport_(session, rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('올릴 기록이 없습니다.');
  if (rows.length > 2000) throw new Error('한 번에 2,000줄까지 올릴 수 있습니다.');
  var now = now_(), who = session.name + ' (' + session.id + ')';
  var out = rows.map(function (r, i) {
    try { return noteRow_(newId_('N') + i, checkNote_(r), who, now, ''); } catch (e) { throw new Error((i + 1) + '번째 줄: ' + e.message); }
  });
  var sh = notesSheet_();
  sh.getRange(sh.getLastRow() + 1, 1, out.length, NOTE_HEADER.length).setValues(out);
  return { count: out.length, notes: notesList_() };
}
function notesDelete_(id) {
  var sh = notesSheet_();
  var hit = sh.getLastRow() >= 2 && sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
  if (!hit) throw new Error('기록을 찾을 수 없습니다.');
  sh.deleteRow(hit.getRow());
  return { notes: notesList_() };
}

/* ───────────── 견적 접수함 ─────────────
 * 받은 견적 요청(메일 제목·본문·원본 첨부) → 제출(우리 견적 파일·단가 요약) → 결과까지 한 건으로 기록
 * 보기·쓰기: 견적 권한자 모두 (팀 공유) · 삭제: 등록자 또는 관리자
 */
var SHEET_REQS = '견적접수';
var REQ_HEADER = ['ID', '사업자', '거래처', '제목', '본문', '받은날', '회신기한', '상태', '제출일', '제출요약', '연결견적ID', '담당', '등록자', '등록일시', '수정일시', '기록', '이전접수ID', '연결구분', '상대담당'];
var SHEET_REQ_FILES = '접수파일';
var REQ_FILE_HEADER = ['파일ID', '접수ID', '종류', '파일명', '형식', '크기', '올린사람', '올린일시', '단계ID'];
var REQ_STATUS = ['접수', '검토중', '제출', '수주', '미수주', '보류'];
/** 진행 기록(타임라인): 견적 1건 안의 단계들. 협력사 매입 금액은 분석 권한자만 */
var SHEET_REQ_STEPS = '견적진행';
var REQ_STEP_HEADER = ['ID', '접수ID', '날짜', '종류', '내용', '제출금액', '협력사', '매입금액', '작성자', '작성일시', '수정일시'];
var REQ_STEP_KINDS = ['요청 받음', '수정 요청', '할인 요청', '협력사 견적', '회신', '제출', '수주', '미수주', '메모'];
var REQ_LINK_TYPES = ['수정 요청', '재계약', '관련 건'];

function headerSheet_(name, header) { var sh = cacheSheet_(name, header); if (sh.getLastColumn() < header.length) sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold'); return sh; }
function reqsSheet_() { return headerSheet_(SHEET_REQS, REQ_HEADER); }
function reqFilesSheet_() { return headerSheet_(SHEET_REQ_FILES, REQ_FILE_HEADER); }
function reqStepsSheet_() { return cacheSheet_(SHEET_REQ_STEPS, REQ_STEP_HEADER); }
function canCost_(session) { return !!session && (session.role === 'admin' || (session.perms || []).indexOf('analysis') !== -1); }
function reqStepRow_(r) { return { id: String(r[0]), reqId: String(r[1]), date: textDate_(r[2]), kind: String(r[3]), text: String(r[4] || ''), amount: r[5] === '' ? null : Number(r[5]), partner: String(r[6] || ''), cost: r[7] === '' ? null : Number(r[7]), by: String(r[8] || ''), at: fmt_(r[9]) }; }
function reqSteps_(reqId, session) {
  var see = canCost_(session);
  return rowsOf_(SHEET_REQ_STEPS, REQ_STEP_HEADER).filter(function (r) { return String(r[1]) === String(reqId); }).map(reqStepRow_).map(function (x) { if (!see) { delete x.cost; x.costHidden = true; } return x; })
    .sort(function (a, b) { return (a.date || '9999') < (b.date || '9999') ? -1 : (a.date || '9999') > (b.date || '9999') ? 1 : a.at < b.at ? -1 : 1; });
}
function reqRowToObj_(r, withBody) {
  var o = { id: String(r[0]), biz: String(r[1]), cust: String(r[2]), title: String(r[3]), received: textDate_(r[5]), due: textDate_(r[6]), status: String(r[7]) || '접수',
    submitted: textDate_(r[8]), summary: String(r[9] || ''), quoteId: String(r[10] || ''), owner: String(r[11] || ''), by: String(r[12]), at: fmt_(r[13]), updated: fmt_(r[14]),
    prevId: String(r[16] || ''), linkType: String(r[17] || ''), contact: String(r[18] || '') };
  if (withBody) { o.body = String(r[4] || ''); o.log = parseJson_(r[15], []); }
  else o.snippet = String(r[4] || '').replace(/\s+/g, ' ').slice(0, 120);
  return o;
}
function findReq_(id) {
  var sh = reqsSheet_();
  if (!id || sh.getLastRow() < 2) return null;
  var hit = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
  return hit ? { row: hit.getRow(), raw: sh.getRange(hit.getRow(), 1, 1, REQ_HEADER.length).getValues()[0] } : null;
}
function reqFiles_(reqId) {
  var sh = reqFilesSheet_();
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, REQ_FILE_HEADER.length).getValues().filter(function (r) { return String(r[1]) === String(reqId); }).map(function (r) {
    return { id: String(r[0]), kind: String(r[2]), fileName: String(r[3]), mime: String(r[4]), size: Number(r[5]) || 0, by: String(r[6]), at: fmt_(r[7]), stepId: String(r[8] || '') };
  });
}
function reqsList_() {
  var sh = reqsSheet_(), counts = {};
  var fs = reqFilesSheet_();
  if (fs.getLastRow() >= 2) fs.getRange(2, 2, fs.getLastRow() - 1, 2).getValues().forEach(function (r) { var k = String(r[0]); var c = counts[k] || (counts[k] = { in: 0, out: 0 }); if (String(r[1]) === '제출') c.out++; else c.in++; });
  var st = {}; rowsOf_(SHEET_REQ_STEPS, REQ_STEP_HEADER).forEach(function (r) { var k = String(r[1]), c = st[k] || (st[k] = { n: 0, submit: 0, discount: 0, revise: 0, partner: 0, last: '' }); c.n++;
    var kd = String(r[3]); if (kd === '제출') c.submit++; else if (kd === '할인 요청') c.discount++; else if (kd === '수정 요청') c.revise++; else if (kd === '협력사 견적') c.partner++; var d = textDate_(r[2]); if (d > c.last) c.last = d; });
  var list = sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, REQ_HEADER.length).getValues().filter(function (r) { return r[0]; }).map(function (r) {
    var o = reqRowToObj_(r, false); o.files = counts[o.id] || { in: 0, out: 0 }; o.steps = st[o.id] || { n: 0, submit: 0, discount: 0, revise: 0, partner: 0, last: '' }; return o;
  });
  return { reqs: list.reverse() };
}
function reqsGet_(id, session) {
  var f = findReq_(id);
  if (!f) throw new Error('접수 건을 찾을 수 없습니다.');
  var o = reqRowToObj_(f.raw, true);
  o.files = reqFiles_(o.id);
  o.steps = reqSteps_(o.id, session); o.canCost = canCost_(session);
  if (o.prevId) { var pv = findReq_(o.prevId); o.prev = pv ? { id: o.prevId, title: String(pv.raw[3]), cust: String(pv.raw[2]), received: textDate_(pv.raw[5]), status: String(pv.raw[7]) } : null; }
  var sh = reqsSheet_(); o.next = sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, REQ_HEADER.length).getValues().filter(function (r) { return String(r[16]) === o.id; }).map(function (r) { return { id: String(r[0]), title: String(r[3]), linkType: String(r[17] || ''), received: textDate_(r[5]), status: String(r[7]) }; });
  if (o.quoteId) { var q = findQuote_(o.quoteId); o.quote = q ? { id: q.data.id, name: q.data.name, status: q.data.status, userName: q.data.userName } : null; }
  return { req: o };
}
function checkReq_(r) {
  r = r || {};
  var d = function (v) { v = String(v || '').trim(); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('날짜 형식은 YYYY-MM-DD 입니다: ' + v); return v; };
  var cust = String(r.cust || '').trim();
  if (!cust) throw new Error('거래처를 입력하세요.');
  var title = String(r.title || '').trim();
  if (!title) throw new Error('제목을 입력하세요.');
  return { biz: String(r.biz || '').slice(0, 30), cust: cust.slice(0, 100), title: title.slice(0, 200), body: String(r.body || '').slice(0, 40000), received: d(r.received), due: d(r.due),
    status: REQ_STATUS.indexOf(r.status) !== -1 ? r.status : '접수', submitted: d(r.submitted), summary: String(r.summary || '').slice(0, 3000), quoteId: String(r.quoteId || '').slice(0, 40), owner: String(r.owner || '').slice(0, 50),
    prevId: String(r.prevId || '').slice(0, 40), linkType: REQ_LINK_TYPES.indexOf(r.linkType) !== -1 ? r.linkType : (r.prevId ? '관련 건' : ''), contact: String(r.contact || '').slice(0, 100) };
}
var REQ_TO_QUOTE_STATUS = { '접수': '작성', '검토중': '작성', '보류': '작성', '제출': '제출', '수주': '수주', '미수주': '미수주' };
function reqsSave_(session, req) {
  var f = checkReq_(req.req), sh = reqsSheet_(), now = now_(), who = session.name;
  if (f.quoteId && !findQuote_(f.quoteId)) throw new Error('연결할 견적모음 건을 찾을 수 없습니다.');
  if (f.prevId && (f.prevId === req.id || !findReq_(f.prevId))) throw new Error('연결할 이전 견적을 찾을 수 없습니다.');
  var row = [f.biz, f.cust, f.title, f.body, "'" + f.received, "'" + f.due, f.status, "'" + f.submitted, f.summary, f.quoteId, f.owner];
  var tail = [f.prevId, f.prevId ? f.linkType : '', f.contact];
  var id, log;
  if (req.id) {
    var found = findReq_(req.id);
    if (!found) throw new Error('접수 건을 찾을 수 없습니다.');
    var old = reqRowToObj_(found.raw, true);
    id = old.id; log = old.log || [];
    if (old.status !== f.status) log.push({ at: now, by: who, text: '상태 ' + old.status + ' → ' + f.status });
    if (old.quoteId !== f.quoteId) log.push({ at: now, by: who, text: f.quoteId ? '견적모음 연결' : '견적모음 연결 해제' });
    if (old.submitted !== f.submitted && f.submitted) log.push({ at: now, by: who, text: '제출일 ' + f.submitted });
    if (old.summary !== f.summary && f.summary) log.push({ at: now, by: who, text: '제출 단가 요약 수정' });
    if (old.prevId !== f.prevId) log.push({ at: now, by: who, text: f.prevId ? '이전 견적 연결 (' + f.linkType + ')' : '이전 견적 연결 해제' });
    if (log.length > 200) log = log.slice(-200);
    sh.getRange(found.row, 2, 1, row.length).setValues([row]);
    sh.getRange(found.row, 15, 1, 2 + tail.length).setValues([[now, JSON.stringify(log)].concat(tail)]);
  } else {
    id = newId_('Q');
    log = [{ at: now, by: who, text: '접수 등록' + (f.received ? ' (받은 날 ' + f.received + ')' : '') + (f.prevId ? ' · 이전 견적 연결 (' + f.linkType + ')' : '') }];
    sh.appendRow([id].concat(row).concat([session.name + ' (' + session.id + ')', now, now, JSON.stringify(log)]).concat(tail));
  }
  // 연결된 견적모음 상태도 맞춤
  if (f.quoteId) { var q = findQuote_(f.quoteId); if (q) quotesSheet_().getRange(q.row, 8).setValue(REQ_TO_QUOTE_STATUS[f.status]); }
  return reqsGet_(id, session);
}
function reqAddLog_(id, session, text) {
  var found = findReq_(id); if (!found) return;
  var log = parseJson_(found.raw[15], []);
  log.push({ at: now_(), by: session.name, text: text });
  if (log.length > 200) log = log.slice(-200);
  reqsSheet_().getRange(found.row, 15, 1, 2).setValues([[now_(), JSON.stringify(log)]]);
}
function reqsUpload_(session, req) {
  if (!findReq_(req.id)) throw new Error('접수 건을 찾을 수 없습니다.');
  var kind = req.kind === '제출' ? '제출' : '받은', stepId = String(req.stepId || '');
  if (stepId) { var sf = findRow_(SHEET_REQ_STEPS, REQ_STEP_HEADER, stepId); if (!sf || String(sf.raw[1]) !== String(req.id)) throw new Error('단계를 찾을 수 없습니다.'); kind = String(sf.raw[3]) === '제출' ? '제출' : '받은'; }
  var bytes = Utilities.base64Decode(String(req.data || ''));
  if (!bytes.length) throw new Error('파일이 비어 있습니다.');
  if (bytes.length > DOC_MAX_BYTES) throw new Error('파일은 20MB까지 올릴 수 있습니다.');
  var fileName = String(req.fileName || '파일').replace(/[\\/:*?"<>|]/g, '_').slice(0, 150);
  var file = docsFolder_().createFile(Utilities.newBlob(bytes, String(req.mime || 'application/octet-stream'), fileName));
  reqFilesSheet_().appendRow([file.getId(), String(req.id), kind, fileName, String(req.mime || 'application/octet-stream'), bytes.length, session.name, now_(), stepId]);
  reqAddLog_(req.id, session, (kind === '제출' ? '제출 파일' : '받은 파일') + ' 추가: ' + fileName);
  return reqsGet_(req.id, session);
}
function findReqFile_(fileId) {
  var sh = reqFilesSheet_();
  if (!fileId || sh.getLastRow() < 2) return null;
  var hit = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(fileId)).matchEntireCell(true).findNext();
  if (!hit) return null;
  var r = sh.getRange(hit.getRow(), 1, 1, REQ_FILE_HEADER.length).getValues()[0];
  return { row: hit.getRow(), id: String(r[0]), reqId: String(r[1]), kind: String(r[2]), fileName: String(r[3]), mime: String(r[4]) };
}
function reqsFile_(fileId) {
  var f = findReqFile_(fileId);
  if (!f) throw new Error('파일을 찾을 수 없습니다.');
  return { data: Utilities.base64Encode(DriveApp.getFileById(f.id).getBlob().getBytes()), fileName: f.fileName, mime: f.mime };
}
function reqsFileDelete_(session, fileId) {
  var f = findReqFile_(fileId);
  if (!f) throw new Error('파일을 찾을 수 없습니다.');
  try { DriveApp.getFileById(f.id).setTrashed(true); } catch (e) { /* 이미 없음 */ }
  reqFilesSheet_().deleteRow(f.row);
  reqAddLog_(f.reqId, session, '파일 삭제: ' + f.fileName);
  return reqsGet_(f.reqId, session);
}
function reqsZip_(id) {
  var files = reqFiles_(id);
  if (!files.length) throw new Error('파일이 없습니다.');
  var used = {};
  var blobs = files.map(function (f) {
    var nm = (f.kind === '제출' ? '제출_' : '받은_') + f.fileName, k = 2, base = nm.replace(/(\.[^.]+)?$/, ''), ext = (nm.match(/\.[^.]+$/) || [''])[0];
    while (used[nm]) nm = base + '(' + (k++) + ')' + ext;
    used[nm] = true;
    return DriveApp.getFileById(f.id).getBlob().setName(nm);
  });
  return { data: Utilities.base64Encode(Utilities.zip(blobs, '견적접수.zip').getBytes()) };
}
function reqsDelete_(session, id) {
  var found = findReq_(id);
  if (!found) throw new Error('접수 건을 찾을 수 없습니다.');
  if (session.role !== 'admin' && String(found.raw[12]).indexOf('(' + session.id + ')') === -1) throw new Error('등록한 사람이나 관리자만 삭제할 수 있습니다.');
  reqFiles_(id).forEach(function (f) { try { DriveApp.getFileById(f.id).setTrashed(true); } catch (e) { /* 무시 */ } });
  var fs = reqFilesSheet_();
  if (fs.getLastRow() >= 2) {
    var ids = fs.getRange(2, 2, fs.getLastRow() - 1, 1).getValues();
    for (var i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]) === String(id)) fs.deleteRow(i + 2);
  }
  var ss = reqStepsSheet_();
  if (ss.getLastRow() >= 2) { var sids = ss.getRange(2, 2, ss.getLastRow() - 1, 1).getValues(); for (var j = sids.length - 1; j >= 0; j--) if (String(sids[j][0]) === String(id)) ss.deleteRow(j + 2); }
  reqsSheet_().deleteRow(found.row);
  return {};
}

/** 진행 기록 단계 저장. 제출·수주·미수주 단계는 접수 건 상태·제출일도 맞춤 */
function reqStepClean_(x) {
  x = x || {};
  var date = String(x.date || '').trim(); if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('날짜 형식은 YYYY-MM-DD 입니다: ' + date);
  var kind = REQ_STEP_KINDS.indexOf(x.kind) !== -1 ? x.kind : '메모';
  var num = function (v, nm) { if (v === '' || v == null) return ''; var n = Number(String(v).replace(/[,\s원]/g, '')); if (!isFinite(n) || n < 0) throw new Error(nm + ' 금액을 확인하세요.'); return n; };
  return { date: date, kind: kind, text: String(x.text || '').slice(0, 20000), amount: num(x.amount, '제출'), partner: String(x.partner || '').trim().slice(0, 60), cost: num(x.cost, '매입') };
}
function reqApplyStep_(reqId, v, session) {
  var f = findReq_(reqId); if (!f) return;
  var st = String(f.raw[7]) || '접수', sub = textDate_(f.raw[8]), ns = st, nsub = sub;
  if (v.kind === '제출') { if (['접수', '검토중', '보류'].indexOf(st) !== -1) ns = '제출'; if (v.date && v.date > sub) nsub = v.date; }
  else if (v.kind === '수주' || v.kind === '미수주') ns = v.kind;
  else if ((v.kind === '수정 요청' || v.kind === '할인 요청') && st === '제출') ns = '검토중';
  if (ns === st && nsub === sub) return;
  reqsSheet_().getRange(f.row, 8, 1, 2).setValues([[ns, "'" + nsub]]);
  if (ns !== st) reqAddLog_(reqId, session, '상태 ' + st + ' → ' + ns + ' (' + v.kind + ' 단계)');
  var qid = String(f.raw[10] || ''); if (qid && ns !== st) { var q = findQuote_(qid); if (q) quotesSheet_().getRange(q.row, 8).setValue(REQ_TO_QUOTE_STATUS[ns]); }
}
function reqStepSave_(session, req) {
  var reqId = String(req.reqId || ''); if (!findReq_(reqId)) throw new Error('접수 건을 찾을 수 없습니다.');
  var v = reqStepClean_(req.step), see = canCost_(session), now = now_(), sh = reqStepsSheet_();
  if (req.id) {
    var f = findRow_(SHEET_REQ_STEPS, REQ_STEP_HEADER, req.id); if (!f || String(f.raw[1]) !== reqId) throw new Error('단계를 찾을 수 없습니다.');
    var cost = see ? v.cost : f.raw[7]; // 분석 권한이 없으면 매입 금액은 그대로 둠
    f.sh.getRange(f.row, 3, 1, 6).setValues([["'" + v.date, v.kind, v.text, v.amount, v.partner, cost]]);
    f.sh.getRange(f.row, 11).setValue(now);
    reqAddLog_(reqId, session, '진행 기록 수정: ' + v.kind);
  } else {
    sh.appendRow([newId_('P'), reqId, "'" + v.date, v.kind, v.text, v.amount, v.partner, see ? v.cost : '', session.name, now, now]);
    reqAddLog_(reqId, session, '진행 기록 추가: ' + v.kind + (v.date ? ' (' + v.date + ')' : ''));
  }
  reqApplyStep_(reqId, v, session);
  return reqsGet_(reqId, session);
}
function reqStepDelete_(session, id) {
  var f = findRow_(SHEET_REQ_STEPS, REQ_STEP_HEADER, id); if (!f) throw new Error('단계를 찾을 수 없습니다.');
  var reqId = String(f.raw[1]);
  reqFiles_(reqId).filter(function (x) { return x.stepId === id; }).forEach(function (x) { var ff = findReqFile_(x.id); if (ff) reqFilesSheet_().getRange(ff.row, 9).setValue(''); }); // 파일은 남기고 단계 연결만 해제
  f.sh.deleteRow(f.row);
  reqAddLog_(reqId, session, '진행 기록 삭제: ' + String(f.raw[3]));
  return reqsGet_(reqId, session);
}
/** 다른 곳(노션 등)에서 정리한 견적을 한 번에: items[{key,title,cust,contact,received,due,status,body,prev,prevType,steps[]}] · 같은 제목+받은 날은 건너뜀 */
function reqsImport_(session, req) {
  var items = (req.items || []).slice(0, 500), lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = reqsSheet_(), have = {}, byKey = {}, see = canCost_(session), now = now_(), res = { added: 0, skipped: 0, steps: 0 };
    if (sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, REQ_HEADER.length).getValues().forEach(function (r) { have[String(r[3]).trim() + '|' + textDate_(r[5])] = String(r[0]); });
    var rows = [], steps = [];
    items.forEach(function (it, i) {
      var f; try { f = checkReq_({ cust: it.cust || '(거래처 미정)', title: it.title, body: it.body, received: it.received, due: it.due, status: it.status, contact: it.contact, owner: it.owner }); } catch (e) { throw new Error((i + 1) + '번째 견적: ' + e.message); }
      var k = f.title + '|' + f.received;
      if (have[k]) { res.skipped++; if (it.key) byKey[it.key] = have[k]; return; }
      var id = newId_('Q') + i; have[k] = id; if (it.key) byKey[it.key] = id;
      var prev = it.prev ? (byKey[it.prev] || '') : '';
      var log = [{ at: now, by: session.name, text: '가져오기로 등록' + (req.source ? ' (' + String(req.source).slice(0, 30) + ')' : '') }];
      rows.push([id, f.biz, f.cust, f.title, f.body, "'" + f.received, "'" + f.due, f.status, "'" + f.submitted, f.summary, '', f.owner, session.name + ' (' + session.id + ')', now, now, JSON.stringify(log), prev, prev ? (REQ_LINK_TYPES.indexOf(it.prevType) !== -1 ? it.prevType : '관련 건') : '', f.contact]);
      (it.steps || []).slice(0, 100).forEach(function (x, j) {
        var v; try { v = reqStepClean_(x); } catch (e) { throw new Error((i + 1) + '번째 견적 ' + (j + 1) + '번째 단계: ' + e.message); }
        steps.push([newId_('P') + i + '_' + j, id, "'" + v.date, v.kind, v.text, v.amount, v.partner, see ? v.cost : '', session.name, now, now]);
        if (v.kind === '제출' && v.date) { var rr = rows[rows.length - 1]; if (v.date > String(rr[8]).replace(/^'/, '')) rr[8] = "'" + v.date; }
      });
      res.added++;
    });
    if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, REQ_HEADER.length).setValues(rows);
    if (steps.length) { var ss = reqStepsSheet_(); ss.getRange(ss.getLastRow() + 1, 1, steps.length, REQ_STEP_HEADER.length).setValues(steps); }
    res.steps = steps.length;
    return res;
  } finally { lock.releaseLock(); }
}

/* ───────────── 일정 (달력 · 할 일 · 휴가 · 공휴일) ─────────────
 * 로그인한 사람 모두 사용 (팀 공유)
 * 공휴일: 구글 캘린더 "대한민국의 휴일" 공개 캘린더(키 필요 없음) + 관리자가 넣는 회사 휴무일
 */
var SHEET_EVENTS = '일정';
var EVENT_HEADER = ['ID', '시작일', '종료일', '제목', '메모', '공개', '작성자ID', '작성자', '작성일시'];
var SHEET_TASKS = '할일규칙';
var TASK_HEADER = ['ID', '업체', '제목', '규칙', '휴일처리', '담당ID', '담당', '메모', '사용', '시작일', '작성자', '작성일시'];
var SHEET_TASK_DONE = '할일완료';
var TASK_DONE_HEADER = ['규칙ID', '기한일', '완료일시', '완료자', '메모'];
var SHEET_LEAVES = '휴가';
var LEAVE_HEADER = ['ID', '아이디', '이름', '종류', '시작일', '종료일', '메모', '등록자', '등록일시', '시작시각', '종료시각', '시간'];
var LEAVE_KINDS = ['연차', '오전 반차', '오후 반차', '병가', '경조', '공가', '대체휴무', '기타', '야간근무', '휴일근무', '당직'];
var LEAVE_ALIAS = { '반차(오전)': '오전 반차', '반차(오후)': '오후 반차', '오전반차': '오전 반차', '오후반차': '오후 반차', '반차': '오후 반차' };
function isWorkKind_(k) { return /근무|당직/.test(k); }
var SHEET_GRANTS = '연차부여';
var GRANT_HEADER = ['연도', '아이디', '이름', '부여일수'];
var SHEET_DUTY_OVR = '당직변경';
var DUTY_OVR_HEADER = ['규칙ID', '주시작', '아이디', '이름', '시간', '취소', '메모', '등록자', '등록일시'];
var SHEET_HOLI = '공휴일';
var HOLI_HEADER = ['날짜', '이름', '구분'];
var KR_HOLIDAY_ICS = 'https://calendar.google.com/calendar/ical/ko.south_korea%23holiday%40group.v.calendar.google.com/public/basic.ics';

function ymd_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
function checkDate_(v, label) { v = String(v || '').trim().replace(/^'/, ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error((label || '날짜') + '를 YYYY-MM-DD 형식으로 넣으세요.'); return v; }
var ROWS_MEMO_ = null; // 여러 탭을 한 번에 읽을 때만 잠깐 사용 (읽기 전용 요청)
function rowsOf_(sheet, header) { if (ROWS_MEMO_ && ROWS_MEMO_[sheet]) return ROWS_MEMO_[sheet]; var rows = rowsOfRaw_(sheet, header); if (ROWS_MEMO_) ROWS_MEMO_[sheet] = rows; return rows; }
function rowsOfRaw_(sheet, header) { var sh = cacheSheet_(sheet, header); return sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, header.length).getValues().filter(function (r) { return r[0] !== ''; }); }
function findRow_(sheet, header, id) {
  var sh = cacheSheet_(sheet, header);
  if (!id || sh.getLastRow() < 2) return null;
  var hit = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
  return hit ? { sh: sh, row: hit.getRow(), raw: sh.getRange(hit.getRow(), 1, 1, header.length).getValues()[0] } : null;
}
function td_(v) { return textDate_(v); }

var KR_HOLIDAY_CAL = 'ko.south_korea#holiday@group.v.calendar.google.com';
/** 구글 캘린더를 못 읽을 때 쓰는 기본 목록 (법정 공휴일·대체공휴일) */
var KR_HOLIDAY_BUILTIN = [
  ['2026-01-01', '신정'], ['2026-02-16', '설날 연휴'], ['2026-02-17', '설날'], ['2026-02-18', '설날 연휴'], ['2026-03-01', '삼일절'], ['2026-03-02', '대체공휴일(삼일절)'],
  ['2026-05-05', '어린이날'], ['2026-05-24', '부처님오신날'], ['2026-05-25', '대체공휴일(부처님오신날)'], ['2026-06-03', '전국동시지방선거'], ['2026-06-06', '현충일'],
  ['2026-08-15', '광복절'], ['2026-08-17', '대체공휴일(광복절)'], ['2026-09-24', '추석 연휴'], ['2026-09-25', '추석'], ['2026-09-26', '추석 연휴'],
  ['2026-10-03', '개천절'], ['2026-10-05', '대체공휴일(개천절)'], ['2026-10-09', '한글날'], ['2026-12-25', '기독탄신일'],
  ['2027-01-01', '신정'], ['2027-02-06', '설날 연휴'], ['2027-02-07', '설날'], ['2027-02-08', '설날 연휴'], ['2027-02-09', '대체공휴일(설날)'], ['2027-03-01', '삼일절'],
  ['2027-05-05', '어린이날'], ['2027-05-13', '부처님오신날'], ['2027-06-06', '현충일'], ['2027-08-15', '광복절'], ['2027-08-16', '대체공휴일(광복절)'],
  ['2027-09-14', '추석 연휴'], ['2027-09-15', '추석'], ['2027-09-16', '추석 연휴'], ['2027-10-03', '개천절'], ['2027-10-04', '대체공휴일(개천절)'],
  ['2027-10-09', '한글날'], ['2027-10-11', '대체공휴일(한글날)'], ['2027-12-25', '기독탄신일'], ['2027-12-27', '대체공휴일(기독탄신일)']
];

/** 구글 캘린더 "대한민국의 휴일"을 직접 읽기 (캘린더 권한 필요) */
function holidaysFromCalendar_() {
  var cal = CalendarApp.getCalendarById(KR_HOLIDAY_CAL);
  if (!cal) { try { cal = CalendarApp.subscribeToCalendar(KR_HOLIDAY_CAL, { hidden: true }); } catch (e) { cal = null; } }
  if (!cal) throw new Error('"대한민국의 휴일" 캘린더를 찾지 못했습니다.');
  var y = Number(Utilities.formatDate(new Date(), TZ, 'yyyy'));
  var events = cal.getEvents(new Date(y - 1, 0, 1), new Date(y + 2, 0, 1)), out = [];
  events.forEach(function (ev) {
    if (!ev.isAllDayEvent()) return;
    var d = ev.getAllDayStartDate(), e = ev.getAllDayEndDate(), desc = String(ev.getDescription() || '');
    for (var t = new Date(d.getTime()); t < e; t = new Date(t.getTime() + 86400000)) out.push({ date: ymd_(t), name: ev.getTitle(), off: !/기념일|observance/i.test(desc) });
  });
  return out;
}
function holidaysFromIcs_() {
  var res = UrlFetchApp.fetch(KR_HOLIDAY_ICS, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('응답 코드 ' + res.getResponseCode());
  return parseHolidayIcs_(res.getContentText());
}
function holidayDedupe_(list) {
  var seen = {};
  return list.filter(function (h) { var k = h.date + h.name; if (seen[k]) return false; seen[k] = true; return true; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}
/** 공휴일 받기: 구글 캘린더 → 공개 ics → (실패) 시트에 저장된 목록 → 기본 목록. 결과 설명도 같이 돌려줌 */
function loadHolidays_() {
  var list = null, source = '', errs = [];
  try { list = holidaysFromCalendar_(); source = '구글 캘린더'; } catch (e) { errs.push('캘린더: ' + e.message); }
  if (!list || !list.length) { try { list = holidaysFromIcs_(); source = '공개 캘린더 주소(ics)'; } catch (e) { errs.push('ics: ' + e.message); } }
  var sh = cacheSheet_(SHEET_HOLI, HOLI_HEADER);
  if (list && list.length) {
    list = holidayDedupe_(list);
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, HOLI_HEADER.length).clearContent();
    sh.getRange(2, 1, list.length, 3).setValues(list.map(function (h) { return ["'" + h.date, h.name, h.off ? '공휴일' : '기념일']; }));
    return { list: list, source: source, ok: true, errors: errs };
  }
  list = rowsOf_(SHEET_HOLI, HOLI_HEADER).map(function (r) { return { date: td_(r[0]), name: String(r[1]), off: String(r[2]) !== '기념일' }; });
  if (list.length) return { list: list, source: '시트에 저장된 목록', ok: false, errors: errs };
  return { list: KR_HOLIDAY_BUILTIN.map(function (h) { return { date: h[0], name: h[1], off: true }; }), source: '기본 목록(2026~2027)', ok: false, errors: errs };
}
/** 12시간 캐시 · 제대로 못 받았으면 10분만 캐시해서 곧 다시 시도 */
function krHolidays_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('KR_HOLI');
  if (hit) return JSON.parse(hit);
  var r = loadHolidays_();
  try { cache.put('KR_HOLI', JSON.stringify(r.list), r.ok ? 43200 : 600); } catch (e) { /* 생략 */ }
  return r.list;
}
/** 관리자: 지금 다시 받기 */
function refreshHolidays_() {
  CacheService.getScriptCache().remove('KR_HOLI');
  var r = loadHolidays_();
  try { CacheService.getScriptCache().put('KR_HOLI', JSON.stringify(r.list), r.ok ? 43200 : 600); } catch (e) { /* 생략 */ }
  return { ok: r.ok, source: r.source, count: r.list.length, errors: r.errors };
}
/** 편집기·메뉴에서 실행: 캘린더 권한 승인 + 결과 확인 */
function setupHolidays() {
  var r = refreshHolidays_();
  notify_(r.ok ? '공휴일 ' + r.count + '개를 받았습니다. (' + r.source + ')' : '공휴일을 받지 못했습니다. 지금은 ' + r.source + '을(를) 씁니다.\n' + r.errors.join('\n'));
}
function parseHolidayIcs_(text) {
  var lines = String(text).replace(/\r\n[ \t]/g, '').split(/\r?\n/), out = [], ev = null;
  lines.forEach(function (l) {
    if (l === 'BEGIN:VEVENT') ev = {};
    else if (l === 'END:VEVENT') {
      if (ev && ev.start) {
        var s = ev.start, e = ev.end || null, d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)));
        var endD = e ? new Date(Date.UTC(+e.slice(0, 4), +e.slice(4, 6) - 1, +e.slice(6, 8))) : new Date(d.getTime() + 86400000);
        for (var t = d; t < endD; t = new Date(t.getTime() + 86400000)) out.push({ date: t.toISOString().slice(0, 10), name: ev.name || '', off: !/기념일|observance/i.test(ev.desc || '') });
      }
      ev = null;
    } else if (ev) {
      var m = /^DTSTART[^:]*:(\d{8})/.exec(l); if (m) ev.start = m[1];
      m = /^DTEND[^:]*:(\d{8})/.exec(l); if (m) ev.end = m[1];
      m = /^SUMMARY[^:]*:(.*)$/.exec(l); if (m) ev.name = m[1].replace(/\\,/g, ',').trim();
      m = /^DESCRIPTION[^:]*:(.*)$/.exec(l); if (m) ev.desc = m[1];
    }
  });
  var seen = {};
  return out.filter(function (h) { var k = h.date + h.name; if (seen[k]) return false; seen[k] = true; return true; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}
function companyHolidays_() {
  var raw = PropertiesService.getScriptProperties().getProperty('COMPANY_HOLI');
  return raw ? JSON.parse(raw) : [];
}
function saveCompanyHolidays_(list) {
  var clean = (list || []).map(function (h) { return { date: checkDate_(h.date), name: String(h.name || '회사 휴무').trim().slice(0, 40) || '회사 휴무' }; }).slice(0, 200);
  PropertiesService.getScriptProperties().setProperty('COMPANY_HOLI', JSON.stringify(clean));
  return { companyHolidays: clean };
}

/** 달력에 필요한 것 한 번에 */
function calAll_(session) {
  var events = rowsOf_(SHEET_EVENTS, EVENT_HEADER).map(function (r) {
    return { id: String(r[0]), start: td_(r[1]), end: td_(r[2]) || td_(r[1]), title: String(r[3]), memo: String(r[4] || ''), private: String(r[5]) === '나만', ownerId: String(r[6]), owner: String(r[7]), at: fmt_(r[8]) };
  }).filter(function (e) { return !e.private || e.ownerId === session.id; });
  var tasks = rowsOf_(SHEET_TASKS, TASK_HEADER).map(function (r) {
    return { id: String(r[0]), cust: String(r[1] || ''), title: String(r[2]), rule: parseJson_(r[3], { type: 'once' }), adjust: String(r[4] || 'prev'), assigneeId: String(r[5] || ''), assignee: String(r[6] || ''),
      memo: String(r[7] || ''), active: String(r[8]) !== 'N', start: td_(r[9]), by: String(r[10]), at: fmt_(r[11]) };
  });
  var since = ymd_(new Date(Date.now() - 400 * 86400000));
  var done = rowsOf_(SHEET_TASK_DONE, TASK_DONE_HEADER).map(function (r) { return { taskId: String(r[0]), date: td_(r[1]), at: fmt_(r[2]), by: String(r[3]), memo: String(r[4] || '') }; })
    .filter(function (d) { return d.date >= since; });
  var leaves = rowsOf_(SHEET_LEAVES, LEAVE_HEADER).map(function (r) {
    return { id: String(r[0]), userId: String(r[1]), name: String(r[2]), kind: String(r[3]), start: td_(r[4]), end: td_(r[5]) || td_(r[4]), memo: String(r[6] || ''), by: String(r[7]), at: fmt_(r[8]),
      from: hm_(r[9]), to: hm_(r[10]), hours: Number(r[11]) || 0 };
  });
  var grants = rowsOf_(SHEET_GRANTS, GRANT_HEADER).map(function (r) { return { year: String(r[0]), userId: String(r[1]), name: String(r[2]), days: Number(r[3]) || 0 }; });
  var users = calUsers_(), link = calLink_(), rl = function (x) { return calRelink_(x, link); };
  leaves.forEach(rl); grants.forEach(rl);
  var dutyOvr = rowsOf_(SHEET_DUTY_OVR, DUTY_OVR_HEADER).map(function (r) { return { ruleId: String(r[0]), week: td_(r[1]), userId: String(r[2] || ''), name: String(r[3] || ''), hours: r[4] === '' ? null : Number(r[4]), cancel: String(r[5]) === 'Y', memo: String(r[6] || ''), by: String(r[7] || ''), at: fmt_(r[8]) }; });
  dutyOvr.forEach(function (o) { if (o.userId) rl(o); });
  return { events: events, tasks: tasks, done: done, leaves: leaves, grants: grants, users: users, holidays: krHolidays_(), companyHolidays: companyHolidays_(), today: ymd_(new Date()),
    dutyRules: dutyRules_(), dutyOverrides: dutyOvr, staffInfo: staffInfo_() };
}

function eventSave_(session, req) {
  var e = req.event || {}, start = checkDate_(e.start, '시작일'), end = e.end ? checkDate_(e.end, '종료일') : start;
  if (end < start) throw new Error('종료일이 시작일보다 빠릅니다.');
  var title = String(e.title || '').trim(); if (!title) throw new Error('일정 제목을 입력하세요.');
  var row = ["'" + start, "'" + end, title.slice(0, 100), String(e.memo || '').slice(0, 1000), e.private ? '나만' : '팀'];
  if (req.id) {
    var f = findRow_(SHEET_EVENTS, EVENT_HEADER, req.id); if (!f) throw new Error('일정을 찾을 수 없습니다.');
    if (String(f.raw[6]) !== session.id && session.role !== 'admin') throw new Error('작성한 사람이나 관리자만 고칠 수 있습니다.');
    f.sh.getRange(f.row, 2, 1, row.length).setValues([row]);
  } else cacheSheet_(SHEET_EVENTS, EVENT_HEADER).appendRow([newId_('C')].concat(row).concat([session.id, session.name, now_()]));
  return calAll_(session);
}
function eventDelete_(session, id) {
  var f = findRow_(SHEET_EVENTS, EVENT_HEADER, id); if (!f) throw new Error('일정을 찾을 수 없습니다.');
  if (String(f.raw[6]) !== session.id && session.role !== 'admin') throw new Error('작성한 사람이나 관리자만 지울 수 있습니다.');
  f.sh.deleteRow(f.row);
  return calAll_(session);
}

var TASK_TYPES = ['once', 'daily', 'monthEnd', 'monthDay', 'weekly', 'yearly'];
function cleanRule_(r) {
  r = r || {};
  var type = TASK_TYPES.indexOf(r.type) !== -1 ? r.type : 'once', out = { type: type };
  if (type === 'once') out.date = checkDate_(r.date, '날짜');
  if (type === 'monthDay') { out.day = Math.round(Number(r.day)); if (!(out.day >= 1 && out.day <= 31)) throw new Error('매월 며칠인지 1~31로 넣으세요.'); }
  if (type === 'daily') out.workdays = r.workdays !== false;
  if (type === 'weekly') { out.dow = Math.round(Number(r.dow)); if (!(out.dow >= 0 && out.dow <= 6)) throw new Error('요일을 고르세요.'); }
  if (type === 'yearly') { out.month = Math.round(Number(r.month)); out.day = Math.round(Number(r.day)); if (!(out.month >= 1 && out.month <= 12 && out.day >= 1 && out.day <= 31)) throw new Error('매년 몇 월 며칠인지 넣으세요.'); }
  return out;
}
function taskSave_(session, req) {
  var t = req.task || {};
  var title = String(t.title || '').trim(); if (!title) throw new Error('할 일 제목을 입력하세요.');
  var rule = cleanRule_(t.rule), adjust = ['prev', 'next', 'none'].indexOf(t.adjust) !== -1 ? t.adjust : 'prev';
  var start = t.start ? checkDate_(t.start, '시작일') : ymd_(new Date());
  var row = [String(t.cust || '').slice(0, 100), title.slice(0, 200), JSON.stringify(rule), adjust, String(t.assigneeId || ''), String(t.assignee || '').slice(0, 50), String(t.memo || '').slice(0, 1000), t.active === false ? 'N' : 'Y', "'" + start];
  if (req.id) {
    var f = findRow_(SHEET_TASKS, TASK_HEADER, req.id); if (!f) throw new Error('할 일을 찾을 수 없습니다.');
    f.sh.getRange(f.row, 2, 1, row.length).setValues([row]);
  } else cacheSheet_(SHEET_TASKS, TASK_HEADER).appendRow([newId_('T')].concat(row).concat([session.name, now_()]));
  return calAll_(session);
}
function taskDelete_(session, id) {
  var f = findRow_(SHEET_TASKS, TASK_HEADER, id); if (!f) throw new Error('할 일을 찾을 수 없습니다.');
  f.sh.deleteRow(f.row);
  return calAll_(session);
}
/** 체크(완료) · 체크 해제 */
function taskDone_(session, req) {
  var id = String(req.id || ''), date = checkDate_(req.date, '기한일');
  if (!findRow_(SHEET_TASKS, TASK_HEADER, id)) throw new Error('할 일을 찾을 수 없습니다.');
  var sh = cacheSheet_(SHEET_TASK_DONE, TASK_DONE_HEADER), rows = sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
  var idx = -1;
  rows.forEach(function (r, i) { if (String(r[0]) === id && td_(r[1]) === date) idx = i; });
  if (req.undo) { if (idx !== -1) sh.deleteRow(idx + 2); }
  else if (idx === -1) sh.appendRow([id, "'" + date, now_(), session.name, String(req.memo || '').slice(0, 500)]);
  return calAll_(session);
}

function leaveSave_(session, req) {
  var l = req.leave || {};
  var userId = String(l.userId || session.id), lk = calLink_().byStaff[userId]; if (lk) userId = lk;
  if (userId !== session.id && session.role !== 'admin') throw new Error('다른 사람의 휴가는 관리자만 등록할 수 있습니다.');
  var u = calUsers_().filter(function (x) { return x.id === userId; })[0];
  if (!u) throw new Error('직원을 찾을 수 없습니다.');
  var v = cleanLeave_(l);
  var sh = leaveSheet_();
  if (req.id) {
    var f = findRow_(SHEET_LEAVES, LEAVE_HEADER, req.id); if (!f) throw new Error('기록을 찾을 수 없습니다.');
    if (String(f.raw[1]) !== session.id && session.role !== 'admin') throw new Error('본인이나 관리자만 고칠 수 있습니다.');
    f.sh.getRange(f.row, 2, 1, 6).setValues([[userId, u.name, v.kind, "'" + v.start, "'" + v.end, v.memo]]);
    f.sh.getRange(f.row, 10, 1, 3).setValues([["'" + v.from, "'" + v.to, v.hours]]);
  } else sh.appendRow(leaveRow_(newId_('L'), userId, u.name, v, session.name));
  return calAll_(session);
}
/** 시각 값 → 'HH:mm' (시트가 시간으로 바꿔 버린 경우도 처리) */
function hm_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'HH:mm');
  var m = /^(\d{1,2}):(\d{2})/.exec(String(v || '').replace(/^'/, '').trim());
  return m ? ('0' + m[1]).slice(-2) + ':' + m[2] : '';
}
function leaveSheet_() {
  var sh = cacheSheet_(SHEET_LEAVES, LEAVE_HEADER);
  if (sh.getLastColumn && sh.getLastColumn() < LEAVE_HEADER.length) sh.getRange(1, 1, 1, LEAVE_HEADER.length).setValues([LEAVE_HEADER]).setFontWeight('bold');
  return sh;
}
function cleanLeave_(l) {
  var k = String(l.kind || '').trim(); k = LEAVE_ALIAS[k] || k;
  if (LEAVE_KINDS.indexOf(k) === -1) throw new Error('종류 "' + k + '"를 알 수 없습니다.');
  var start = checkDate_(l.start, '시작일'), end = l.end ? checkDate_(l.end, '종료일') : start;
  if (/반차/.test(k)) end = start;
  if (end < start) throw new Error('종료일이 시작일보다 빠릅니다.');
  var work = isWorkKind_(k), hours = work ? Math.round(Number(l.hours) * 100) / 100 || 0 : 0;
  if (hours < 0 || hours > 400) throw new Error('추가근무 시간을 확인하세요.');
  return { kind: k, start: start, end: end, memo: String(l.memo || '').slice(0, 500), from: work ? hm_(l.from) : '', to: work ? hm_(l.to) : '', hours: hours };
}
function leaveRow_(id, userId, name, v, by) {
  return [id, userId, name, v.kind, "'" + v.start, "'" + v.end, v.memo, by, now_(), "'" + v.from, "'" + v.to, v.hours];
}
/** 휴가·근무 대상: 사용 중인 계정 + 계정 없는 직원(이름만, 관리자가 추가) */
/* ── 직원 목록 (사업자·부서·메일·계정 연결) ── */
var SHEET_STAFF = '직원';
var STAFF_HEADER = ['ID', '이름', '사업자', '부서', '이메일', '계정아이디', '재직', '주간요약', '메모', '팀'];
var BIZ_LIST = ['조일물류', '명일로지스', '조일로지스'];
function calStaff_() {
  var rows = rowsOf_(SHEET_STAFF, STAFF_HEADER);
  if (!rows.length) { // 예전 "계정 없는 직원" 명단 옮기기
    var old = parseJson_(PropertiesService.getScriptProperties().getProperty('CAL_STAFF'), []);
    if (old.length) { staffWrite_(old.map(function (x) { return { id: x.id, name: x.name, active: true }; })); rows = rowsOf_(SHEET_STAFF, STAFF_HEADER); }
  }
  return rows.map(function (r) { return { id: String(r[0]), name: String(r[1]), biz: String(r[2] || ''), dept: String(r[3] || ''), email: String(r[4] || ''), account: String(r[5] || ''), active: String(r[6]) !== 'N', weekly: String(r[7]) === 'Y', memo: String(r[8] || ''), team: String(r[9] || '') }; });
}
function staffWrite_(list) {
  var sh = cacheSheet_(SHEET_STAFF, STAFF_HEADER);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, STAFF_HEADER.length).clearContent();
  if (list.length) sh.getRange(2, 1, list.length, STAFF_HEADER.length).setValues(list.map(function (x) {
    return [x.id, x.name, x.biz || '', x.dept || '', x.email || '', x.account || '', x.active === false ? 'N' : 'Y', x.weekly ? 'Y' : '', x.memo || '', x.team || ''];
  }));
}
/** 휴가·근무 대상: 사용 중인 계정 + 계정 없는 재직 직원 */
/** 직원 목록에서 계정과 연결된 사람: 직원ID → 계정ID, 계정ID → 직원 이름 */
var CAL_LINK_ = null; // 한 번의 요청 안에서만 재사용
function calLink_() {
  if (CAL_LINK_) return CAL_LINK_;
  var acc = {}; listUsers_().forEach(function (u) { if (u.active) acc[String(u.id)] = 1; });
  var out = { byStaff: {}, nameOf: {} };
  calStaff_().forEach(function (s) { if (s.active && s.account && acc[s.account]) { out.byStaff[s.id] = s.account; out.nameOf[s.account] = s.name; } });
  CAL_LINK_ = out; return out;
}
/** 예전 기록(직원ID로 남은 것, 계정 이름으로 남은 것)을 연결된 계정 · 직원 이름으로 맞춤 */
function calRelink_(x, link) {
  if (link.byStaff[x.userId]) x.userId = link.byStaff[x.userId];
  if (link.nameOf[x.userId]) x.name = link.nameOf[x.userId];
  return x;
}
function calUsers_() {
  var link = calLink_();
  var acc = listUsers_().filter(function (u) { return u.active; }).map(function (u) { return { id: String(u.id), name: link.nameOf[String(u.id)] || String(u.name) }; });
  var names = {}, ids = {}; acc.forEach(function (u) { names[u.name] = 1; ids[u.id] = 1; });
  return acc.concat(calStaff_().filter(function (s) { return s.active && !names[s.name] && !(s.account && ids[s.account]); }).map(function (s) { return { id: s.id, name: s.name, nameOnly: true }; }));
}
/** 이름 → { biz, dept } (메일은 빼고) */
function staffInfo_() {
  var accName = {}; listUsers_().forEach(function (u) { accName[String(u.id)] = String(u.name); });
  var out = {};
  calStaff_().forEach(function (s) { var v = { biz: s.biz, dept: s.dept, team: s.team }; out[s.name] = v; if (s.account && accName[s.account]) out[accName[s.account]] = v; });
  return out;
}
function staffSave_(session, req) {
  var old = {}; calStaff_().forEach(function (s) { old[s.id] = s; });
  var seen = {};
  var list = (req.staff || []).map(function (x) {
    var name = String(x.name || '').trim().slice(0, 30); if (!name) return null;
    if (seen[name]) throw new Error('"' + name + '" 이름이 두 번 있어요.'); seen[name] = 1;
    var email = String(x.email || '').trim().slice(0, 100);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(name + ' 메일 주소를 확인하세요.');
    var biz = BIZ_LIST.indexOf(x.biz) !== -1 ? x.biz : '';
    return { id: old[x.id] ? x.id : 'S' + Utilities.getUuid().replace(/-/g, '').slice(0, 10), name: name, biz: biz, dept: String(x.dept || '').trim().slice(0, 30), email: email,
      account: String(x.account || '').trim(), active: x.active !== false, weekly: !!x.weekly && !!email, memo: String(x.memo || '').slice(0, 200), team: String(x.team || '').trim().slice(0, 30) };
  }).filter(Boolean);
  staffWrite_(list); CAL_LINK_ = null;
  var accs = {}; listUsers_().forEach(function (u) { accs[String(u.id)] = u; });
  list.forEach(function (s) { // 계정을 연결하면 계정 이름도 직원 이름으로 (같은 사람이 두 이름으로 나뉘지 않게)
    var u = s.active && s.account && accs[s.account]; if (!u || String(u.name) === s.name) return;
    var f = findUser_(s.account); if (f) { setUserCell_(f.row, '이름', s.name); dropUserCache_(s.account); }
  });
  return { staff: calStaff_() };
}
/** 관리자: 엑셀 가져오기 (휴가·근무 / 일정 / 연차 부여). 같은 기록은 건너뜀 */
function calImport_(session, req) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var staff = calStaff_(), users = calUsers_(), byName = {};
    users.forEach(function (u) { byName[u.name] = u.id; });
    var who = function (name) {
      name = String(name || '').trim(); if (!name) throw new Error('이름이 비어 있는 줄이 있습니다.');
      if (byName[name]) return byName[name];
      var id = 'S' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
      staff.push({ id: id, name: name.slice(0, 30), active: true }); byName[name] = id; return id;
    };
    var res = { leaves: 0, events: 0, grants: 0, skipped: 0, staff: 0 }, n0 = staff.length;
    var sh = leaveSheet_(), have = {};
    rowsOf_(SHEET_LEAVES, LEAVE_HEADER).forEach(function (r) { have[String(r[2]) + '|' + String(r[3]) + '|' + td_(r[4])] = 1; });
    var add = [];
    (req.leaves || []).slice(0, 3000).forEach(function (l, i) {
      var v; try { v = cleanLeave_(l); } catch (e) { throw new Error('휴가·근무 ' + (i + 2) + '번째 줄: ' + e.message); }
      var name = String(l.name || '').trim(), key = name + '|' + v.kind + '|' + v.start;
      if (have[key]) { res.skipped++; return; }
      have[key] = 1; add.push(leaveRow_(newId_('L'), who(name), name, v, session.name + ' (가져오기)')); res.leaves++;
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, LEAVE_HEADER.length).setValues(add);
    var esh = cacheSheet_(SHEET_EVENTS, EVENT_HEADER), ehave = {}, eadd = [];
    rowsOf_(SHEET_EVENTS, EVENT_HEADER).forEach(function (r) { ehave[String(r[3]) + '|' + td_(r[1])] = 1; });
    (req.events || []).slice(0, 3000).forEach(function (e, i) {
      var title = String(e.title || '').trim().slice(0, 100); if (!title) { res.skipped++; return; }
      var start = checkDate_(e.start, '일정 ' + (i + 2) + '번째 줄 시작일'), end = e.end ? checkDate_(e.end, '종료일') : start;
      if (ehave[title + '|' + start]) { res.skipped++; return; }
      ehave[title + '|' + start] = 1; eadd.push([newId_('C'), "'" + start, "'" + (end < start ? start : end), title, String(e.memo || '').slice(0, 1000), '팀', session.id, session.name, now_()]); res.events++;
    });
    if (eadd.length) esh.getRange(esh.getLastRow() + 1, 1, eadd.length, EVENT_HEADER.length).setValues(eadd);
    var g = req.grants || [];
    if (g.length) {
      var gsh = cacheSheet_(SHEET_GRANTS, GRANT_HEADER), rows = rowsOf_(SHEET_GRANTS, GRANT_HEADER);
      g.forEach(function (x) {
        var y = String(x.year || ''), d = Number(x.days); if (!/^\d{4}$/.test(y) || !(d >= 0 && d <= 100)) { res.skipped++; return; }
        var id = who(x.name);
        rows = rows.filter(function (r) { return !(String(r[0]) === y && String(r[1]) === id); }).concat([[y, id, String(x.name).trim(), d]]); res.grants++;
      });
      if (gsh.getLastRow() > 1) gsh.getRange(2, 1, gsh.getLastRow() - 1, GRANT_HEADER.length).clearContent();
      if (rows.length) gsh.getRange(2, 1, rows.length, GRANT_HEADER.length).setValues(rows);
    }
    res.staff = staff.length - n0;
    if (res.staff) staffWrite_(staff);
    return { result: res, cal: calAll_(session) };
  } finally { lock.releaseLock(); }
}
/* ── 당직 순번 규칙 ──
 * { id, name, members:[{id,name}] (첫 사람이 시작 주 담당), start(월요일), mode:'week'|'days', hours, days:[0..6], holidays:bool, active }
 * week: 월~일 한 주를 통째로 (시간은 주당) · days: 그 주의 정해진 요일(+공휴일)마다 하루씩 (시간은 하루당) */
function dutyRules_() {
  var list = parseJson_(PropertiesService.getScriptProperties().getProperty('DUTY_RULES'), []), link = calLink_();
  list.forEach(function (r) { (r.members || []).forEach(function (m) { var x = calRelink_({ userId: m.id, name: m.name }, link); m.id = x.userId; m.name = x.name; }); });
  return list;
}
function mondayOf_(s) { var d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))), w = (d.getUTCDay() + 6) % 7; return new Date(d.getTime() - w * 86400000).toISOString().slice(0, 10); }
function dutyRuleSave_(session, req) {
  var r = req.rule || {}, list = dutyRules_();
  var name = String(r.name || '').trim().slice(0, 30); if (!name) throw new Error('규칙 이름을 넣으세요.');
  var users = calUsers_(), byName = {}; users.forEach(function (u) { byName[u.name] = u.id; });
  var members = (r.members || []).map(function (m) { var n = String((m && m.name) || m || '').trim(); if (!n) return null; if (!byName[n]) throw new Error('"' + n + '"은(는) 계정이나 직원 명단에 없습니다. 먼저 직원 명단에 추가하세요.'); return { id: byName[n], name: n }; }).filter(Boolean);
  if (members.length < 1) throw new Error('순번에 들어갈 사람을 한 명 이상 넣으세요.');
  var mode = r.mode === 'days' ? 'days' : 'week', hours = Number(r.hours);
  if (!(hours >= 0 && hours <= 100)) throw new Error('시간을 확인하세요.');
  var days = (r.days || []).map(Number).filter(function (x) { return x >= 0 && x <= 6; });
  if (mode === 'days' && !days.length && !r.holidays) throw new Error('요일이나 공휴일을 하나 이상 고르세요.');
  var o = { id: r.id || 'R' + Utilities.getUuid().replace(/-/g, '').slice(0, 8), name: name, members: members, start: mondayOf_(checkDate_(r.start, '시작 주')), mode: mode, hours: hours, days: days, holidays: !!r.holidays, active: r.active !== false };
  var i = -1; list.forEach(function (x, k) { if (x.id === o.id) i = k; });
  if (i === -1) list.push(o); else list[i] = o;
  PropertiesService.getScriptProperties().setProperty('DUTY_RULES', JSON.stringify(list));
  return calAll_(session);
}
function dutyRuleDelete_(session, id) {
  PropertiesService.getScriptProperties().setProperty('DUTY_RULES', JSON.stringify(dutyRules_().filter(function (x) { return x.id !== id; })));
  return calAll_(session);
}
/** 한 주만 바꾸기 (다른 사람·시간·취소) · 관리자나 그 규칙의 순번에 있는 사람 */
function dutyOverride_(session, req) {
  var rule = dutyRules_().filter(function (x) { return x.id === req.ruleId; })[0]; if (!rule) throw new Error('규칙을 찾을 수 없습니다.');
  var mine = rule.members.some(function (m) { return m.id === session.id || m.name === session.name; });
  if (session.role !== 'admin' && !mine) throw new Error('관리자나 이 당직 순번에 있는 사람만 바꿀 수 있습니다.');
  var week = mondayOf_(checkDate_(req.week, '주'));
  var sh = cacheSheet_(SHEET_DUTY_OVR, DUTY_OVR_HEADER), rows = rowsOf_(SHEET_DUTY_OVR, DUTY_OVR_HEADER);
  for (var i = rows.length - 1; i >= 0; i--) if (String(rows[i][0]) === rule.id && td_(rows[i][1]) === week) sh.deleteRow(i + 2);
  if (!req.clear) {
    var u = null;
    if (!req.cancel) { u = calUsers_().filter(function (x) { return x.id === req.userId || x.name === req.name; })[0]; if (!u) throw new Error('바꿀 사람을 고르세요.'); }
    var h = req.hours === '' || req.hours == null ? '' : Number(req.hours);
    if (h !== '' && !(h >= 0 && h <= 100)) throw new Error('시간을 확인하세요.');
    sh.appendRow([rule.id, "'" + week, u ? u.id : '', u ? u.name : '', h, req.cancel ? 'Y' : '', String(req.memo || '').slice(0, 200), session.name, now_()]);
  }
  return calAll_(session);
}
function leaveDelete_(session, id) {
  var f = findRow_(SHEET_LEAVES, LEAVE_HEADER, id); if (!f) throw new Error('기록을 찾을 수 없습니다.');
  if (String(f.raw[1]) !== session.id && session.role !== 'admin') throw new Error('본인이나 관리자만 지울 수 있습니다.');
  f.sh.deleteRow(f.row);
  return calAll_(session);
}
/** 관리자: 연도별 연차 부여 일수 */
function grantsSave_(session, req) {
  var year = String(req.year || ''); if (!/^\d{4}$/.test(year)) throw new Error('연도를 확인하세요.');
  var users = calUsers_(), sh = cacheSheet_(SHEET_GRANTS, GRANT_HEADER);
  var keep = rowsOf_(SHEET_GRANTS, GRANT_HEADER).filter(function (r) { return String(r[0]) !== year; });
  var add = Object.keys(req.grants || {}).map(function (uid) {
    var u = users.filter(function (x) { return String(x.id) === uid; })[0]; if (!u) return null;
    var v = Number(req.grants[uid]); if (!(v >= 0 && v <= 100)) throw new Error(u.name + ' 부여 일수를 확인하세요.');
    return [year, uid, String(u.name), v];
  }).filter(Boolean);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, GRANT_HEADER.length).clearContent();
  var all = keep.concat(add);
  if (all.length) sh.getRange(2, 1, all.length, GRANT_HEADER.length).setValues(all);
  return calAll_(session);
}

/* ───────────── 업무 매뉴얼 · 문의 기록 · 업무 담당표 ───────────── */

var SHEET_MANUAL = '매뉴얼';
var MANUAL_HEADER = ['ID', '거래처', '제목', '분류', '처리순서', '연락처', '문제와대처', '주의사항', '메모', '첨부', '작성자', '작성일시', '수정자', '수정일시', '이력'];
var MANUAL_FIELDS = ['steps', 'contacts', 'issues', 'cautions', 'memo'];
function manualRow_(r) {
  return { id: String(r[0]), cust: String(r[1] || ''), title: String(r[2]), cat: String(r[3] || ''), steps: String(r[4] || ''), contacts: String(r[5] || ''), issues: String(r[6] || ''), cautions: String(r[7] || ''), memo: String(r[8] || ''),
    files: parseJson_(r[9], []), by: String(r[10] || ''), at: fmt_(r[11]), updBy: String(r[12] || ''), updAt: fmt_(r[13]), log: parseJson_(r[14], []) };
}
function manualList_() { return { manuals: rowsOf_(SHEET_MANUAL, MANUAL_HEADER).map(manualRow_).sort(function (a, b) { return (a.cust ? 0 : 1) - (b.cust ? 0 : 1) || a.cust.localeCompare(b.cust) || a.title.localeCompare(b.title); }) }; }
function manualSave_(session, req) {
  var m = req.manual || {}, title = String(m.title || '').trim().slice(0, 100); if (!title) throw new Error('매뉴얼 제목을 넣으세요.');
  var vals = MANUAL_FIELDS.map(function (k) { var v = String(m[k] || ''); if (v.length > 40000) throw new Error('내용이 너무 길어요 (칸마다 4만 자까지).'); return v; });
  var head = [String(m.cust || '').trim().slice(0, 100), title, String(m.cat || '').trim().slice(0, 30)].concat(vals);
  var id = req.id, now = now_();
  if (id) {
    var f = findRow_(SHEET_MANUAL, MANUAL_HEADER, id); if (!f) throw new Error('매뉴얼을 찾을 수 없습니다.');
    var old = manualRow_(f.raw), changed = [];
    [['title', '제목'], ['cust', '업체'], ['cat', '분류'], ['steps', '처리 순서'], ['contacts', '연락처'], ['issues', '문제와 대처'], ['cautions', '주의사항'], ['memo', '메모']].forEach(function (x) {
      var nv = x[0] === 'title' ? title : x[0] === 'cust' ? head[0] : x[0] === 'cat' ? head[2] : vals[MANUAL_FIELDS.indexOf(x[0])];
      if (String(old[x[0]]) !== nv) changed.push(x[1]);
    });
    var log = old.log; if (changed.length) log.push({ at: now, by: session.name, what: changed.join(', ') + ' 수정' }); if (log.length > 60) log = log.slice(-60);
    f.sh.getRange(f.row, 2, 1, head.length).setValues([head]);
    f.sh.getRange(f.row, 13, 1, 3).setValues([[session.name, now, JSON.stringify(log)]]);
  } else {
    id = newId_('M');
    cacheSheet_(SHEET_MANUAL, MANUAL_HEADER).appendRow([id].concat(head).concat(['[]', session.name, now, session.name, now, JSON.stringify([{ at: now, by: session.name, what: '작성' }])]));
  }
  var out = manualList_(); out.id = id; return out;
}
function manualDelete_(session, id) {
  var f = findRow_(SHEET_MANUAL, MANUAL_HEADER, id); if (!f) throw new Error('매뉴얼을 찾을 수 없습니다.');
  parseJson_(f.raw[9], []).forEach(function (x) { try { DriveApp.getFileById(x.id).setTrashed(true); } catch (e) { /* 무시 */ } });
  f.sh.deleteRow(f.row); return manualList_();
}
function manualUpload_(session, req) {
  var f = findRow_(SHEET_MANUAL, MANUAL_HEADER, req.id); if (!f) throw new Error('매뉴얼을 찾을 수 없습니다.');
  var bytes = Utilities.base64Decode(String(req.data || '')); if (!bytes.length) throw new Error('파일이 비어 있습니다.');
  if (bytes.length > DOC_MAX_BYTES) throw new Error('파일은 20MB까지 올릴 수 있습니다.');
  var name = String(req.fileName || '파일').replace(/[\\/:*?"<>|]/g, '_').slice(0, 150), mime = String(req.mime || 'application/octet-stream');
  var file = docsFolder_().createFile(Utilities.newBlob(bytes, mime, name));
  var files = parseJson_(f.raw[9], []); files.push({ id: file.getId(), name: name, mime: mime, size: bytes.length, by: session.name, at: now_() });
  var log = parseJson_(f.raw[14], []); log.push({ at: now_(), by: session.name, what: '첨부 추가: ' + name });
  f.sh.getRange(f.row, 10).setValue(JSON.stringify(files)); f.sh.getRange(f.row, 15).setValue(JSON.stringify(log.slice(-60)));
  return manualList_();
}
function manualFileFind_(fileId) {
  var hit = null; rowsOf_(SHEET_MANUAL, MANUAL_HEADER).some(function (r) { var x = parseJson_(r[9], []).filter(function (y) { return y.id === fileId; })[0]; if (x) hit = { m: String(r[0]), f: x }; return !!x; });
  if (!hit) throw new Error('파일을 찾을 수 없습니다.'); return hit;
}
function manualFile_(fileId) { var h = manualFileFind_(fileId); return { data: Utilities.base64Encode(DriveApp.getFileById(h.f.id).getBlob().getBytes()), fileName: h.f.name, mime: h.f.mime }; }
function manualFileDelete_(session, fileId) {
  var h = manualFileFind_(fileId), f = findRow_(SHEET_MANUAL, MANUAL_HEADER, h.m);
  try { DriveApp.getFileById(fileId).setTrashed(true); } catch (e) { /* 무시 */ }
  var files = parseJson_(f.raw[9], []).filter(function (y) { return y.id !== fileId; }), log = parseJson_(f.raw[14], []); log.push({ at: now_(), by: session.name, what: '첨부 삭제: ' + h.f.name });
  f.sh.getRange(f.row, 10).setValue(JSON.stringify(files)); f.sh.getRange(f.row, 15).setValue(JSON.stringify(log.slice(-60)));
  return manualList_();
}

var SHEET_INQ = '문의기록';
var INQ_HEADER = ['ID', '일시', '거래처', '문의자', '내용', '처리', '상태', '응대자ID', '응대자', '자주묻는질문', '수정일시'];
function inqRow_(r) { return { id: String(r[0]), at: String(fmt_(r[1])).replace(/^'/, ''), cust: String(r[2] || ''), who: String(r[3] || ''), body: String(r[4] || ''), answer: String(r[5] || ''), status: String(r[6] || '처리 중'), byId: String(r[7] || ''), by: String(r[8] || ''), faq: String(r[9]) === 'Y', upd: fmt_(r[10]) }; }
function inqList_() { return { inqs: rowsOf_(SHEET_INQ, INQ_HEADER).map(inqRow_).sort(function (a, b) { return a.at < b.at ? 1 : -1; }) }; }
function inqSave_(session, req) {
  var q = req.inq || {}, body = String(q.body || '').trim(); if (!body) throw new Error('문의 내용을 넣으세요.');
  var at = String(q.at || '').trim(); if (at && !/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?/.test(at)) throw new Error('일시를 확인하세요.');
  var status = q.status === '완료' ? '완료' : '처리 중';
  var vals = [String(q.cust || '').trim().slice(0, 100), String(q.who || '').trim().slice(0, 60), body.slice(0, 5000), String(q.answer || '').slice(0, 5000), status];
  if (req.id) {
    var f = findRow_(SHEET_INQ, INQ_HEADER, req.id); if (!f) throw new Error('문의 기록을 찾을 수 없습니다.');
    if (at) f.sh.getRange(f.row, 2).setValue("'" + at);
    f.sh.getRange(f.row, 3, 1, vals.length).setValues([vals]); f.sh.getRange(f.row, 10, 1, 2).setValues([[q.faq ? 'Y' : '', now_()]]);
  } else cacheSheet_(SHEET_INQ, INQ_HEADER).appendRow([newId_('Q'), "'" + (at || now_().slice(0, 16))].concat(vals).concat([session.id, session.name, q.faq ? 'Y' : '', now_()]));
  return inqList_();
}
function inqDelete_(session, id) {
  var f = findRow_(SHEET_INQ, INQ_HEADER, id); if (!f) throw new Error('문의 기록을 찾을 수 없습니다.');
  if (String(f.raw[7]) !== session.id && session.role !== 'admin') throw new Error('응대한 사람이나 관리자만 지울 수 있습니다.');
  f.sh.deleteRow(f.row); return inqList_();
}

/* ───────────── 업무 기록 (개인용: 작성자 = 로그인 아이디, 관리자는 다른 사람 것 보기만) ───────────── */
var SHEET_WORK = '업무기록';
var WORK_HEADER = ['ID', '내용', '상태', '대기순서', '등록시간', '시작시간', '완료시간', '작성자'];
function workWho_(session, uid) {
  uid = String(uid || '');
  if (!uid || uid === session.id) return session.id;
  if (session.role !== 'admin') throw new Error('다른 사람의 업무 기록은 볼 수 없습니다.');
  return uid;
}
function workStamp_(uid) { return PropertiesService.getScriptProperties().getProperty('WK_' + uid) || ''; }
/** 이 사람의 줄만 (줄 번호 포함) */
function workRows_(uid) {
  var sh = cacheSheet_(SHEET_WORK, WORK_HEADER), n = sh.getLastRow() - 1;
  var out = [];
  if (n < 1) return { sh: sh, items: out };
  sh.getRange(2, 1, n, WORK_HEADER.length).getValues().forEach(function (r, i) {
    if (r[0] === '' || dispTxt_(r[7]) !== uid) return;
    out.push({ id: String(r[0]), text: dispTxt_(r[1]), st: String(r[2]), ord: Number(r[3]) || 0, at: dispTxt_(fmt_(r[4])), start: dispTxt_(fmt_(r[5])), done: dispTxt_(fmt_(r[6])), row: i + 2 });
  });
  return { sh: sh, items: out };
}
function workList_(session, req) {
  var uid = workWho_(session, req.uid), date = req.date ? checkDate_(req.date) : ymd_(new Date());
  var items = workRows_(uid).items.filter(function (x) { return x.st !== '완료' || x.done.slice(0, 10) === date; })
    .map(function (x) { return { id: x.id, text: x.text, st: x.st, ord: x.ord, at: x.at, start: x.start, done: x.done }; });
  var out = { items: items, date: date, uid: uid, stamp: workStamp_(uid) };
  if (session.role === 'admin') out.users = listUsers_().filter(function (u) { return u.role !== 'partner' && u.active; }).map(function (u) { return { id: String(u.id), name: String(u.name) }; });
  return out;
}
/** 추가·상태·수정·순서·삭제. 진행 중은 여러 개 가능(최근 시작이 위), 시작시간은 처음 시작한 시간 그대로 */
function workOp_(session, req) {
  var uid = session.id, op = String(req.op || ''), now = now_();
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var w = workRows_(uid), items = w.items, sh = w.sh, ch = [];
    var find = function (id) { return items.filter(function (x) { return x.id === String(id || ''); })[0]; };
    var waits = function () { return items.filter(function (x) { return x.st === '대기'; }); };
    var minOrd = function () { return waits().reduce(function (m, x) { return Math.min(m, x.ord); }, 1) - 1; };
    var mark = function (x) { if (ch.indexOf(x) === -1) ch.push(x); };
    if (op === 'add') {
      var text = String(req.text || '').trim().slice(0, 500); if (!text) throw new Error('내용을 넣으세요.');
      var id = /^K[0-9a-z]{6,24}$/.test(String(req.id || '')) && !find(req.id) ? String(req.id) : newId_('K');
      var ord = waits().reduce(function (m, x) { return Math.max(m, x.ord); }, 0) + 1;
      sh.appendRow([id, "'" + text, '대기', ord, "'" + now, '', '', "'" + uid]);
    } else if (op === 'order') {
      var ids = (req.ids || []).map(String), rest = waits().filter(function (x) { return ids.indexOf(x.id) === -1; });
      ids.map(find).filter(function (x) { return x && x.st === '대기'; }).concat(rest).forEach(function (x, i) { if (x.ord !== i + 1) { x.ord = i + 1; mark(x); } });
    } else {
      var it = find(req.id);
      if (!it) { if (op === 'delete') return workList_(session, req); throw new Error('항목을 찾을 수 없습니다. 새로고침해 보세요.'); }
      if (op === 'edit') {
        var t = String(req.text || '').trim().slice(0, 500); if (!t) throw new Error('내용을 넣으세요.');
        it.text = t; mark(it);
      } else if (op === 'status') {
        var to = String(req.st || '');
        if (to === '진행 중') {
          if (it.st !== to) { it.ord = items.filter(function (x) { return x.st === to; }).reduce(function (m, x) { return Math.min(m, x.ord); }, 1) - 1; it.st = to; it.start = it.start || now; it.done = ''; mark(it); }
        } else if (to === '대기') { if (it.st !== '대기') { it.ord = minOrd(); it.st = to; it.done = ''; mark(it); } }
        else if (to === '완료') { it.st = to; it.done = now; mark(it); }
        else throw new Error('상태를 확인하세요.');
      } else if (op === 'delete') {
        sh.deleteRow(it.row);
      } else throw new Error('알 수 없는 요청입니다: work.' + op);
    }
    ch.forEach(function (x) { sh.getRange(x.row, 2, 1, 6).setValues([["'" + x.text, x.st, x.ord, "'" + x.at, x.start ? "'" + x.start : '', x.done ? "'" + x.done : '']]); });
    PropertiesService.getScriptProperties().setProperty('WK_' + uid, String(Date.now()));
  } finally { lock.releaseLock(); }
  return workList_(session, req);
}

var SHEET_OWNERS = '업무담당';
var OWNER_HEADER = ['ID', '업무', '거래처', '주담당', '부담당', '메모', '수정자', '수정일시'];
var SHEET_OWNER_LOG = '담당변경기록';
function ownersList_() {
  var list = rowsOf_(SHEET_OWNERS, OWNER_HEADER).map(function (r) { return { id: String(r[0]), task: String(r[1]), cust: String(r[2] || ''), main: String(r[3] || ''), sub: String(r[4] || ''), memo: String(r[5] || ''), by: String(r[6] || ''), at: fmt_(r[7]) }; });
  var log = rowsOf_(SHEET_OWNER_LOG, ['일시', '업무', '내용', '수정자']).slice(-80).reverse().map(function (r) { return { at: fmt_(r[0]), task: String(r[1]), text: String(r[2]), by: String(r[3]) }; });
  return { owners: list, log: log };
}
function ownerSave_(session, req) {
  var o = req.owner || {}, task = String(o.task || '').trim().slice(0, 100); if (!task) throw new Error('업무 이름을 넣으세요.');
  var row = [task, String(o.cust || '').trim().slice(0, 100), String(o.main || '').trim().slice(0, 30), String(o.sub || '').trim().slice(0, 30), String(o.memo || '').slice(0, 500), session.name, now_()];
  var lg = cacheSheet_(SHEET_OWNER_LOG, ['일시', '업무', '내용', '수정자']);
  if (req.id) {
    var f = findRow_(SHEET_OWNERS, OWNER_HEADER, req.id); if (!f) throw new Error('업무를 찾을 수 없습니다.');
    var ch = [];
    if (String(f.raw[3]) !== row[2]) ch.push('주담당 ' + (f.raw[3] || '없음') + ' → ' + (row[2] || '없음'));
    if (String(f.raw[4]) !== row[3]) ch.push('부담당 ' + (f.raw[4] || '없음') + ' → ' + (row[3] || '없음'));
    if (ch.length) lg.appendRow([now_(), task, ch.join(' · '), session.name]);
    f.sh.getRange(f.row, 2, 1, row.length).setValues([row]);
  } else { cacheSheet_(SHEET_OWNERS, OWNER_HEADER).appendRow([newId_('W')].concat(row)); lg.appendRow([now_(), task, '추가 (주담당 ' + (row[2] || '없음') + ', 부담당 ' + (row[3] || '없음') + ')', session.name]); }
  return ownersList_();
}
function ownerDelete_(session, id) {
  var f = findRow_(SHEET_OWNERS, OWNER_HEADER, id); if (!f) throw new Error('업무를 찾을 수 없습니다.');
  cacheSheet_(SHEET_OWNER_LOG, ['일시', '업무', '내용', '수정자']).appendRow([now_(), String(f.raw[1]), '삭제', session.name]);
  f.sh.deleteRow(f.row); return ownersList_();
}
/** 기간 안에 휴가인 주담당 → 부담당이 대신 (주간 요약·홈) */
function ownerCover_(cal, from, to) {
  var off = {};
  cal.leaves.forEach(function (l) { if (/근무|당직/.test(l.kind) || l.end < from || l.start > to) return; (off[l.name] = off[l.name] || []).push(l); });
  return ownersList_().owners.filter(function (o) { return o.main && off[o.main]; }).map(function (o) {
    var l = off[o.main][0]; return { task: o.task, cust: o.cust, main: o.main, sub: o.sub, kind: l.kind, start: l.start, end: l.end };
  });
}

/* ───────────── 배차시트 (쿠팡부자재 등) ─────────────
 * 거래처가 준 오더(엑셀 붙여넣기)를 날짜별로 보관하고, 호차로 묶어 문자·회신표를 만듦. 금액 없음 · 견적 권한자
 */
var SHEET_DISP_ORD = '배차오더';
var DISP_ORD_HEADER = ['ID', '업체', '날짜', '키', '데이터', '호차', '순서', '등록자', '등록일시', '내부공지', '기사공지'];
var SHEET_DISP_TRK = '배차호차';
var DISP_TRK_HEADER = ['업체', '날짜', '호차', '차량정보', '운전원', '연락처', '입차시간', '톤수', '메모', '수정자', '수정일시', '링크코드', '상태', '회차비용', '대기료', '운송료지원', '합차', '매출', '매입', '배차업체']; // 배차업체: 차를 준 운송업체명·전화(직원만 · 차도리 '기타')
/* 합차: 같은 날짜·같은 업체의 다른 탭 호차를 같은 차로 묶어요. 연결된 호차의 '합차' 칸 = 기준 호차의 링크코드 (호차 번호는 바뀔 수 있어서) */
var DISP_STATUS = ['배차전', '배차완료', '정보넘김', '회차', '정보변경', '조일배차']; // 조일배차 = 우리가 직접 배차
/** 예전 상태 이름 맞추기: 배차중 → 배차전(빈 값), 차량변경 → 정보변경 */
function dispStatus_(v) { v = dispTxt_(v); return v === '배차중' ? '' : v === '차량변경' ? '정보변경' : v; }
var SHEET_LOADING = '상차지';
var LOADING_HEADER = ['ID', '이름', '주소', '상차가능시간', '연락처', '메모', '수정자', '수정일시', '단가표출발', '업체', '담당자'];
/* 업체(화주)별 자료: 상차지·하차지 주소록·매입 단가표는 '업체' 칸으로 나눠요 (업체 칸이 빈 예전 자료 = 쿠팡부자재) */
var DISP_CUST0 = '쿠팡부자재';
function custOfRow_(v) { return dispTxt_(v).trim() || DISP_CUST0; }
function custReq_(c) { return String(c || '').trim().slice(0, 50) || DISP_CUST0; }
var DISP_TRK_FIELDS = ['car', 'driver', 'phone', 'time', 'ton', 'memo'];
function dispCust_(c) { c = String(c || '').trim(); if (!c) throw new Error('업체를 고르세요.'); return c.slice(0, 50); }
function dispDate_(d) { d = String(d || '').trim(); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('날짜 형식은 YYYY-MM-DD 입니다: ' + d); return d; }
function dispOrdRow_(r) { return { id: String(r[0]), cust: String(r[1]), date: textDate_(r[2]), key: String(r[3]), d: parseJson_(r[4], {}), truck: r[5] === '' ? '' : Number(r[5]), seq: Number(r[6]) || 0, by: String(r[7] || ''), at: fmt_(r[8]), noteIn: dispTxt_(r[9]), noteDrv: dispTxt_(r[10]) }; }
function dispTxt_(v) { return String(v == null ? '' : v).replace(/^'/, ''); }
function dispTrkRow_(r) { return { cust: String(r[0]), date: textDate_(r[1]), no: Number(r[2]), car: dispTxt_(r[3]), driver: dispTxt_(r[4]), phone: dispTxt_(r[5]), time: dispTxt_(r[6]), ton: dispTxt_(r[7]), memo: dispTxt_(r[8]), by: String(r[9] || ''), at: fmt_(r[10]), token: String(r[11] || ''), status: dispStatus_(r[12]), retCost: Number(r[13]) || 0, wait: Number(r[14]) || 0, support: Number(r[15]) || 0, join: dispTxt_(r[16]), rev: r[17] === '' || r[17] == null ? null : Number(r[17]), cost: r[18] === '' || r[18] == null ? null : Number(r[18]), src: dispTxt_(r[19]) }; }
function dispTrkSheet_() { return headerSheet_(SHEET_DISP_TRK, DISP_TRK_HEADER); }
/* 그날(그 달) 줄만 읽기: 업체·날짜 두 칸만 먼저 훑어 맞는 줄 번호를 찾고 → 그 줄 덩어리만 꺼내 읽어요.
   시트 전체(몇 달치 오더 데이터)를 매번 읽지 않아서 데이터가 쌓여도 빨라요. 한 요청 안에서는 훑은 결과를 같이 써요(ROWS_MEMO_) */
function rowsIdx_(sheet, header, kc, dc) {
  var mk = 'IDX|' + sheet; if (ROWS_MEMO_ && ROWS_MEMO_[mk]) return ROWS_MEMO_[mk];
  var sh = cacheSheet_(sheet, header), last = sh.getLastRow(), c0 = Math.min(kc, dc), idx = [];
  if (last >= 2) idx = sh.getRange(2, c0 + 1, last - 1, Math.abs(dc - kc) + 1).getValues().map(function (r) { return [String(r[kc - c0]), textDate_(r[dc - c0])]; });
  if (ROWS_MEMO_) ROWS_MEMO_[mk] = idx; return idx;
}
function rowsWhere_(sheet, header, kc, dc, keep) { return rowsAt_(sheet, header, kc, dc, keep).map(function (x) { return x.v; }); }
/** rowsWhere_와 같은데 시트 줄 번호도 같이: [{ row, v }] (줄 번호 순) — 저장할 때 그 줄만 다시 쓰려고 */
function rowsAt_(sheet, header, kc, dc, keep) {
  var hit = []; rowsIdx_(sheet, header, kc, dc).forEach(function (r, i) { if (keep(r[0], r[1])) hit.push(i); });
  if (!hit.length) return [];
  var sh = cacheSheet_(sheet, header), w = header.length, runs = [], out = [];
  hit.forEach(function (i) { var r = runs[runs.length - 1]; if (r && i === r[1] + 1) r[1] = i; else runs.push([i, i]); });
  if (runs.length > 25) { // 줄이 여기저기 흩어져 있으면 처음~끝을 한 번에 읽고 골라요
    var a = hit[0], blk = sh.getRange(a + 2, 1, hit[hit.length - 1] - a + 1, w).getValues(); hit.forEach(function (i) { out.push({ row: i + 2, v: blk[i - a] }); });
  } else runs.forEach(function (r) { sh.getRange(r[0] + 2, 1, r[1] - r[0] + 1, w).getValues().forEach(function (x, j) { out.push({ row: r[0] + j + 2, v: x }); }); });
  return out.filter(function (x) { return x.v[0] !== ''; });
}
/** 여러 줄의 같은 칸들을 이어진 줄끼리 묶어 한 번에 쓰기: items = [{ row, v: [값…] }] (줄 번호 순) */
function writeRuns_(sh, col, items) {
  var i = 0; while (i < items.length) { var j = i; while (j + 1 < items.length && items[j + 1].row === items[j].row + 1) j++; sh.getRange(items[i].row, col, j - i + 1, items[i].v.length).setValues(items.slice(i, j + 1).map(function (x) { return x.v; })); i = j + 1; }
}
/** 이 업체·날짜의 호차 줄만 (줄 번호 같이) */
function dispTrkAt_(cust, date) { dispTrkSheet_(); return rowsAt_(SHEET_DISP_TRK, DISP_TRK_HEADER, 0, 1, function (c, d) { return c === cust && d === date; }).filter(function (x) { return String(x.v[0]) === cust && textDate_(x.v[1]) === date; }); }
function dispOrders_(cust, test) { return (headerSheet_(SHEET_DISP_ORD, DISP_ORD_HEADER), rowsWhere_(SHEET_DISP_ORD, DISP_ORD_HEADER, 1, 2, function (c, d) { return c === cust && test(d); })).map(dispOrdRow_).filter(function (o) { return o.cust === cust && test(o.date); }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq; }); }
function dispTrucks_(cust, test) { return (dispTrkSheet_(), rowsWhere_(SHEET_DISP_TRK, DISP_TRK_HEADER, 0, 1, function (c, d) { return c === cust && test(d); })).map(dispTrkRow_).filter(function (t) { return t.cust === cust && test(t.date); }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.no - b.no; }); }
function dispDay_(cust, date) {
  cust = dispCust_(cust); date = dispDate_(date);
  var eq = function (d) { return d === date; };
  // 이 업체에 오더가 있는 날짜 (날짜 이동용, 최근 120일)
  var since = ymd_(new Date(Date.now() - 120 * 86400000)), days = {};
  rowsIdx_(SHEET_DISP_ORD, DISP_ORD_HEADER, 1, 2).forEach(function (r) { if (r[0] === cust && r[1] >= since) days[r[1]] = (days[r[1]] || 0) + 1; }); // 업체·날짜 칸만
  return { orders: dispOrders_(cust, eq), trucks: dispJoinMark_(cust, dispTrucks_(cust, eq)), days: days, receipts: dispReceipts_(cust, date) };
}
function dispCo_(key) { return String(key || '').replace(/\/.*$/, ''); }
/** 합차로 묶인 호차들 (같은 날짜·같은 업체 · 기준 호차 먼저) · 기준 호차가 없어졌거나 혼자면 빈 목록 */
function dispJoinGroup_(all, t) {
  var base = t.join || t.token; if (!base) return [];
  var g = all.filter(function (x) { return x.date === t.date && dispCo_(x.cust) === dispCo_(t.cust) && x.token && (x.token === base || x.join === base); });
  if (g.length < 2 || !g.some(function (x) { return x.token === base; })) return [];
  return g.sort(function (a, b) { return (a.token === base ? 0 : 1) - (b.token === base ? 0 : 1); });
}
/** 화면 표시용: 호차마다 같이 묶인 다른 탭 호차 (탭 이름 · 호차 · 기준 여부만 — 협력사에게도 이것만 가요) */
function dispJoinMark_(cust, trucks) {
  var co = dispCo_(cust), ds = {}; trucks.forEach(function (t) { ds[t.date] = 1; }); if (!trucks.length) return trucks;
  var raw = rowsWhere_(SHEET_DISP_TRK, DISP_TRK_HEADER, 0, 1, function (c, d) { return ds[d] && dispCo_(c) === co; }); // 합차는 같은 날짜·같은 업체끼리라 그날 줄만
  if (!raw.some(function (r) { return r[16]; })) return trucks; // 합차가 하나도 없으면 그냥
  var all = raw.map(dispTrkRow_);
  var tabs = dispTabs_(co), name = function (k) { var suf = String(k).slice(co.length), t = tabs.filter(function (x) { return x.suf === suf; })[0]; return t ? t.name : k; };
  trucks.forEach(function (t) {
    var g = dispJoinGroup_(all, t), base = t.join || t.token; if (!g.length) return;
    t.jn = g.filter(function (x) { return !(x.cust === t.cust && x.no === t.no); }).map(function (x) { return { tab: name(x.cust), no: x.no, base: x.token === base }; });
  });
  return trucks;
}
/** 합차: 이 저장에서 바뀐 차량정보·상태를 같은 차로 묶인 다른 탭 호차에도 넣어요 (협력사나 다른 화면에서 고쳐도 양쪽이 같게) */
var DISP_JOIN_KEYS = ['car', 'driver', 'phone', 'time', 'ton', 'status'];
function dispJoinSync_(cust, date, chg) {
  if (!chg.length) return;
  var ts = dispTrkSheet_(), co = dispCo_(cust), touched = {}; // 합차는 같은 날짜·같은 업체끼리라 그날 줄만
  var all = rowsAt_(SHEET_DISP_TRK, DISP_TRK_HEADER, 0, 1, function (c, d) { return d === date && dispCo_(c) === co; }).map(function (x) { var t = dispTrkRow_(x.v); t.row = x.row; t.raw = x.v; return t; });
  chg.forEach(function (c) {
    var me = all.filter(function (x) { return x.cust === cust && x.date === date && x.token === c.token; })[0]; if (!me) return;
    dispJoinGroup_(all, me).forEach(function (x) {
      if (x.cust === cust) return;
      c.keys.forEach(function (k) { var col = k === 'status' ? 12 : 3 + DISP_TRK_FIELDS.indexOf(k), val = String(me.raw[col]); if (String(x.raw[col]) === val) return; x.raw[col] = val; ts.getRange(x.row, col + 1).setValue("'" + val); touched[x.cust] = 1; }); // ' = 전화번호 앞 0이 안 없어지게
    });
  });
  Object.keys(touched).forEach(function (k) { dispTouch_(k, date); });
}
/* ───────────── 협력사 계정: 배차시트만 (견적·분석·배차검색·관리자 등은 전부 막음) ───────────── */
var PARTNER_ACTIONS = ['me', 'logout', 'changePassword', 'publicSettings', 'dispatch.tabs', 'dispatch.day', 'dispatch.dayAll', 'dispatch.save', 'dispatch.stamp', 'dispatch.geo', 'dispatch.receipt', 'dispatch.rates', 'dispatch.must', 'dispatch.notes', 'loading.list', 'loading.photo', 'drivers.list', 'drivers.save']; // 월별 기록(dispatch.month·monthAll)은 협력사에게 안 열어요
function partnerHandle_(session, action, req) {
  if (PARTNER_ACTIONS.indexOf(action) === -1) throw new Error('협력사 계정은 배차시트만 쓸 수 있어요.');
  var ok = function (k) { if (session.dispTabs.indexOf(String(k)) === -1) throw new Error('볼 수 없는 탭이에요.'); return String(k); };
  switch (action) {
    case 'me': return { user: session, settings: publicSettings_() };
    case 'logout': CacheService.getScriptCache().remove('S_' + req.token); try { PropertiesService.getScriptProperties().deleteProperty(keepKey_(req.token)); } catch (e) {} return {};
    case 'changePassword': return changePassword_(session, req.current, req.next);
    case 'publicSettings': return { settings: publicSettings_() };
    case 'dispatch.tabs': return { tabs: dispTabs_(req.cust).filter(function (t) { return !t.hidden && session.dispTabs.indexOf(dispCust_(req.cust) + t.suf) !== -1; }) };
    case 'dispatch.day': return dispScrub_(dispDay_(ok(req.cust), req.date), session);
    case 'dispatch.dayAll': (req.keys || []).forEach(ok); return dispScrub_(dispMulti_(req.keys, function (k) { return dispDay_(k, req.date); }), session);
    case 'dispatch.save': ok(req.cust); return dispScrub_(dispSave_(session, req), session);
    case 'dispatch.stamp': (req.keys || []).forEach(ok); return { stamps: dispStamps_(req.keys, req.date) };
    case 'dispatch.geo': return { coords: dispGeo_(req.addrs) };
    case 'dispatch.must': if (partnerCusts_(session).indexOf(dispCust_(req.cust)) === -1) throw new Error('볼 수 없는 업체예요.'); return { list: dispMust_(req.cust) };
    case 'dispatch.notes': if (partnerCusts_(session).indexOf(dispCust_(req.cust)) === -1) throw new Error('볼 수 없는 업체예요.'); return { list: dispNotes_(req.cust).filter(function (x) { return x.ptn || x.drv; }) }; // 협력사에는 '협력사에도'로 고른 멘트와 기사에게 나가는 멘트만 (협력사도 문자를 보내요)
    case 'dispatch.rates': return partnerRates_(session); // 자기 업체 운송비를 보기만 (단가표 수정은 못 함)
    case 'dispatch.receipt': var rf = findRow_(SHEET_RECEIPTS, RECEIPT_HEADER, req.id); if (!rf) throw new Error('사진을 찾을 수 없습니다.'); ok(rf.raw[1]); return dispReceipt_(req.id);
    case 'loading.list': var pcs = partnerCusts_(session); return { places: loadingList_().filter(function (x) { return pcs.indexOf(x.cust) !== -1; }) };
    case 'loading.photo': return placePhoto_(req.id);
    case 'drivers.list': return { drivers: driverList_().map(driverScrub_) };
    case 'drivers.save': return { drivers: driverSave_(session, req).drivers.map(driverScrub_) };
  }
  throw new Error('협력사 계정은 배차시트만 쓸 수 있어요.');
}
/** 협력사가 볼 수 있는 업체: 배정된 탭 키(업체+접미사 '/평택' 등)의 업체 */
function partnerCusts_(session) { var o = []; (session.dispTabs || []).forEach(function (k) { var c = String(k).replace(/\/.*$/, ''); if (o.indexOf(c) === -1) o.push(c); }); return o; }
/** 협력사 단가: 자기 업체 것만 + 하차지 주소록의 '단가표 도착명'(하차지명 → 도착)을 연결 표에 더해요 (주소록 자체는 안 보내요) */
function partnerRates_(session) {
  var cs = partnerCusts_(session), out = dispRatesRead_(cs);
  destList_().forEach(function (d) { if (cs.indexOf(d.cust) !== -1 && d.rateTo && d.name && !(d.name in out.map)) out.map[d.name] = d.rateTo; });
  return out;
}
/** 권한에 따라 빼고 보내기: 비용(분석 권한·협력사는 보기만) · 내부 공지(협력사 제외) */
function dispScrub_(out, session) {
  var partner = session.role === 'partner', cost = canCost_(session) || partner;
  var one = function (r) {
    if (!r) return r;
    if (!cost) (r.trucks || []).forEach(function (t) { delete t.retCost; delete t.wait; delete t.support; });
    if (!canCost_(session)) (r.trucks || []).forEach(function (t) { delete t.rev; delete t.cost; }); // 매출은 분석 권한만 (협력사도 안 봐요)
    if (partner) (r.orders || []).forEach(function (o) { o.noteIn = ''; });
    if (partner) (r.trucks || []).forEach(function (t) { t.join = ''; delete t.src; }); // 배차 업체는 직원만 · 합차는 표시(jn)만 · 다른 탭 호차의 링크코드는 안 보내요
    return r;
  };
  if (out && out.byKey) Object.keys(out.byKey).forEach(function (k) { one(out.byKey[k]); }); else one(out);
  return out;
}
/** 여러 탭(업체 키)을 한 번에: 시트는 한 번만 읽어요 */
function dispMulti_(keys, fn) {
  keys = (keys || []).map(String).filter(Boolean).slice(0, 40); var out = {};
  ROWS_MEMO_ = {};
  try { keys.forEach(function (k) { out[k] = fn(k); }); } finally { ROWS_MEMO_ = null; }
  return { byKey: out };
}
/* 배차 탭 (업체마다): [{ name, suf(저장 키 꼬리), prefix(문자 머리말), hidden }] — 예전 인천·평택·부산은 키 꼬리 그대로 이름만 바꿔요 */
function dispTabsDefault_(cust) {
  if (cust === '애플') return [{ name: '애플', suf: '', prefix: '애플' }];
  if (cust === '삼다수') return [{ name: '삼다수-대우', suf: '', prefix: '삼다수' }, { name: '삼다수-경인항', suf: '/경인항', prefix: '삼다수' }, { name: '삼다수-인천항', suf: '/인천항', prefix: '삼다수' }, { name: '삼다수-진해', suf: '/진해', prefix: '삼다수' }, { name: '삼다수-삼천포', suf: '/삼천포', prefix: '삼다수' }];
  return [{ name: '부자재-인천', suf: '', prefix: '부자재' }, { name: '부자재-평택', suf: '/평택', prefix: '부자재' }, { name: '부자재-부산', suf: '/부산', prefix: '부자재' }];
}
function dispTabs_(cust) {
  cust = dispCust_(cust); var raw = PropertiesService.getScriptProperties().getProperty('DISP_TABS_' + cust);
  var list = raw ? parseJson_(raw, null) : null; return Array.isArray(list) && list.length ? list : dispTabsDefault_(cust);
}
function dispTabsSave_(req) {
  var cust = dispCust_(req.cust), old = dispTabs_(cust), names = {}, sufs = {};
  var list = (req.tabs || []).map(function (t) {
    var name = String(t.name || '').trim().slice(0, 30); if (!name) throw new Error('탭 이름을 넣으세요.');
    if (names[name]) throw new Error('"' + name + '" 탭이 두 개예요.'); names[name] = 1;
    var suf = t.suf != null && old.some(function (o) { return o.suf === t.suf; }) ? String(t.suf) : '/' + name.replace(/[|]/g, '');
    if (sufs[suf]) suf = suf + '_' + Object.keys(sufs).length; sufs[suf] = 1;
    return { name: name, suf: suf, prefix: String(t.prefix || '').trim().slice(0, 20), hidden: !!t.hidden };
  });
  if (!list.some(function (t) { return !t.hidden; })) throw new Error('보이는 탭이 하나는 있어야 해요.');
  // 지운 탭도 기록이 남도록 숨김으로 보관
  old.forEach(function (o) { if (!list.some(function (t) { return t.suf === o.suf; })) list.push(Object.assign({}, o, { hidden: true })); });
  PropertiesService.getScriptProperties().setProperty('DISP_TABS_' + cust, JSON.stringify(list));
  return { tabs: list };
}
/* 월별 번들 단가(매출 단가 · 분석 권한): 업체마다 { 'YYYY-MM': 단가 } · 빈 달은 화면이 직전 달 단가를 이어 써요 */
function dispPrices_(cust) { return parseJson_(PropertiesService.getScriptProperties().getProperty('DISP_PRICE_' + dispCust_(cust)), {}) || {}; }
function dispPriceSave_(req) {
  var cust = dispCust_(req.cust), ym = String(req.ym || ''); if (!/^\d{4}-\d{2}$/.test(ym)) throw new Error('월을 확인하세요.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var p = dispPrices_(cust), v = Math.round(Number(String(req.price == null ? '' : req.price).replace(/[^0-9.]/g, ''))) || 0;
    if (v > 0) p[ym] = Math.min(v, 10000000); else delete p[ym];
    PropertiesService.getScriptProperties().setProperty('DISP_PRICE_' + cust, JSON.stringify(p)); return p;
  } finally { lock.releaseLock(); }
}
/* 차도리(회계 프로그램) 등록 엑셀용 거래처 코드: 업체마다 { sale: 매출코드, buy: { 탭 접미사: 매입코드 }, jo: 조일배차 매입코드 } · 분석 권한 */
/** 시간 조정·날짜 변경이 안 되는 센터 (오늘 꼭 가야 함): 업체별 이름 목록 · 금액이 없어서 협력사도 읽어요 */
/* ── 도착지 특이사항: 센터마다 멘트 (예: 14시부터 하차가능 · 카고차량 배차가능) — 시트 '도착지특이사항', 업체별 ──
   ptn = 협력사에도 보이기 · drv = 기사에게도(문자·기사 링크 공지) · lock = 시간·날짜 변경 불가(붙여넣은 시간 안내를 기사 공지로 안 옮김) */
var SHEET_DISP_CN = '도착지특이사항';
var DISP_CN_HEADER = ['업체', '센터', '멘트', '협력사', '기사', '시간고정', '수정자', '수정일시'];
/** 센터 이름 비교: 띄어쓰기·FC·층·괄호·'-' 뒤는 빼요 (고양1 = 고양 1 FC - 2층 · 고양10과는 다름) — 화면 dispMustKey와 같은 규칙 */
function dispCnKey_(v) {
  var s = String(v || '').replace(/\([^)]*\)/g, ' ').split(/\s*[-–—~]\s*/)[0];
  return s.replace(/(^|\s)(지하\s*)?B?\d+\s*(층|F)(?=\s|$)/gi, ' ').replace(/\s+/g, '').replace(/(FC|센터)/gi, '').toUpperCase();
}
function dispNotes_(cust) {
  cust = dispCust_(cust);
  var yn = function (v) { return v === true || String(v) === 'Y'; };
  var list = rowsOf_(SHEET_DISP_CN, DISP_CN_HEADER).filter(function (r) { return String(r[0]) === cust; }).map(function (r) { return { fc: dispTxt_(r[1]), note: dispTxt_(r[2]), ptn: yn(r[3]), drv: yn(r[4]), lock: yn(r[5]) }; });
  if (!list.length) { // 예전 '오늘 꼭 가야 하는 센터' 목록은 한 번 옮겨요 (협력사에도 · 시간 고정)
    var pr = PropertiesService.getScriptProperties(), old = parseJson_(pr.getProperty('DISP_MUST_' + cust), null);
    if (old && old.length) { list = old.map(function (fc) { return { fc: String(fc), note: '오늘 꼭 가야함', ptn: true, drv: false, lock: true }; }); dispNotesWrite_(cust, list, '옮김'); pr.deleteProperty('DISP_MUST_' + cust); }
  }
  return list;
}
function dispNotesWrite_(cust, list, by) {
  var sh = cacheSheet_(SHEET_DISP_CN, DISP_CN_HEADER), w = DISP_CN_HEADER.length, last = sh.getLastRow(), q = function (v) { return "'" + v; }, yn = function (v) { return v ? 'Y' : 'N'; };
  var keep = last >= 2 ? sh.getRange(2, 1, last - 1, w).getValues().filter(function (r) { return r[0] !== '' && String(r[0]) !== cust; }).map(function (r) { return r.map(function (v, i) { return i === 1 || i === 2 ? q(dispTxt_(v)) : v; }); }) : [];
  var rows = keep.concat(list.map(function (x) { return [cust, q(x.fc), q(x.note), yn(x.ptn), yn(x.drv), yn(x.lock), by, now_()]; }));
  if (last >= 2) sh.getRange(2, 1, last - 1, w).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, w).setValues(rows);
  if (ROWS_MEMO_) delete ROWS_MEMO_[SHEET_DISP_CN];
}
function dispNotesSave_(session, req) {
  var cust = dispCust_(req.cust), t = function (v, n) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n); }, seen = {};
  var list = (req.list || []).slice(0, 300).map(function (x) { return { fc: t(x.fc, 40), note: t(x.note, 100), ptn: !!x.ptn, drv: !!x.drv, lock: !!x.lock }; })
    .filter(function (x) { var k = dispCnKey_(x.fc) + '|' + x.note; if (!x.fc || !x.note || seen[k]) return false; seen[k] = 1; return true; });
  var lock = dispLock_();
  try { dispNotesWrite_(cust, list, session.name); SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  return dispNotes_(cust);
}
/** 예전 화면용: 시간 고정 센터 이름만 */
function dispMust_(cust) { return dispNotes_(cust).filter(function (x) { return x.lock; }).map(function (x) { return x.fc; }); }
function dispCodes_(cust) { return parseJson_(PropertiesService.getScriptProperties().getProperty('DISP_CODES_' + dispCust_(cust)), {}) || {}; }
function dispCodesSave_(req) {
  var c = req.codes || {}, t = function (v) { return String(v == null ? '' : v).trim().slice(0, 30); }, buy = {};
  Object.keys(c.buy || {}).slice(0, 40).forEach(function (k) { buy[String(k).slice(0, 60)] = t(c.buy[k]); });
  var o = { sale: t(c.sale), buy: buy, jo: t(c.jo) };
  PropertiesService.getScriptProperties().setProperty('DISP_CODES_' + dispCust_(req.cust), JSON.stringify(o)); return o;
}
function dispMonth_(cust, ym) {
  cust = dispCust_(cust); ym = String(ym || ''); if (!/^\d{4}-\d{2}$/.test(ym)) throw new Error('월을 확인하세요.');
  var inM = function (d) { return d.slice(0, 7) === ym; };
  return { orders: dispOrders_(cust, inM), trucks: dispJoinMark_(cust, dispTrucks_(cust, inM)) };
}
/** rows: [{ date, key, d }] · 같은 업체·키는 건너뜀 */
/** 예전 키는 순번이 두 번째 칸에 있었어요(8칸) → 빼고 비교 */
function dispKeyNorm_(k) { var p = String(k || '').split('|'); if (p.length === 8) p.splice(1, 1); return p.join('|'); }
function dispImport_(session, req) {
  var cust = dispCust_(req.cust), rows = (req.rows || []).slice(0, 2000), lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = headerSheet_(SHEET_DISP_ORD, DISP_ORD_HEADER), have = {}, maxSeq = {}, now = now_(), out = [], dates = {}, skipped = 0;
    var last = sh.getLastRow(); // 겹침 확인에 필요한 칸만 (ID·업체·날짜·키 + 순서) — 오더 내용(JSON) 칸은 크고 필요 없어서 안 읽어요
    if (last >= 2) { var kv = sh.getRange(2, 1, last - 1, 4).getValues(), sv = sh.getRange(2, 7, last - 1, 1).getValues(); kv.forEach(function (r, i) { if (r[0] === '' || String(r[1]) !== cust) return; have[dispKeyNorm_(r[3])] = 1; var d = textDate_(r[2]); maxSeq[d] = Math.max(maxSeq[d] || 0, Number(sv[i][0]) || 0); }); }
    rows.forEach(function (x, i) {
      var date = dispDate_(x.date), key = String(x.key || '').slice(0, 300), nk = dispKeyNorm_(key);
      if (!key) throw new Error((i + 1) + '번째 줄: 구분할 키가 없습니다.');
      if (have[nk]) { skipped++; return; }
      have[nk] = 1; maxSeq[date] = (maxSeq[date] || 0) + 1; dates[date] = (dates[date] || 0) + 1;
      var data = JSON.stringify(x.d || {}); if (data.length > 20000) throw new Error((i + 1) + '번째 줄이 너무 깁니다.');
      out.push([newId_('D') + i, cust, "'" + date, key, data, '', maxSeq[date], session.name, now, '', '']); // 내부공지·기사공지 칸까지 (시트 칸 수와 맞춰야 해요)
    });
    if (out.length) sh.getRange(sh.getLastRow() + 1, 1, out.length, DISP_ORD_HEADER.length).setValues(out);
    return { added: out.length, skipped: skipped, dates: dates };
  } finally { lock.releaseLock(); }
}
/** 하루치 호차 배정·순서·차량정보 저장 */
/* 여러 사람이 같이 볼 때: 바뀐 시각(업체·날짜별)을 남겨 두고, 화면은 15초마다 이것만 물어봐요 */
function dispStampKey_(cust, date) { return 'DST|' + cust + '|' + date; }
function dispTouch_(cust, date) { try { var n = String(Date.now()); PropertiesService.getScriptProperties().setProperty(dispStampKey_(String(cust || ''), String(date || '')), n); dispStampGc_(); return Number(n); } catch (e) { return 0; } }
/** 60일 넘게 안 바뀐 '바뀐 시각' 기록은 지워요 (스크립트 속성은 용량 한도가 있어요 · 6시간에 한 번만) — 지워져도 화면은 0으로 읽어서 문제없어요 */
function dispStampGc_() {
  var sc = CacheService.getScriptCache(); if (sc.get('DST_GC')) return; sc.put('DST_GC', '1', 21600);
  try { var pr = PropertiesService.getScriptProperties(), all = pr.getProperties(), old = Date.now() - 60 * 86400000; Object.keys(all).forEach(function (k) { if (k.indexOf('DST|') === 0 && Number(all[k]) < old) pr.deleteProperty(k); }); } catch (e) { /* 다음에 다시 */ }
}
function dispTouched_(req, out) { dispTouch_(req.cust, req.date); return out; }
function dispStamps_(keys, date) { date = dispDate_(date); var pr = PropertiesService.getScriptProperties(), o = {}; (keys || []).slice(0, 20).forEach(function (k) { o[k] = Number(pr.getProperty(dispStampKey_(String(k), date))) || 0; }); return o; }
/** 바뀐 칸만 보낸 저장(patch)을 지금 서버에 있는 호차들과 합쳐서 전체 목록으로 만들어요 (다른 사람이 바꾼 칸은 그대로 둠) */
var DISP_PATCH_KEYS = DISP_TRK_FIELDS.concat(['status', 'retCost', 'wait', 'support', 'join', 'rev', 'cost', 'src']);
function dispMerge_(cust, date, req) {
  var list = dispTrkAt_(cust, date).map(function (x) { return dispTrkRow_(x.v); }), used = []; // 그 날짜 호차 줄만 읽어요
  var byTok = function (tok) { return tok ? list.filter(function (t) { return t.token === tok; })[0] : null; };
  var byNo = function (no) { return list.filter(function (t) { return t.no === no && used.indexOf(t) === -1; })[0]; };
  (req.drop || []).forEach(function (d) { var x = byTok(d.token) || (d.token ? null : byNo(Number(d.no))); if (x) list.splice(list.indexOf(x), 1); });
  var pt = (req.trucks || []).slice().sort(function (a, b) { return (a.token ? 0 : 1) - (b.token ? 0 : 1); }); // 링크 코드 있는 호차부터 (번호가 밀린 경우)
  pt.forEach(function (p) {
    var x = byTok(p.token) || byNo(Number(p.from != null ? p.from : p.no));
    if (!x) { x = { no: Number(p.no), token: '', car: '', driver: '', phone: '', time: '', ton: '', memo: '', status: '', retCost: 0, wait: 0, support: 0, join: '', rev: null, cost: null, src: '' }; list.push(x); }
    used.push(x); x.no = Math.max(1, Math.round(Number(p.no)) || 1);
    var set = p.set || {}; DISP_PATCH_KEYS.forEach(function (k) { if (set[k] !== undefined) x[k] = set[k]; });
  });
  return list;
}
function dispSave_(session, req) {
  var cust = dispCust_(req.cust), date = dispDate_(req.date), lock = dispLock_(), drvCh = false;
  var memo0 = ROWS_MEMO_; ROWS_MEMO_ = {}; // 이 저장 안에서는 업체·날짜 칸 훑은 결과를 같이 써요 (호차 줄을 지우거나 더하면 그 시트 것은 버려요)
  try {
    var isPatch = !!req.patch, pset = isPatch ? req.trucks || [] : []; // 합차 전파용: 이번에 바뀐 칸
    if (req.patch) req = { orders: req.orders, trucks: dispMerge_(cust, date, req) };
    var sh = cacheSheet_(SHEET_DISP_ORD, DISP_ORD_HEADER), want = {};
    if (session.role !== 'partner') (req.orders || []).forEach(function (o) { want[String(o.id)] = o; });
    if (Object.keys(want).length) { // 그 날짜 오더 줄만 읽고, 호차·순서가 바뀐 줄만 써요 (예전엔 시트 전체를 읽고 다시 썼어요)
      var och = [];
      rowsAt_(SHEET_DISP_ORD, DISP_ORD_HEADER, 1, 2, function (c, d) { return c === cust && d === date; }).forEach(function (x) {
        var r = x.v, o = want[String(r[0])]; if (!o || String(r[1]) !== cust || textDate_(r[2]) !== date) return;
        var t = o.truck === '' || o.truck == null ? '' : Math.max(1, Math.min(999, Math.round(Number(o.truck)) || 1)), sq = Number(o.seq) || 0;
        if (r[5] !== t || r[6] !== sq) och.push({ row: x.row, v: [t, sq] });
      });
      writeRuns_(sh, 6, och);
    }
    var ts = dispTrkSheet_(), tokens = {}, olds = {}, cost = canCost_(session), partner = session.role === 'partner';
    var hit = []; // 이 업체·날짜의 기존 호차 줄 (지우지 않고 그 자리에 덮어써서 빠르게)
    dispTrkAt_(cust, date).forEach(function (x) { var r = x.v, on = Number(r[2]); if (r[11]) tokens[on] = String(r[11]); olds[on] = dispTrkRow_(r); hit.push(x.row - 2); }); // 그 날짜 호차 줄만
    var trucks = req.trucks || [];
    // 협력사: 이미 있는 호차의 차량정보 5칸·상태만 (호차 추가·메모·비용은 그대로)
    if (partner) { var given = {}; trucks.forEach(function (t) { given[Number(t.no)] = t; }); trucks = Object.keys(olds).map(function (n) { var o = olds[n], g = given[n] || {}; return { no: o.no, car: g.car != null ? g.car : o.car, driver: g.driver != null ? g.driver : o.driver, phone: g.phone != null ? g.phone : o.phone, time: g.time != null ? g.time : o.time, ton: g.ton != null ? g.ton : o.ton, memo: o.memo, join: o.join, status: g.status != null && ((g.status !== '정보넘김' && g.status !== '조일배차') || o.status === g.status) ? g.status : o.status }; }); }
    // 호차 번호가 바뀌어도(끼워넣기로 밀림) 기사링크·비용·인수증은 그 호차를 따라가게: 화면이 보낸 링크 코드로 예전 호차를 찾아요
    var byTok = {}; Object.keys(olds).forEach(function (n) { if (olds[n].token) byTok[olds[n].token] = olds[n]; });
    var claimed = {}; trucks.forEach(function (t) { if (t.token && byTok[t.token]) claimed[t.token] = 1; });
    var moved = {};
    var money = function (v) { var n = Math.round(Number(String(v == null ? '' : v).replace(/[^0-9.-]/g, ''))); return isFinite(n) && n > 0 ? Math.min(n, 100000000) : 0; };
    var add = trucks.map(function (t) {
      var no = Math.max(1, Math.round(Number(t.no)) || 1), mine = t.token && byTok[t.token] ? byTok[t.token] : null;
      var tok = mine ? t.token : tokens[no] && !claimed[tokens[no]] ? tokens[no] : Utilities.getUuid().replace(/-/g, '').slice(0, 20), o = mine || (byTok[tok] || {});
      claimed[tok] = 1; if (mine && mine.no !== no) moved[mine.no] = no;
      var stt = DISP_STATUS.indexOf(dispStatus_(t.status)) !== -1 ? dispStatus_(t.status) : ''; if (stt === '배차전') stt = '';
      var c3 = cost ? [money(t.retCost), money(t.wait), money(t.support)] : [o.retCost || 0, o.wait || 0, o.support || 0];
      var jn = String(t.join !== undefined ? t.join || '' : o.join || ''); if (!/^[0-9a-f]{20}$/.test(jn) || jn === tok) jn = ''; // 예전 화면은 합차 칸을 안 보내요 → 그대로 둠
      var fix = function (k) { return cost && t[k] !== undefined ? (t[k] === '' || t[k] == null ? '' : Math.max(0, Math.min(Math.round(Number(String(t[k]).replace(/[^0-9.]/g, ''))) || 0, 100000000))) : (o[k] == null ? '' : o[k]); };
      var rv = fix('rev'), cv = fix('cost'); // 매출·매입 직접 입력(실제 마감 금액): 분석 권한만 · 빈 값 = 단가로 계산
      return [cust, "'" + date, no].concat(DISP_TRK_FIELDS.map(function (k) { return "'" + String(t[k] || '').slice(0, 300); })).concat([session.name, now_(), tok, stt]).concat(c3).concat([jn ? "'" + jn : '', rv, cv, "'" + String(!partner && t.src !== undefined ? t.src == null ? '' : t.src : o.src || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 100)]);
    });
    if (hit.length && hit[hit.length - 1] - hit[0] === hit.length - 1) {
      var top = hit[0] + 2, k = Math.min(hit.length, add.length);
      if (k) ts.getRange(top, 1, k, DISP_TRK_HEADER.length).setValues(add.slice(0, k));
      if (hit.length > k) ts.deleteRows(top + k, hit.length - k);
      add = add.slice(k);
    } else for (var h = hit.length - 1; h >= 0; h--) ts.deleteRow(hit[h] + 2);
    if (add.length) ts.getRange(ts.getLastRow() + 1, 1, add.length, DISP_TRK_HEADER.length).setValues(add);
    delete ROWS_MEMO_['IDX|' + SHEET_DISP_TRK]; // 호차 줄이 지워지거나 늘어서 다시 훑어요 (오더 줄은 자리가 그대로)
    if (Object.keys(moved).length) dispReceiptsMove_(cust, date, moved);
    dispJoinSync_(cust, date, pset.map(function (p) { return { token: p.token, keys: DISP_JOIN_KEYS.filter(function (k) { return p.set && p.set[k] !== undefined; }) }; }).filter(function (c) { return c.token && c.keys.length; }));
    drvCh = !isPatch || pset.some(function (p) { return p.set && ['car', 'driver', 'phone', 'ton'].some(function (k) { return p.set[k] !== undefined; }); }); // 차량정보를 안 바꾼 저장(호차 배정·상태 등)은 기사 풀을 건드리지 않아요
    if (drvCh) { try { driverCollect_(session, date, trucks); } catch (e) { /* 기사 풀 실패는 배차 저장에 영향 없음 */ } }
    SpreadsheetApp.flush();
  } finally { ROWS_MEMO_ = memo0; lock.releaseLock(); }
  // 돌려줄 화면 데이터는 잠금을 푼 뒤에 읽어요 (다음 사람 저장이 그만큼 덜 기다려요)
  var stamp = dispTouch_(cust, date), out = dispDay_(cust, date); if (drvCh) out.drivers = driverList_(); out.stamp = stamp; return out;
}
/** 배차 저장 잠금: 다른 저장이 끝나길 30초까지 기다려요 · 그래도 차례가 안 오면 BUSY (아무것도 안 썼으니 화면이 알아서 다시 보내요) */
function dispLock_() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('BUSY|다른 저장이 몰려 차례를 기다리다 시간이 지났어요. 잠시 후 다시 저장해 주세요.');
  return lock;
}
/** 회차 오더 다시 배차: 고른 오더를 다른(또는 같은) 날짜에 호차 미배정으로 복사 (공지는 빼고, 어디서 왔는지 표시) */
function dispCopyOrders_(session, req) {
  var cust = dispCust_(req.cust), date = dispDate_(req.date), to = dispDate_(req.toDate), ids = {}; (req.ids || []).forEach(function (x) { ids[String(x)] = 1; });
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = headerSheet_(SHEET_DISP_ORD, DISP_ORD_HEADER), src = dispOrders_(cust, function (d) { return d === date; }).filter(function (o) { return ids[o.id]; });
    if (!src.length) throw new Error('복사할 오더를 찾을 수 없어요.');
    var maxSeq = 0; dispOrders_(cust, function (d) { return d === to; }).forEach(function (o) { maxSeq = Math.max(maxSeq, o.seq); });
    var now = now_(), stamp = Utilities.formatDate(new Date(), TZ, 'MMddHHmmss');
    var out = src.map(function (o, i) {
      var d = JSON.parse(JSON.stringify(o.d || {})); d.date = to; d.reFrom = date + ' ' + (o.truck === '' ? '' : o.truck + '호차');
      return [newId_('D') + i, cust, "'" + to, String(o.key).slice(0, 260) + '#재' + stamp + i, JSON.stringify(d), '', maxSeq + i + 1, session.name, now, '', ''];
    });
    sh.getRange(sh.getLastRow() + 1, 1, out.length, DISP_ORD_HEADER.length).setValues(out);
    return { copied: out.length, toDate: to };
  } finally { lock.releaseLock(); }
}
/** 오더 날짜 옮기기: 같은 업체(탭)의 다른 날짜로 · 호차는 풀고 그 날 맨 뒤 순서 · 가져오기 키의 날짜도 바꿔서 다시 붙여넣어도 겹치지 않게 */
function dispMoveOrders_(session, req) {
  var cust = dispCust_(req.cust), date = dispDate_(req.date), to = dispDate_(req.toDate), ids = {}; (req.ids || []).forEach(function (x) { ids[String(x)] = 1; });
  if (to === date) throw new Error('지금과 같은 날짜예요.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = headerSheet_(SHEET_DISP_ORD, DISP_ORD_HEADER), at = rowsAt_(SHEET_DISP_ORD, DISP_ORD_HEADER, 1, 2, function (c, d) { return c === cust && (d === date || d === to); }); // 두 날짜 줄만
    var v = at.map(function (x) { return x.v; }), maxSeq = 0, hit = [], total = {}, picked = {}, maxNo = 0;
    v.forEach(function (r, i) {
      if (String(r[1]) !== cust) return; var d0 = textDate_(r[2]), sq = Number(r[6]) || 0;
      if (d0 === to) { if (sq < 100000) maxSeq = Math.max(maxSeq, sq); if (r[5] !== '') maxNo = Math.max(maxNo, Number(r[5]) || 0); }
      if (d0 === date && r[5] !== '') total[r[5]] = (total[r[5]] || 0) + 1;
      if (d0 === date && ids[String(r[0])]) { hit.push(i); if (r[5] !== '') picked[r[5]] = (picked[r[5]] || 0) + 1; }
    });
    if (!hit.length) throw new Error('옮길 오더를 찾을 수 없어요.');
    hit.sort(function (a, b) { return (Number(v[a][6]) || 0) - (Number(v[b][6]) || 0); });
    // 호차의 오더를 모두 옮기면(keepTruck) 호차째로: 옮긴 날짜의 새 번호 · 호차 줄(차량정보·링크·합차)도 같이
    var ts = dispTrkSheet_(), tv = ts.getLastRow() >= 2 ? ts.getRange(2, 1, ts.getLastRow() - 1, 3).getValues() : [], map = {};
    tv.forEach(function (r) { if (String(r[0]) === cust && textDate_(r[1]) === to) maxNo = Math.max(maxNo, Number(r[2]) || 0); });
    if (req.keepTruck) Object.keys(picked).sort(function (a, b) { return a - b; }).forEach(function (no) { if (picked[no] === total[no]) map[no] = ++maxNo; });
    hit.forEach(function (i, k) {
      var r = v[i], d = parseJson_(r[4], {}), key = String(r[3]), sq = Number(r[6]) || 0; d.date = to; d.movedFrom = date; d.movedBy = session.name;
      if (key.indexOf(date + '|') === 0) key = to + key.slice(date.length);
      sh.getRange(at[i].row, 3, 1, 5).setValues([["'" + to, key, JSON.stringify(d), map[r[5]] || '', map[r[5]] && sq > 100000 ? sq : maxSeq + k + 1]]); // 합차 하차 순서(100000~)는 그대로
    });
    tv.forEach(function (r, i) { if (String(r[0]) === cust && textDate_(r[1]) === date && map[r[2]]) ts.getRange(i + 2, 2, 1, 2).setValues([["'" + to, map[r[2]]]]); });
    return { moved: hit.length, toDate: to, kept: Object.keys(map).length, trucks: map };
  } finally { lock.releaseLock(); }
}
/** 오더 고치기: 정해진 칸만 (호차·순서·가져오기 키는 그대로) */
var DISP_EDIT_KEYS = ['bundle', 'kg', 'item', 'fc', 'addr', 'hours', 'dock', 'm1', 'm2', 'm3', 'rsv', 'rsvCode', 'drop']; // rsv·rsvCode: 삼다수 쿠팡 예약시간·코드 · drop: 컬리 하차 상세(여러 줄)
function dispEditOrder_(session, req) {
  var cust = dispCust_(req.cust), date = dispDate_(req.date), patch = req.patch || {}, sh = headerSheet_(SHEET_DISP_ORD, DISP_ORD_HEADER);
  var f = findRow_(SHEET_DISP_ORD, DISP_ORD_HEADER, req.id); if (!f || String(f.raw[1]) !== cust || textDate_(f.raw[2]) !== date) throw new Error('오더를 찾을 수 없어요.');
  var d = parseJson_(f.raw[4], {});
  DISP_EDIT_KEYS.forEach(function (k) { if (patch.hasOwnProperty(k)) d[k] = String(patch[k] == null ? '' : patch[k]).trim().slice(0, k === 'drop' ? 2000 : 300); });
  if (d.drop === '') delete d.drop;
  if (!d.fc) throw new Error('센터명은 비울 수 없어요.');
  d.editedBy = session.name; d.editedAt = now_();
  sh.getRange(f.row, 5).setValue(JSON.stringify(d));
  dispTouch_(cust, date); // 다른 화면도 15초 안에 반영
  return { ok: true };
}
/** 오더 공지: 내부용(배차 담당만) · 기사용(문자·기사 링크에 표시) */
function dispNote_(req) {
  var cust = dispCust_(req.cust), date = dispDate_(req.date), sh = headerSheet_(SHEET_DISP_ORD, DISP_ORD_HEADER);
  var f = findRow_(SHEET_DISP_ORD, DISP_ORD_HEADER, req.id); if (!f || String(f.raw[1]) !== cust || textDate_(f.raw[2]) !== date) throw new Error('오더를 찾을 수 없어요.');
  sh.getRange(f.row, 10, 1, 2).setValues([["'" + String(req.noteIn || '').trim().slice(0, 300), "'" + String(req.noteDrv || '').trim().slice(0, 300)]]);
  return dispDay_(cust, date);
}
function dispDeleteOrders_(session, req) {
  var cust = dispCust_(req.cust), date = dispDate_(req.date), ids = {}; (req.ids || []).forEach(function (x) { ids[String(x)] = 1; });
  var sh = cacheSheet_(SHEET_DISP_ORD, DISP_ORD_HEADER);
  var del = rowsAt_(SHEET_DISP_ORD, DISP_ORD_HEADER, 1, 2, function (c, d) { return c === cust && d === date; }).filter(function (x) { return ids[String(x.v[0])] && String(x.v[1]) === cust && textDate_(x.v[2]) === date; }).map(function (x) { return x.row; }); // 그 날짜 줄만
  for (var i = del.length - 1; i >= 0;) { var j = i; while (j > 0 && del[j - 1] === del[j] - 1) j--; sh.deleteRows(del[j], i - j + 1); i = j - 1; }
  return dispDay_(cust, date);
}
/* 매입 단가표 (분석 권한) · 센터 → 단가표 도착명 */
var SHEET_DISP_RATES = '배차단가'; // 예전 가로형 (한 번 옮긴 뒤엔 백업으로만 남아요)
var DISP_RATE_TONS0 = ['1톤', '2.5톤', '3.5톤', '5톤', '8톤', '11톤', '14톤'];
// 18톤(삼다수)은 예전 시트 칸이 밀리지 않게 맨 뒤에 붙여요
var DISP_RATE_TONS = DISP_RATE_TONS0.concat(['18톤']);
var DISP_RATE_HEADER = ['출발', '도착', '거리'].concat(DISP_RATE_TONS0).concat(['수정자', '수정일시', '18톤']);
function dispRateCol_(t) { return DISP_RATE_HEADER.indexOf(t); }
/* 매입 단가표 (세로형): 한 줄 = 업체 · 출발 · 도착 · 톤수 하나 · 단가 · 적용시작일(비우면 처음부터) */
var SHEET_DISP_RATES2 = '배차단가표';
var DISP_RATE2_HEADER = ['업체', '출발', '도착', '톤수', '단가', '적용시작일', '비고', '거리', '수정자', '수정일시'];
var SHEET_DISP_MAP = '센터도착';
var DISP_MAP_HEADER = ['센터명', '도착', '수정자', '수정일시'];
function dispNeedCost_(session) { if (!canCost_(session)) throw new Error('매입 단가는 분석 권한자만 볼 수 있습니다.'); }
function dispMap_() { var o = {}; rowsOf_(SHEET_DISP_MAP, DISP_MAP_HEADER).forEach(function (r) { o[String(r[0])] = String(r[1] || ''); }); return o; }
function dispRates_(session) { dispNeedCost_(session); return dispRatesRead_(); }
/** 톤수 글자 맞추기: '5' · '5t' · '5 톤' → '5톤' */
function rateTon_(v) { var t = String(v == null ? '' : v).replace(/\s/g, '').replace(/^'/, '').replace(/(t|T|ton|TON|Ton)$/, '톤'); return /^\d+(\.\d+)?$/.test(t) ? t + '톤' : t; }
function rateStart_(v) { var t = textDate_(v).trim(); if (!t) return ''; var m = t.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})/); if (!m) throw new Error('적용시작일은 2026-11-01처럼 넣어 주세요: ' + t); return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2); }
/** 한 번만: 예전 가로형 '배차단가' → 세로형 '배차단가표' (18톤 칸 = 삼다수, 나머지 = 쿠팡부자재) */
function dispRatesMigrate_() {
  var props = PropertiesService.getScriptProperties(); if (props.getProperty('DISP_RATES_V2')) return;
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (props.getProperty('DISP_RATES_V2')) return;
    var sh2 = headerSheet_(SHEET_DISP_RATES2, DISP_RATE2_HEADER), old = SpreadsheetApp.getActive().getSheetByName(SHEET_DISP_RATES), out = [];
    if (sh2.getLastRow() < 2 && old && old.getLastRow() >= 2) {
      old.getRange(2, 1, old.getLastRow() - 1, DISP_RATE_HEADER.length).getValues().forEach(function (r) {
        var f = dispTxt_(r[0]).trim(), t = dispTxt_(r[1]).trim(); if (!f || !t) return;
        DISP_RATE_TONS.forEach(function (ton) { var v = Number(r[dispRateCol_(ton)]); if (v > 0) out.push(["'" + (ton === '18톤' ? '삼다수' : DISP_CUST0), "'" + f, "'" + t, "'" + ton, v, '', '', Number(r[2]) || '', '예전 단가표', now_()]); });
      });
      if (out.length) sh2.getRange(2, 1, out.length, DISP_RATE2_HEADER.length).setValues(out);
    }
    props.setProperty('DISP_RATES_V2', String(out.length));
    if (ROWS_MEMO_) delete ROWS_MEMO_[SHEET_DISP_RATES2];
  } finally { lock.releaseLock(); }
}
function dispRateRows_() {
  dispRatesMigrate_(); headerSheet_(SHEET_DISP_RATES2, DISP_RATE2_HEADER);
  return rowsOf_(SHEET_DISP_RATES2, DISP_RATE2_HEADER).map(function (r) { return { cust: custOfRow_(r[0]), from: dispTxt_(r[1]).trim(), to: dispTxt_(r[2]).trim(), ton: rateTon_(r[3]), price: Number(r[4]) || 0, start: textDate_(r[5]).trim(), memo: dispTxt_(r[6]), dist: Number(r[7]) || 0 }; })
    .filter(function (x) { return x.from && x.to && x.ton && x.price > 0; });
}
/** custs를 주면 그 업체 것만 · rates는 예전 화면용(오늘 적용 단가를 가로형으로) */
function dispRatesRead_(custs) {
  var rows = dispRateRows_(); if (custs) rows = rows.filter(function (x) { return custs.indexOf(x.cust) !== -1; });
  var today = ymd_(new Date()), by = {}, rates = [];
  rows.forEach(function (x) {
    if (x.start && x.start > today) return;
    var k = x.from + '|' + x.to, g = by[k]; if (!g) { g = by[k] = { from: x.from, to: x.to, dist: x.dist, p: {}, s: {} }; rates.push(g); }
    if (!(x.ton in g.s) || x.start >= g.s[x.ton]) { g.p[x.ton] = x.price; g.s[x.ton] = x.start; }
  });
  rates.forEach(function (g) { delete g.s; });
  return { rows: rows, rates: rates, map: dispMap_(), tons: DISP_RATE_TONS };
}
/** 단가표 저장: rows(세로형) + cust · mode 'add'(같은 출발·도착·톤수·시작일은 바꾸기) / 'replace'(그 업체 단가표를 통째로)
    예전 화면이 보내는 rates(가로형)도 받아요 (18톤 = 삼다수) */
function dispRatesSave_(session, req) {
  dispNeedCost_(session);
  var add = [], custs = {};
  if (req.rows) {
    var cust = custReq_(req.cust); custs[cust] = 1;
    add = req.rows.slice(0, 20000).map(function (x, i) {
      var f = String(x.from || '').trim(), t = String(x.to || '').trim(), ton = rateTon_(x.ton), v = Number(String(x.price == null ? '' : x.price).replace(/[,\s원]/g, ''));
      if (!f || !t || !ton) throw new Error((i + 1) + '번째 줄: 출발·도착·톤수가 비어 있어요.');
      if (!(v > 0)) throw new Error((i + 1) + '번째 줄: 단가가 숫자가 아니에요.');
      return { cust: cust, from: f.slice(0, 60), to: t.slice(0, 60), ton: ton.slice(0, 20), price: v, start: rateStart_(x.start), memo: String(x.memo || '').trim().slice(0, 200), dist: Number(x.dist) || '' };
    });
  } else {
    (req.rates || []).slice(0, 5000).forEach(function (x) {
      var f = String(x.from || '').trim(), t = String(x.to || '').trim(); if (!f || !t) return;
      DISP_RATE_TONS.forEach(function (ton) { var v = Number(String((x.p || {})[ton] == null ? '' : x.p[ton]).replace(/[,\s원]/g, '')); if (v > 0) { var c = ton === '18톤' ? '삼다수' : DISP_CUST0; custs[c] = 1; add.push({ cust: c, from: f, to: t, ton: ton, price: v, start: '', memo: '', dist: Number(x.dist) || '' }); } });
    });
    req.mode = 'replace';
  }
  if (!add.length) throw new Error('올릴 단가가 없어요.');
  var key = function (x) { return [x.cust, x.from, x.to, x.ton, x.start].join('|'); };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var cur = dispRateRows_(), nk = {}; add.forEach(function (x) { nk[key(x)] = 1; });
    var keep = cur.filter(function (x) { return req.mode === 'add' ? !nk[key(x)] : !custs[x.cust]; });
    var all = keep.concat(add), sh = headerSheet_(SHEET_DISP_RATES2, DISP_RATE2_HEADER), n = sh.getLastRow() - 1;
    var rows = all.map(function (x) { return ["'" + x.cust, "'" + x.from, "'" + x.to, "'" + x.ton, x.price, x.start ? "'" + x.start : '', "'" + (x.memo || ''), x.dist || '', session.name, now_()]; });
    if (n > 0) sh.getRange(2, 1, n, DISP_RATE2_HEADER.length).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, DISP_RATE2_HEADER.length).setValues(rows);
    if (ROWS_MEMO_) delete ROWS_MEMO_[SHEET_DISP_RATES2];
  } finally { lock.releaseLock(); }
  var out = dispRates_(session); out.saved = add.length; return out;
}
function dispMapSave_(session, req) {
  dispNeedCost_(session);
  var fc = String(req.fc || '').trim().slice(0, 100), dest = String(req.dest || '').trim().slice(0, 60); if (!fc) throw new Error('센터명이 없어요.');
  var f = null, sh = cacheSheet_(SHEET_DISP_MAP, DISP_MAP_HEADER);
  if (sh.getLastRow() >= 2) { var v = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues(); for (var i = 0; i < v.length; i++) if (String(v[i][0]) === fc) { f = i + 2; break; } }
  if (!dest) { if (f) sh.deleteRow(f); }
  else if (f) sh.getRange(f, 2, 1, 3).setValues([[dest, session.name, now_()]]);
  else sh.appendRow([fc, dest, session.name, now_()]);
  return dispRates_(session);
}
/** 주소 → 좌표 (추천 순서·길안내용, 카카오 · 캐시) */
function dispGeo_(addrs) {
  var list = (addrs || []).map(function (a) { return String(a || '').replace(/\s+/g, ' ').trim().slice(0, 200); }).filter(Boolean).slice(0, 60);
  if (!list.length) return {};
  var g = geocodeMany_(list), out = {};
  list.forEach(function (a) { var x = g[a]; if (x && !x.error) out[a] = { lat: x.lat, lng: x.lng }; });
  // 카카오 '주소 검색'은 엄격해서 지도 앱에선 나오는 주소도 못 찾을 때가 있어요 → 배차 지도에서만 덜 엄격하게 다시 찾기
  // (괄호·쉼표 뒤 설명 빼기 → '대로 165 20'을 '대로165번길 20'으로 → 번지 뒤 '층·동' 빼기 → 부번지(-1) 빼기 → 동·읍·면까지만: 대략 위치)
  var left = list.filter(function (a) { return !out[a]; });
  for (var round = 0; round < 5 && left.length; round++) {
    var ask = {}; left.forEach(function (a) { var alt = dispGeoAlts_(a)[round]; if (alt) ask[a] = alt; });
    var qs = Object.keys(ask).map(function (a) { return ask[a]; }); if (!qs.length) continue;
    var g2 = geocodeMany_(qs);
    Object.keys(ask).forEach(function (a) { var x = g2[ask[a]]; if (x && !x.error) out[a] = { lat: x.lat, lng: x.lng, approx: round === 4 }; });
    left = left.filter(function (a) { return !out[a]; });
  }
  return out;
}
function dispGeoAlts_(a) {
  var s = String(a).replace(/\([^)]*\)/g, ' ').replace(/[,，].*$/, '').replace(/\s+/g, ' ').trim();
  var lot = (s.match(/^(.*?\S(?:로|길|동|리|가|읍|면)\s*\d+(?:-\d+)?)(?=\s|$)/) || [])[1] || '';
  var noSub = (lot || s).replace(/(\d+)-\d+$/, '$1');
  var toks = s.split(' '), dong = '';
  for (var i = 1; i < toks.length; i++) if (/(동|읍|면|리|가)$/.test(toks[i])) { dong = toks.slice(0, i + 1).join(' '); break; }
  // '축항대로 165 20' 처럼 번길이 띄어 적힌 주소 → '축항대로165번길 20'
  var bun = (s.match(/^(.*?\S(?:로|길))\s+(\d+)\s+(\d+(?:-\d+)?)(?=\s|$)/) || []); bun = bun[0] ? bun[1] + bun[2] + '번길 ' + bun[3] : '';
  return [s !== a ? s : '', bun, lot && lot !== s ? lot : '', noSub !== (lot || s) ? noSub : '', dong];
}

/* 인수증 (거래명세서 사진) · 기사용 링크 */
var SHEET_RECEIPTS = '인수증';
var RECEIPT_HEADER = ['ID', '업체', '날짜', '호차', '착지', '파일ID', '올린시각', '크기'];
function receiptFolder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('RECEIPT_FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* 새로 */ } }
  var f = docsFolder_().createFolder('인수증'); props.setProperty('RECEIPT_FOLDER', f.getId()); return f;
}
/** 호차 번호가 바뀌면 그날 인수증 사진의 호차 번호도 같이 옮겨요 (moved: 예전 번호 → 새 번호) */
function dispReceiptsMove_(cust, date, moved) {
  var sh = cacheSheet_(SHEET_RECEIPTS, RECEIPT_HEADER); if (sh.getLastRow() < 2) return;
  var rng = sh.getRange(2, 4, sh.getLastRow() - 1, 1), no = rng.getValues(), meta = sh.getRange(2, 2, sh.getLastRow() - 1, 2).getValues(), ch = false;
  meta.forEach(function (m, i) { if (String(m[0]) === cust && textDate_(m[1]) === date && moved[Number(no[i][0])] != null) { no[i][0] = moved[Number(no[i][0])]; ch = true; } });
  if (ch) rng.setValues(no);
}
function dispReceipts_(cust, date) {
  return rowsWhere_(SHEET_RECEIPTS, RECEIPT_HEADER, 1, 2, function (c, d) { return c === cust && d === date; }).filter(function (r) { return String(r[1]) === cust && textDate_(r[2]) === date; })
    .map(function (r) { return { id: String(r[0]), no: Number(r[3]), fc: String(r[4]), at: fmt_(r[6]), size: Number(r[7]) || 0 }; });
}
function dispReceipt_(id) {
  var f = findRow_(SHEET_RECEIPTS, RECEIPT_HEADER, id); if (!f) throw new Error('사진을 찾을 수 없습니다.');
  return { data: Utilities.base64Encode(DriveApp.getFileById(String(f.raw[5])).getBlob().getBytes()), mime: 'image/jpeg' };
}
function drvFind_(t) {
  t = String(t || ''); if (!/^[0-9a-f]{20}$/.test(t)) throw new Error('잘못된 링크예요.');
  var ts = dispTrkSheet_(), last = ts.getLastRow(), f = last >= 2 ? ts.getRange(2, 12, last - 1, 1).createTextFinder(t).matchEntireCell(true).findNext() : null; // 링크 코드 칸에서 바로 찾기 (시트 전체를 안 읽어요)
  var hit = f ? ts.getRange(f.getRow(), 1, 1, DISP_TRK_HEADER.length).getValues()[0] : null; if (hit && String(hit[11]) !== t) hit = null;
  if (!hit) hit = rowsOf_(SHEET_DISP_TRK, DISP_TRK_HEADER).filter(function (r) { return String(r[11]) === t; })[0]; // 못 찾으면 예전처럼
  if (!hit) throw new Error('링크를 찾을 수 없어요. 배차 담당자에게 문의하세요.');
  return dispTrkRow_(hit); // 보기는 기한 없음 (사진 올리기만 배차일 60일까지)
}
/** 합차: 이 링크의 호차와 같은 차로 묶인 호차들 (기준 호차 먼저) · 묶인 게 없으면 자기만 */
function drvGroup_(tr) {
  if (!tr.join && !tr.token) return [tr];
  var co = dispCo_(tr.cust), g = dispJoinGroup_(rowsWhere_(SHEET_DISP_TRK, DISP_TRK_HEADER, 0, 1, function (c, d) { return d === tr.date && dispCo_(c) === co; }).map(dispTrkRow_), tr); // 합차는 같은 날짜·같은 업체끼리라 그날 줄만
  return g.length ? g : [tr];
}
function drvGet_(t) {
  var tr = drvFind_(t), grp = drvGroup_(tr), many = grp.length > 1, orders = [];
  // 합차면 묶인 호차의 착지까지 (착지마다 어느 호차 것인지 tk로 · 인수증은 그 호차에 올라가요)
  grp.forEach(function (g) { dispOrders_(g.cust, function (d) { return d === tr.date; }).forEach(function (o) { if (o.truck === g.no) { o.g = g; orders.push(o); } }); });
  if (many && orders.every(function (o) { return o.seq > 100000; })) orders.sort(function (a, b) { return a.seq - b.seq; }); // 화면에서 '추천 순서로' 정한 합차 하차 순서
  var stops = [], by = {}; var dropTxt = function (v) { return String(v == null ? '' : v).replace(/\r/g, '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean).join('\n'); };
  orders.forEach(function (o) {
    var d = o.d || {}, k = (many ? o.g.token + '|' : '') + (d.fc || '-') + '|' + String([d.m1, d.m2, d.m3].filter(function (x) { x = String(x == null ? '' : x).trim(); return x && x !== '0'; }).join('/') || d.tel || '').replace(/\s/g, ''), v0 = function (x) { x = String(x == null ? '' : x).trim(); return x === '0' ? '' : x; }; // 동방 엑셀의 '0'은 빈 값
    var s = by[k] || (by[k] = { fc: d.fc || '-', tk: o.g.token, addr: v0(d.addr), hours: v0(d.hours), dock: v0(d.dock), mgr: [d.m1, d.m2, d.m3].concat(d.m1 || d.m2 || d.m3 ? [] : String(d.tel || '').split(' / ')).map(v0).filter(Boolean), items: {}, bundle: 0, kg: 0, bl: [] });
    if (!stops.some(function (x) { return x === s; })) stops.push(s);
    // 번들 칸이 'N패키지'면 같은 착지끼리 모아 24패키지 = 1번들
    var pm = String(d.bundle || '').match(/(\d+(?:\.\d+)?)\s*패키지/), it = d.item || '-';
    if (pm) { s.pkg = (s.pkg || 0) + Number(pm[1]); s.pkgItems = s.pkgItems || {}; s.pkgItems[it] = (s.pkgItems[it] || 0) + Number(pm[1]); }
    else { var n = Number(String(d.bundle || '').replace(/[,\s]/g, '')) || 0; s.bundle += n; s.items[it] = (s.items[it] || 0) + n; }
    s.kg += Number(String(d.kg || '').replace(/[,\s]/g, '')) || 0; if (d.bl && s.bl.indexOf(d.bl) === -1) s.bl.push(d.bl);
    var dt = dropTxt(d.drop); var pl = (v0(d.hours) ? '⏰ ' + v0(d.hours) + '\n' : '') + [v0(d.dock), v0(d.m1), v0(d.m2), v0(d.m3), /^[\d.,\s]+$/.test(String(d.bundle || '').trim()) ? String(d.bundle).trim() + '번들' : v0(d.bundle)].filter(Boolean).join(' / '); s.mix = s.mix || []; if (dt) s.hasDrop = 1; var mt = dt || pl.trim(); if (mt && s.mix.indexOf(mt) === -1) s.mix.push(mt); // 컬리 하차 상세: 한 하차지에 적은 오더가 있으면 그 하차지는 오더 순서대로(적은 글 · 안 적은 오더는 시간·도크·담당자·번들 한 줄)
  });
    stops.forEach(function (s) { if (s.hasDrop) s.drop = s.mix; delete s.mix; delete s.hasDrop; });
  if (many) { // 합차: 같은 주소(다른 탭 착지 포함)는 이어서 · 주소가 처음 나온 순서대로
    var ak = function (s) { var t = String(s.addr || s.fc).replace(/\([^)]*\)/g, ' ').replace(/,/g, ' ').split(/\s+/).filter(Boolean); return t.slice(0, 1).join('').slice(0, 2) + '|' + t.slice(2).filter(function (x) { return !/(층|호)$|^\d+F$|^B\d+$/i.test(x); }).join(''); }, ks = [];
    stops.forEach(function (s) { var k = ak(s); if (ks.indexOf(k) === -1) ks.push(k); });
    stops = stops.map(function (s, i) { return { s: s, i: i, k: ks.indexOf(ak(s)) }; }).sort(function (a, b) { return a.k - b.k || a.i - b.i; }).map(function (x) { return x.s; });
  }
  stops.forEach(function (s) { if (!s.pkg) return; s.bundle += Math.ceil(s.pkg / 24); Object.keys(s.pkgItems).forEach(function (it) { s.items[it + ' ' + s.pkgItems[it] + '패키지'] = Math.ceil(s.pkgItems[it] / 24); }); delete s.pkgItems; });
  var co = tr.cust.replace(/\/.*$/, ''), from = orders[0] && orders[0].d.from, place = loadingFind_(co, from), froms = [from];
  // 합차인데 상차지가 다르면 다른 상차지도 (같으면 한 번만)
  var more = []; orders.forEach(function (o) { var f = o.d.from; if (!f || froms.indexOf(f) !== -1) return; froms.push(f); var p = loadingFind_(co, f); more.push(p ? p : { name: f }); });
  var gk = function (a) { return String(a || '').replace(/\s+/g, ' ').trim(); };
  var geo = {}; try { geo = dispGeo_(stops.map(function (s) { return s.addr; }).concat(place && place.addr ? [place.addr] : []).concat(more.map(function (p) { return p.addr; }).filter(Boolean))); } catch (e) { /* 지도 없이 */ }
  stops.forEach(function (s) { var g = geo[gk(s.addr)]; if (g) { s.lat = g.lat; s.lng = g.lng; } });
  var rc = [], notes = [], seen = {};
  grp.forEach(function (g) { dispReceipts_(g.cust, tr.date).forEach(function (x) { if (x.no === g.no) rc.push({ fc: x.fc, at: x.at, tk: g.token }); }); });
  orders.forEach(function (o) { var k = (o.d.fc || '') + '|' + o.noteDrv; if (o.noteDrv && !seen[k]) { seen[k] = 1; notes.push({ fc: o.d.fc || '', text: o.noteDrv }); } });
  try { var cn = dispNotes_(co).filter(function (x) { return x.drv; }); orders.forEach(function (o) { var k = dispCnKey_(o.d.fc); cn.forEach(function (x) { if (k && dispCnKey_(x.fc) === k && !seen['|' + x.note]) { seen['|' + x.note] = 1; notes.push({ fc: o.d.fc || '', text: x.note }); } }); }); } catch (e) { /* 특이사항 없이 */ } // 도착지 특이사항 중 '기사에게도'
  var pl = function (p) { return { name: p.name, addr: p.addr || '', time: p.time || '', contact: [p.manager, p.contact].filter(Boolean).join(' / '), photos: p.photos || [], lat: (geo[gk(p.addr)] || {}).lat, lng: (geo[gk(p.addr)] || {}).lng }; };
  var b = grp[0];
  return { notes: notes, date: tr.date, no: b.no, cust: co, car: b.car, driver: b.driver, from: from || '', place: place ? pl(place) : null, more: more.map(pl), stops: stops, receipts: rc };
}
function drvUpload_(req) {
  var tr0 = drvFind_(req.t), fc = String(req.fc || ''), tr = null, orders = [];
  if (tr0.date < ymd_(new Date(Date.now() - 60 * 86400000))) throw new Error('배차일로부터 60일이 지나 사진을 올릴 수 없어요. 배차 담당자에게 보내 주세요.');
  // 합차: 착지가 속한 호차에 올려요 (tk가 없으면 그 착지가 있는 첫 호차)
  drvGroup_(tr0).some(function (g) {
    if (req.tk && g.token !== String(req.tk)) return false;
    orders = dispOrders_(g.cust, function (d) { return d === tr0.date; }).filter(function (o) { return o.truck === g.no && (o.d.fc || '-') === fc; });
    if (orders.length) tr = g; return !!orders.length;
  });
  if (!tr) throw new Error('이 호차의 착지가 아니에요.');
  if (dispReceipts_(tr.cust, tr.date).filter(function (x) { return x.no === tr.no && x.fc === fc; }).length >= 10) throw new Error('한 착지에 10장까지 올릴 수 있어요.');
  var bytes = Utilities.base64Decode(String(req.data || '')); if (!bytes.length) throw new Error('사진이 비어 있어요.'); if (bytes.length > 6 * 1024 * 1024) throw new Error('사진이 너무 커요.');
  var name = (tr.date + '_' + tr.cust.replace(/\//g, '-') + '_' + tr.no + '호차_' + fc + '_' + Utilities.formatDate(new Date(), TZ, 'HHmmss')).replace(/[\\/:*?"<>|]/g, '_') + '.jpg';
  var file = receiptFolder_().createFile(Utilities.newBlob(bytes, 'image/jpeg', name));
  cacheSheet_(SHEET_RECEIPTS, RECEIPT_HEADER).appendRow([newId_('R'), tr.cust, "'" + tr.date, tr.no, fc, file.getId(), now_(), bytes.length]);
  dispTouch_(tr.cust, tr.date); // 사무실 화면에 인수증이 바로 보이게
  return drvGet_(req.t);
}
/* 하차지 주소록 (센터 코드별 정답 주소 · 일반(FC도크)과 장갑이 따로) — 오더 주소가 다르면 화면에서 경고 */
var SHEET_DESTBOOK = '하차지주소록';
var DESTBOOK_HEADER = ['종류', '코드', '센터명', '주소', '수정자', '수정일시', '업체', '담당자', '연락처', '하차가능시간', '단가표도착', '비고'];
/** 종류: 예전 값 fc·glove → 일반(FC도크)·장갑 (빈 칸이면 시트가 줄을 빈 줄로 봐서 '일반'으로 채워요) */
function destKindTxt_(v) { v = dispTxt_(v).trim(); return v === 'glove' ? '장갑' : v === 'fc' || !v ? '일반(FC도크)' : v; }
function destList_() {
  headerSheet_(SHEET_DESTBOOK, DESTBOOK_HEADER);
  return rowsOf_(SHEET_DESTBOOK, DESTBOOK_HEADER).map(function (r) { return { cust: custOfRow_(r[6]), kind: destKindTxt_(r[0]), code: dispTxt_(r[1]), name: dispTxt_(r[2]), addr: dispTxt_(r[3]), manager: dispTxt_(r[7]), tel: dispTxt_(r[8]), hours: dispTxt_(r[9]), rateTo: dispTxt_(r[10]), memo: dispTxt_(r[11]) }; })
    .filter(function (x) { return x.code || x.name; });
}
/** 하차지 주소록 저장: 그 업체 목록을 통째로 바꿔요 (화면에서 더하기·고치기·지우기를 합친 목록을 보내요)
    예전 화면은 cust 없이 kind(fc·glove)만 보내요 → 쿠팡부자재의 그 종류만 바꿔요 */
function destSave_(session, req) {
  var cust = custReq_(req.cust), oldKind = req.cust ? '' : (req.kind === 'glove' ? '장갑' : '일반(FC도크)');
  var q = function (v, n) { return "'" + String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n); };
  var row = function (x, by, at) { return [q(destKindTxt_(x.kind), 30), q(x.code, 60), q(x.name, 100), q(x.addr, 300), by, at, q(x.cust, 50), q(x.manager, 60), q(x.tel, 100), q(x.hours, 200), q(x.rateTo, 60), q(x.memo, 300)]; };
  var rows = (req.rows || []).slice(0, 5000).filter(function (x) { return x && (String(x.code || '').trim() || String(x.name || '').trim()); }).map(function (x) { return row(Object.assign({}, x, { cust: cust, kind: oldKind || x.kind }), session.name, now_()); });
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = headerSheet_(SHEET_DESTBOOK, DESTBOOK_HEADER), n = sh.getLastRow() - 1;
    var keep = n > 0 ? sh.getRange(2, 1, n, DESTBOOK_HEADER.length).getValues().filter(function (r) { return r[0] !== '' && (custOfRow_(r[6]) !== cust || (oldKind && destKindTxt_(r[0]) !== oldKind)); })
      .map(function (r) { return row({ kind: r[0], code: dispTxt_(r[1]), name: dispTxt_(r[2]), addr: dispTxt_(r[3]), cust: custOfRow_(r[6]), manager: dispTxt_(r[7]), tel: dispTxt_(r[8]), hours: dispTxt_(r[9]), rateTo: dispTxt_(r[10]), memo: dispTxt_(r[11]) }, r[4], r[5]); }) : [];
    var all = keep.concat(rows);
    if (n > 0) sh.getRange(2, 1, n, DESTBOOK_HEADER.length).clearContent();
    if (all.length) sh.getRange(2, 1, all.length, DESTBOOK_HEADER.length).setValues(all);
  } finally { lock.releaseLock(); }
  if (ROWS_MEMO_) delete ROWS_MEMO_[SHEET_DESTBOOK];
  return { dests: destList_(), saved: rows.length };
}
function loadingList_() { headerSheet_(SHEET_LOADING, LOADING_HEADER); var ph = placePhotos_(); return rowsOf_(SHEET_LOADING, LOADING_HEADER).map(function (r) { var id = String(r[0]); return { id: id, cust: custOfRow_(r[9]), name: dispTxt_(r[1]), addr: dispTxt_(r[2]), time: dispTxt_(r[3]), contact: dispTxt_(r[4]), memo: dispTxt_(r[5]), rateFrom: dispTxt_(r[8]), manager: dispTxt_(r[10]), photos: ph.filter(function (x) { return x.place === id; }).map(function (x) { return { id: x.id, cap: x.cap }; }) }; }).sort(function (a, b) { return a.name.localeCompare(b.name); }); }
/** 상차지 찾기 (기사 링크용): 같은 업체 먼저, 없으면 다른 업체 같은 이름 */
function loadingFind_(cust, name) {
  var n = function (v) { return String(v || '').replace(/\s|\(주\)|㈜/g, ''); }, ln = function (v) { return n(v).replace(/[()（）\[\]_\-·.]/g, ''); }, all = loadingList_();
  var pick = function (f) { var l = all.filter(f); return l.filter(function (p) { return p.cust === cust; })[0] || l[0] || null; };
  if (!n(name)) return null; // 이름이 같은 것 → 괄호·밑줄만 다른 것('평택(선진)' = '평택_선진') → 단가표 출발명이 같은 것
  return pick(function (p) { return n(p.name) === n(name); }) || pick(function (p) { return ln(p.name) === ln(name); }) || pick(function (p) { return p.rateFrom && ln(p.rateFrom) === ln(name); });
}
/** 상차지 한 줄 (ID 다음 칸부터 · 헤더 길이 - 1) */
function loadingRow_(session, x, cust) {
  var q = function (v, n) { return "'" + String(v == null ? '' : v).trim().slice(0, n); };
  return [q(x.name, 60), q(x.addr, 300), q(x.time, 300), q(x.contact, 1000), q(x.memo, 500), session.name, now_(), q(x.rateFrom, 30), q(cust, 50), q(x.manager, 100)];
}
function loadingSave_(session, req) {
  var x = req.place || {}, name = String(x.name || '').trim().slice(0, 60); if (!name) throw new Error('상차지명을 넣으세요.');
  var f = req.id ? findRow_(SHEET_LOADING, LOADING_HEADER, req.id) : null; if (req.id && !f) throw new Error('상차지를 찾을 수 없습니다.');
  var cust = req.cust ? custReq_(req.cust) : f ? custOfRow_(f.raw[9]) : DISP_CUST0; // 예전 화면은 업체를 안 보내요
  if (x.manager === undefined && f) x = Object.assign({}, x, { manager: dispTxt_(f.raw[10]) });
  if (loadingList_().some(function (p) { return p.cust === cust && p.name === name && p.id !== req.id; })) throw new Error('"' + name + '" 상차지가 이미 있어요.');
  var row = loadingRow_(session, Object.assign({}, x, { name: name }), cust);
  if (f) f.sh.getRange(f.row, 2, 1, row.length).setValues([row]);
  else headerSheet_(SHEET_LOADING, LOADING_HEADER).appendRow([newId_('L')].concat(row));
  if (ROWS_MEMO_) delete ROWS_MEMO_[SHEET_LOADING];
  return { places: loadingList_() };
}
/** 상차지 여러 곳 올리기 (표준 양식): 같은 업체에 같은 이름이 있으면 바꾸고(사진은 그대로) 없으면 더해요 */
function loadingBulk_(session, req) {
  var cust = custReq_(req.cust), list = (req.rows || []).slice(0, 2000).filter(function (x) { return x && String(x.name || '').trim(); });
  if (!list.length) throw new Error('올릴 상차지가 없어요.');
  var lock = LockService.getScriptLock(), added = 0, updated = 0; lock.waitLock(20000);
  try {
    var sh = headerSheet_(SHEET_LOADING, LOADING_HEADER), n = sh.getLastRow() - 1, cur = n > 0 ? sh.getRange(2, 1, n, LOADING_HEADER.length).getValues() : [], at = {}, fresh = [];
    cur.forEach(function (r, i) { if (r[0] !== '' && custOfRow_(r[9]) === cust) at[dispTxt_(r[1]).trim()] = i; });
    list.forEach(function (x) {
      var name = String(x.name).trim().slice(0, 60), row = loadingRow_(session, Object.assign({}, x, { name: name }), cust), i = at[name];
      if (typeof i === 'string') fresh[Number(i)] = [fresh[Number(i)][0]].concat(row); // 올린 목록 안에서 같은 이름: 뒤의 것으로
      else if (i != null) { sh.getRange(i + 2, 2, 1, row.length).setValues([row]); updated++; }
      else { at[name] = String(fresh.length); fresh.push([newId_('L')].concat(row)); added++; }
    });
    if (fresh.length) sh.getRange(sh.getLastRow() + 1, 1, fresh.length, LOADING_HEADER.length).setValues(fresh);
  } finally { lock.releaseLock(); }
  if (ROWS_MEMO_) delete ROWS_MEMO_[SHEET_LOADING];
  return { places: loadingList_(), added: added, updated: updated };
}
function loadingDelete_(id) { var f = findRow_(SHEET_LOADING, LOADING_HEADER, id); if (!f) throw new Error('상차지를 찾을 수 없습니다.'); placePhotos_().filter(function (x) { return x.place === String(id); }).forEach(function (x) { placePhotoDelete_(x.id); }); f.sh.deleteRow(f.row); return { places: loadingList_() }; }
/* 기사 풀: 호차에 넣은 차량정보가 자동으로 쌓이고(횟수·마지막 배차일), 직접 고치기·지우기·고정(★) */
var SHEET_DRIVERS = '기사풀';
var DRIVER_HEADER = ['ID', '차량정보', '운전원', '연락처', '톤수', '메모', '고정', '횟수', '마지막배차', '수정자', '수정일시', '생년월일', '소속', '블랙'];
/** 블랙(출입 금지) 칸: O · 1 · 예 · Y · 블랙 · 금지 등은 블랙 */
function driverBlack_(v) { return /^(o|ㅇ|1|y|yes|예|네|블랙|black|true|v|✓|✔|●|금지|출입금지)$/i.test(dispTxt_(v).trim()); }
/** 생년월일(인천항 출입등록용)은 협력사 계정에 보내지 않아요 */
function driverScrub_(d) { var o = Object.assign({}, d); delete o.birth; return o; }
function driverKey_(car, driver, phone) { var c = String(car || '').replace(/\s/g, ''); return c ? 'c:' + c : 'd:' + String(driver || '').replace(/\s/g, '') + '|' + String(phone || '').replace(/[^0-9]/g, ''); }
function driverList_() {
  headerSheet_(SHEET_DRIVERS, DRIVER_HEADER);
  return rowsOf_(SHEET_DRIVERS, DRIVER_HEADER).map(function (r) { return { id: String(r[0]), car: dispTxt_(r[1]), driver: dispTxt_(r[2]), phone: dispTxt_(r[3]), ton: dispTxt_(r[4]), memo: dispTxt_(r[5]), pin: r[6] === true || String(r[6]) === 'Y', n: Number(r[7]) || 0, last: textDate_(r[8]), birth: dispTxt_(r[11]), org: dispTxt_(r[12]), black: driverBlack_(r[13]) }; })
    .sort(function (a, b) { return (b.pin - a.pin) || (b.n - a.n) || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0); });
}
function driverCollect_(session, date, trucks) {
  var sh = headerSheet_(SHEET_DRIVERS, DRIVER_HEADER), rows = sh.getLastRow() >= 2 ? sh.getRange(2, 1, sh.getLastRow() - 1, DRIVER_HEADER.length).getValues() : [], idx = {};
  rows.forEach(function (r, i) { idx[driverKey_(dispTxt_(r[1]), dispTxt_(r[2]), dispTxt_(r[3]))] = i; });
  var q = function (v) { return "'" + String(v || '').trim().slice(0, 100); };
  trucks.forEach(function (t) {
    var car = String(t.car || '').trim(), drv = String(t.driver || '').trim(), ph = String(t.phone || '').trim(), ton = String(t.ton || '').trim();
    if (!car && !(drv && ph)) return;
    var k = driverKey_(car, drv, ph), i = idx[k];
    if (i == null) { sh.appendRow([newId_('V'), q(car), q(drv), q(ph), q(ton), '', 'N', 1, "'" + date, session.name, now_(), '', session.role === 'partner' ? q(session.name) : '', '']); idx[k] = rows.length; rows.push([]); return; }
    var r = sh.getRange(i + 2, 1, 1, DRIVER_HEADER.length), v = (rows[i].length ? rows[i] : r.getValues()[0]).slice(), n = Number(v[7]) || 0, last = textDate_(v[8]);
    var sig = function (x) { return [1, 2, 3, 4, 5].map(function (j) { return dispTxt_(x[j]); }).concat([Number(x[7]) || 0, textDate_(x[8])]).join('|'); }, was = sig(v);
    // 잘린 값(예: '홍길동' → '홍')이 기존 값을 덮지 않게: 새 값이 기존 값의 앞부분이면 기존 값 유지
    var keep = function (oldV, newV) { oldV = dispTxt_(oldV); return newV && !(oldV.length > newV.length && oldV.indexOf(newV) === 0) ? newV : oldV; };
    v[2] = q(keep(v[2], drv)); v[3] = q(keep(v[3], ph)); if (ton) v[4] = q(ton); else v[4] = q(dispTxt_(v[4]));
    v[1] = q(dispTxt_(v[1]) || car); v[5] = q(dispTxt_(v[5]));
    if (last !== date) { v[7] = n + 1; if (!last || date > last) v[8] = "'" + date; else v[8] = "'" + last; }
    if (sig(v) !== was) { r.setValues([v]); rows[i] = v; } // 바뀐 게 없으면 쓰지 않음 (저장 시간 줄이기)
  });
}
function driverSave_(session, req) {
  var x = req.driver || {}, car = String(x.car || '').trim(), drv = String(x.driver || '').trim();
  if (!car && !drv) throw new Error('차량정보나 운전원을 넣으세요.');
  var q = function (v) { return "'" + String(v || '').trim().slice(0, 100); };
  var k = driverKey_(car, drv, x.phone), dup = driverList_().filter(function (d) { return d.id !== req.id && driverKey_(d.car, d.driver, d.phone) === k; })[0];
  if (dup) throw new Error('같은 기사가 이미 있어요' + (dup.car ? ' (' + dup.car + ')' : '') + '.');
  if (req.id) {
    var f = findRow_(SHEET_DRIVERS, DRIVER_HEADER, req.id); if (!f) throw new Error('기사를 찾을 수 없어요.');
    f.sh.getRange(f.row, 2, 1, 6).setValues([[q(car), q(drv), q(x.phone), q(x.ton), q(x.memo), x.pin ? 'Y' : 'N']]);
    f.sh.getRange(f.row, 10, 1, 2).setValues([[session.name, now_()]]);
    if (x.birth !== undefined && session.role !== 'partner') f.sh.getRange(f.row, 12).setValue(q(x.birth)); // 안 보낸 화면(기사 풀 예전 화면·협력사)은 그대로 둬요
    if (x.org !== undefined && session.role !== 'partner') f.sh.getRange(f.row, 13).setValue(q(x.org)); // 소속도 직원만 바꿔요 (협력사는 그대로 둠)
    if (x.black !== undefined && session.role !== 'partner') f.sh.getRange(f.row, 14).setValue(x.black ? 'Y' : ''); // 블랙은 직원만 정해요
  } else headerSheet_(SHEET_DRIVERS, DRIVER_HEADER).appendRow([newId_('V'), q(car), q(drv), q(x.phone), q(x.ton), q(x.memo), x.pin ? 'Y' : 'N', 0, '', session.name, now_(), session.role === 'partner' ? '' : q(x.birth), session.role === 'partner' ? q(session.name) : q(x.org), x.black && session.role !== 'partner' ? 'Y' : '']);
  return { drivers: driverList_() };
}
/** 기사 여러 명 올리기 (표준 양식: 차량번호 · 운전원 · 연락처 · 톤수 · 소속 · 생년월일 · 블랙 · 비고)
    같은 기사(차량번호, 없으면 이름+연락처)가 있으면 그 줄을 바꾸고(횟수·고정은 그대로) 없으면 더해요 */
function driverBulk_(session, req) {
  var q = function (v) { return "'" + String(v == null ? '' : v).trim().slice(0, 100); };
  var list = (req.rows || []).slice(0, 3000).filter(function (x) { return x && (String(x.car || '').trim() || String(x.driver || '').trim()); });
  if (!list.length) throw new Error('올릴 기사가 없어요.');
  var lock = LockService.getScriptLock(), added = 0, updated = 0; lock.waitLock(20000);
  try {
    var sh = headerSheet_(SHEET_DRIVERS, DRIVER_HEADER), n = sh.getLastRow() - 1, cur = n > 0 ? sh.getRange(2, 1, n, DRIVER_HEADER.length).getValues() : [], idx = {}, fresh = [];
    cur.forEach(function (r, i) { if (r[0] !== '') idx[driverKey_(dispTxt_(r[1]), dispTxt_(r[2]), dispTxt_(r[3]))] = i; });
    list.forEach(function (x) {
      var k = driverKey_(x.car, x.driver, x.phone), i = idx[k], bl = x.black === true || driverBlack_(x.black) ? 'Y' : '';
      if (i != null && i >= 0) {
        var v = cur[i].slice(); v[1] = q(x.car); v[2] = q(x.driver); v[3] = q(x.phone); v[4] = q(x.ton); v[5] = q(x.memo); v[9] = session.name; v[10] = now_(); v[11] = q(x.birth); v[12] = q(x.org); v[13] = bl;
        v[6] = v[6] === true ? 'Y' : String(v[6] || 'N'); v[8] = v[8] instanceof Date ? "'" + textDate_(v[8]) : v[8];
        sh.getRange(i + 2, 1, 1, DRIVER_HEADER.length).setValues([v]); updated++;
      } else if (i == null) { idx[k] = -1; fresh.push([newId_('V'), q(x.car), q(x.driver), q(x.phone), q(x.ton), q(x.memo), 'N', 0, '', session.name, now_(), q(x.birth), q(x.org), bl]); added++; }
    });
    if (fresh.length) sh.getRange(sh.getLastRow() + 1, 1, fresh.length, DRIVER_HEADER.length).setValues(fresh);
  } finally { lock.releaseLock(); }
  return { drivers: driverList_(), added: added, updated: updated };
}
function driverDelete_(id) { var f = findRow_(SHEET_DRIVERS, DRIVER_HEADER, id); if (!f) throw new Error('기사를 찾을 수 없어요.'); f.sh.deleteRow(f.row); return { drivers: driverList_() }; }
/* 상차지 사진 (기사 링크의 상차지 카드에 보여요 · 한 곳에 2장까지) */
var SHEET_PLACE_PHOTOS = '상차지사진';
var PLACE_PHOTO_HEADER = ['ID', '상차지ID', '파일ID', '설명', '올린이', '올린시각'];
var PLACE_PHOTO_MAX = 2;
function placePhotoFolder_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('PLACE_PHOTO_FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* 새로 */ } }
  var f = docsFolder_().createFolder('상차지사진'); props.setProperty('PLACE_PHOTO_FOLDER', f.getId()); return f;
}
function placePhotos_() { return rowsOf_(SHEET_PLACE_PHOTOS, PLACE_PHOTO_HEADER).map(function (r) { return { id: String(r[0]), place: String(r[1]), file: String(r[2]), cap: dispTxt_(r[3]) }; }); }
function placePhoto_(id) {
  var x = placePhotos_().filter(function (p) { return p.id === String(id); })[0]; if (!x) throw new Error('사진을 찾을 수 없어요.');
  return { data: Utilities.base64Encode(DriveApp.getFileById(x.file).getBlob().getBytes()), mime: 'image/jpeg' };
}
function placePhotoAdd_(session, req) {
  var f = findRow_(SHEET_LOADING, LOADING_HEADER, req.placeId); if (!f) throw new Error('상차지를 먼저 저장하세요.');
  var id = String(req.placeId);
  if (placePhotos_().filter(function (x) { return x.place === id; }).length >= PLACE_PHOTO_MAX) throw new Error('상차지 한 곳에 사진은 ' + PLACE_PHOTO_MAX + '장까지예요. 지우고 다시 올려 주세요.');
  var bytes = Utilities.base64Decode(String(req.data || '')); if (!bytes.length) throw new Error('사진이 비어 있어요.'); if (bytes.length > 6 * 1024 * 1024) throw new Error('사진이 너무 커요.');
  var name = (String(f.raw[1]) + '_' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd_HHmmss')).replace(/[\\/:*?"<>|]/g, '_') + '.jpg';
  var file = placePhotoFolder_().createFile(Utilities.newBlob(bytes, 'image/jpeg', name));
  cacheSheet_(SHEET_PLACE_PHOTOS, PLACE_PHOTO_HEADER).appendRow([newId_('P'), id, file.getId(), "'" + String(req.cap || '').trim().slice(0, 200), session.name, now_()]);
  return { places: loadingList_() };
}
function placePhotoCap_(req) {
  var f = findRow_(SHEET_PLACE_PHOTOS, PLACE_PHOTO_HEADER, req.id); if (!f) throw new Error('사진을 찾을 수 없어요.');
  f.sh.getRange(f.row, 4).setValue("'" + String(req.cap || '').trim().slice(0, 200)); return { places: loadingList_() };
}
function placePhotoDelete_(id) {
  var f = findRow_(SHEET_PLACE_PHOTOS, PLACE_PHOTO_HEADER, id); if (!f) throw new Error('사진을 찾을 수 없어요.');
  try { DriveApp.getFileById(String(f.raw[2])).setTrashed(true); } catch (e) { /* 이미 없음 */ }
  f.sh.deleteRow(f.row); return { places: loadingList_() };
}
/** 기사 링크에서 상차지 사진 보기: 그 호차의 상차지 사진만 */
function drvPhoto_(req) {
  var d = drvGet_(req.t), ok = [d.place].concat(d.more || []).some(function (p) { return p && (p.photos || []).some(function (x) { return x.id === String(req.id); }); });
  if (!ok) throw new Error('사진을 찾을 수 없어요.');
  return placePhoto_(req.id);
}

/* ───────────── 팀 공지 ───────────── */

var SHEET_NOTICE = '공지';
var NOTICE_HEADER = ['ID', '제목', '내용', '고정', '작성자ID', '작성자', '작성일시', '수정일시'];
function noticesList_() {
  return rowsOf_(SHEET_NOTICE, NOTICE_HEADER).map(function (r) {
    return { id: String(r[0]), title: String(r[1]), body: String(r[2] || ''), pinned: String(r[3]) === 'Y', ownerId: String(r[4]), owner: String(r[5]), at: fmt_(r[6]), updated: fmt_(r[7]) };
  }).sort(function (a, b) { return (b.pinned - a.pinned) || (a.at < b.at ? 1 : -1); });
}
function noticeSave_(session, req) {
  var n = req.notice || {}, title = String(n.title || '').trim().slice(0, 100);
  if (!title) throw new Error('공지 제목을 넣으세요.');
  var body = String(n.body || '').slice(0, 5000), adm = session.role === 'admin';
  if (req.id) {
    var f = findRow_(SHEET_NOTICE, NOTICE_HEADER, req.id); if (!f) throw new Error('공지를 찾을 수 없습니다.');
    if (String(f.raw[4]) !== session.id && !adm) throw new Error('쓴 사람이나 관리자만 고칠 수 있습니다.');
    f.sh.getRange(f.row, 2, 1, 3).setValues([[title, body, adm ? (n.pinned ? 'Y' : '') : String(f.raw[3])]]);
    f.sh.getRange(f.row, 8).setValue(now_());
  } else cacheSheet_(SHEET_NOTICE, NOTICE_HEADER).appendRow([newId_('G'), title, body, adm && n.pinned ? 'Y' : '', session.id, session.name, now_(), '']);
  return { notices: noticesList_() };
}
function noticeDelete_(session, id) {
  var f = findRow_(SHEET_NOTICE, NOTICE_HEADER, id); if (!f) throw new Error('공지를 찾을 수 없습니다.');
  if (String(f.raw[4]) !== session.id && session.role !== 'admin') throw new Error('쓴 사람이나 관리자만 지울 수 있습니다.');
  f.sh.deleteRow(f.row);
  return { notices: noticesList_() };
}

/* ───────────── 거래처 카드 ───────────── */

var SHEET_CUSTS = '거래처';
var CUST_HEADER = ['ID', '이름', '별칭', '사업자', '담당직원', '담당자', '연락처', '이메일', '계약시작', '계약만료', '결제조건', '메모', '수정자', '수정일시', '기본타리프'];
function custsList_() {
  return { custs: rowsOf_(SHEET_CUSTS, CUST_HEADER).map(function (r) {
    return { id: String(r[0]), name: String(r[1]), aliases: String(r[2] || '').split(/\s*,\s*/).filter(Boolean), biz: String(r[3] || ''), owner: String(r[4] || ''), contact: String(r[5] || ''), phone: String(r[6] || ''), email: String(r[7] || ''),
      start: textDate_(r[8]), end: textDate_(r[9]), payment: String(r[10] || ''), memo: String(r[11] || ''), by: String(r[12] || ''), at: fmt_(r[13]), tariff: String(r[14] || '') };
  }).sort(function (a, b) { return a.name.localeCompare(b.name); }) };
}
function custSave_(session, req) {
  var c = req.cust || {}, name = String(c.name || '').trim().slice(0, 100); if (!name) throw new Error('거래처 이름을 넣으세요.');
  var d = function (v, label) { v = String(v || '').trim(); return v ? checkDate_(v, label) : ''; };
  var start = d(c.start, '계약 시작일'), end = d(c.end, '계약 만료일');
  if (start && end && end < start) throw new Error('계약 만료일이 시작일보다 빠릅니다.');
  var aliases = (Array.isArray(c.aliases) ? c.aliases : String(c.aliases || '').split(',')).map(function (x) { return String(x).trim(); }).filter(Boolean).join(', ').slice(0, 500);
  var dup = custsList_().custs.filter(function (x) { return x.id !== req.id && x.name === name; })[0]; if (dup) throw new Error('같은 이름의 거래처가 이미 있어요.');
  var row = [name, aliases, BIZ_LIST.indexOf(c.biz) !== -1 ? c.biz : '', String(c.owner || '').slice(0, 30), String(c.contact || '').slice(0, 60), String(c.phone || '').slice(0, 60), String(c.email || '').slice(0, 100),
    start ? "'" + start : '', end ? "'" + end : '', String(c.payment || '').slice(0, 200), String(c.memo || '').slice(0, 3000), session.name, now_(), /^[A-Za-z0-9_-]{1,40}$/.test(String(c.tariff || '')) ? String(c.tariff) : ''];
  headerSheet_(SHEET_CUSTS, CUST_HEADER);
  var id = req.id;
  if (id) { var f = findRow_(SHEET_CUSTS, CUST_HEADER, id); if (!f) throw new Error('거래처를 찾을 수 없습니다.'); f.sh.getRange(f.row, 2, 1, row.length).setValues([row]); }
  else { id = newId_('K'); cacheSheet_(SHEET_CUSTS, CUST_HEADER).appendRow([id].concat(row)); }
  var out = custsList_(); out.id = id; return out;
}
function custDelete_(id) {
  var f = findRow_(SHEET_CUSTS, CUST_HEADER, id); if (!f) throw new Error('거래처를 찾을 수 없습니다.');
  f.sh.deleteRow(f.row); return custsList_();
}

/* ───────────── 주간 업무 요약 (사이트 + 메일) ───────────── */

function addD_(s, n) { var d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) + n * 86400000); return d.toISOString().slice(0, 10); }
function dowD_(s) { return new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))).getUTCDay(); }
function holiMap_(cal) {
  var m = {};
  (cal.holidays || []).forEach(function (h) { (m[h.date] = m[h.date] || []).push({ name: h.name, off: h.off }); });
  (cal.companyHolidays || []).forEach(function (h) { (m[h.date] = m[h.date] || []).push({ name: h.name, off: true }); });
  return m;
}
function isOffD_(s, holi) { var w = dowD_(s); return w === 0 || w === 6 || (holi[s] || []).some(function (h) { return h.off; }); }
function taskOccD_(t, from, to, holi, today) {
  if (!t.active) return [];
  var r = t.rule || {}, bases = [], lo = addD_(from, -10), hi = addD_(to, 10), s;
  if (r.type === 'once') bases = [r.date];
  else if (r.type === 'daily') { if (today >= from && today <= to && (r.workdays === false || !isOffD_(today, holi))) bases = [today]; }
  else if (r.type === 'weekly') { for (s = lo; s <= hi; s = addD_(s, 1)) if (dowD_(s) === Number(r.dow)) bases.push(s); }
  else for (s = lo.slice(0, 7) + '-01'; s <= hi; s = addD_(s.slice(0, 7) + '-28', 7).slice(0, 7) + '-01') {
    var y = +s.slice(0, 4), m = +s.slice(5, 7), n = new Date(Date.UTC(y, m, 0)).getUTCDate(), ym = s.slice(0, 7);
    if (r.type === 'monthEnd') bases.push(ym + '-' + ('0' + n).slice(-2));
    else if (r.type === 'monthDay') bases.push(ym + '-' + ('0' + Math.min(r.day, n)).slice(-2));
    else if (r.type === 'yearly' && m === Number(r.month)) bases.push(ym + '-' + ('0' + Math.min(r.day, n)).slice(-2));
  }
  return bases.filter(function (b) { return b && (!t.start || b >= t.start); }).map(function (b) {
    var date = b;
    if (r.type !== 'weekly' && r.type !== 'daily' && t.adjust !== 'none') { var k = 0; while (isOffD_(date, holi) && k++ < 15) date = addD_(date, t.adjust === 'next' ? 1 : -1); }
    return { task: t, base: b, date: date };
  }).filter(function (o) { return o.date >= from && o.date <= to; });
}
function dutyEntD_(cal, from, to, holi) {
  var out = [], real = {}, ovr = {};
  cal.leaves.forEach(function (l) { if (l.kind === '당직') real[l.name + '|' + l.start] = 1; });
  (cal.dutyOverrides || []).forEach(function (o) { ovr[o.ruleId + '|' + o.week] = o; });
  (cal.dutyRules || []).forEach(function (r) {
    if (!r.active || !r.members.length) return;
    var w = mondayOf_(from); if (w < r.start) w = r.start;
    for (; w <= to; w = addD_(w, 7)) {
      var n = Math.round((Date.parse(w) - Date.parse(r.start)) / 604800000), m = r.members[((n % r.members.length) + r.members.length) % r.members.length];
      var o = ovr[r.id + '|' + w]; if (o && o.cancel) continue;
      var who = o && o.name ? o.name : m.name, h = o && o.hours != null ? o.hours : r.hours;
      if (r.mode === 'week') { if (!real[who + '|' + w]) out.push({ kind: '당직', label: r.name, name: who, start: w, end: addD_(w, 6), hours: h }); }
      else for (var k = 0; k < 7; k++) {
        var day = addD_(w, k), hol = (holi[day] || []).some(function (x) { return x.off; });
        if ((r.days.indexOf(dowD_(day)) !== -1 || (r.holidays && hol)) && !real[who + '|' + day]) out.push({ kind: '당직', label: r.name, name: who, start: day, end: day, hours: h });
      }
    }
  });
  return out.filter(function (l) { return l.end >= from && l.start <= to; });
}
var OT_KINDS_ = ['야간근무', '휴일근무', '당직'];
function otDate_(l) { return l.kind === '당직' ? l.end : l.start; } // 당직은 끝나는 날 기준
/** week: 그 주 아무 날 (기본 이번 주). 지난주 정리 + 이번 주 할 일 */
function weekly_(week, session) {
  var today = ymd_(new Date()), w = mondayOf_(week ? checkDate_(week, '주') : today), we = addD_(w, 6), lw = addD_(w, -7), lwe = addD_(w, -1);
  var cal = calAll_(session || { id: '', role: '' }), holi = holiMap_(cal), quote = !session || (session.perms || []).indexOf('quote') !== -1;
  var res = { week: w, weekEnd: we, lastWeek: lw, today: today, holidays: [], ot: [], duty: [], leaves: [], tasks: [], overdue: 0, reqs: null, contracts: [], docs: [], notices: [] };
  for (var d = w; d <= we; d = addD_(d, 1)) (holi[d] || []).forEach(function (h) { if (h.off) res.holidays.push({ date: d, name: h.name }); });
  // 지난주 추가근무 (사람별)
  var by = {};
  cal.leaves.concat(dutyEntD_(cal, addD_(lw, -7), lwe, holi)).forEach(function (l) {
    if (OT_KINDS_.indexOf(l.kind) === -1) return; var k = otDate_(l); if (k < lw || k > lwe) return;
    var s = by[l.name] || (by[l.name] = { name: l.name, '야간근무': 0, '휴일근무': 0, '당직': 0, total: 0 });
    s[l.kind] += Number(l.hours) || 0; s.total += Number(l.hours) || 0;
  });
  res.ot = Object.keys(by).sort().map(function (k) { return by[k]; });
  // 이번 주 당직 · 휴가
  var dmap = {};
  cal.leaves.filter(function (l) { return l.kind === '당직'; }).concat(dutyEntD_(cal, w, we, holi)).forEach(function (l) {
    if (l.end < w || l.start > we) return; var lab = l.label || (l.memo && l.memo.length <= 10 ? l.memo : '당직'), k = lab + '|' + l.name;
    var x = dmap[k] || (dmap[k] = { label: lab, name: l.name, days: [] }); x.days.push(l.start < w ? w : l.start); x.end = l.end > we ? we : l.end;
  });
  res.duty = Object.keys(dmap).map(function (k) { var x = dmap[k]; x.days.sort(); return { label: x.label, name: x.name, from: x.days[0], to: x.end }; }).sort(function (a, b) { return a.label.localeCompare(b.label); });
  res.leaves = cal.leaves.filter(function (l) { return l.kind !== '당직' && l.end >= w && l.start <= we; }).map(function (l) { return { name: l.name, kind: l.kind, start: l.start, end: l.end, hours: l.hours }; })
    .sort(function (a, b) { return a.start < b.start ? -1 : 1; });
  // 할 일
  var done = {}; cal.done.forEach(function (x) { done[x.taskId + '|' + x.date] = 1; });
  cal.tasks.forEach(function (t) {
    taskOccD_(t, w, we, holi, today).forEach(function (o) { if (!done[t.id + '|' + o.base]) res.tasks.push({ date: o.date, cust: t.cust, title: t.title, who: t.assignee || '팀 전체' }); });
    taskOccD_(t, addD_(today, -90), addD_(w < today ? today : w, -1), holi, today).forEach(function (o) { if (!done[t.id + '|' + o.base] && o.date < today) res.overdue++; });
  });
  res.tasks.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  // 견적 접수
  if (quote) {
    var rq = { received: 0, submitted: 0, won: 0, lost: 0, open: 0, due: [] };
    rowsOf_(SHEET_REQS, REQ_HEADER).forEach(function (r) {
      var o = reqRowToObj_(r, false), log = parseJson_(r[15], []);
      if (o.received >= lw && o.received <= lwe) rq.received++;
      if (o.submitted >= lw && o.submitted <= lwe) rq.submitted++;
      log.forEach(function (x) { var dd = String(x.at).slice(0, 10); if (dd >= lw && dd <= lwe) { if (/→ 수주$/.test(x.text)) rq.won++; if (/→ 미수주$/.test(x.text)) rq.lost++; } });
      if (o.status === '접수' || o.status === '검토중') { rq.open++; if (o.due && o.due <= we) rq.due.push({ date: o.due, cust: o.cust, title: o.title, late: o.due < today }); }
    });
    rq.due.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    res.reqs = rq;
    var lim = addD_(today, 30);
    custsList_().custs.forEach(function (c) { if (c.end && c.end <= lim && c.end >= addD_(today, -7)) res.contracts.push({ name: c.name, end: c.end }); });
    docsList_().docs.forEach(function (x) { if (x.expires && x.expires <= lim && x.expires >= addD_(today, -7)) res.docs.push({ name: (x.biz ? x.biz + ' ' : '') + x.name, end: x.expires }); });
    res.contracts.sort(function (a, b) { return a.end < b.end ? -1 : 1; }); res.docs.sort(function (a, b) { return a.end < b.end ? -1 : 1; });
  }
  res.cover = ownerCover_(cal, w, we);
  var since = addD_(today, -14);
  res.notices = noticesList_().filter(function (n) { return n.pinned || n.at.slice(0, 10) >= since; }).slice(0, 8).map(function (n) { return { title: n.title, body: n.body.slice(0, 300), pinned: n.pinned, owner: n.owner, at: n.at.slice(0, 10) }; });
  return res;
}
function md_(s) { return (+s.slice(5, 7)) + '/' + (+s.slice(8, 10)); }
function weeklyHtml_(x) {
  var H = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var WDN = ['일', '월', '화', '수', '목', '금', '토'], wd = function (s) { return md_(s) + '(' + WDN[dowD_(s)] + ')'; };
  var sec = function (t, inner) { return '<h3 style="font-size:15px;margin:22px 0 8px;color:#1E1C19;border-left:4px solid #F07A22;padding-left:8px">' + t + '</h3>' + inner; };
  var tbl = function (head, rows) { return rows.length ? '<table style="border-collapse:collapse;width:100%;font-size:13px">' + '<tr>' + head.map(function (h) { return '<th style="text-align:left;background:#F4EEE3;padding:6px 8px;border:1px solid #DCD2C1">' + h + '</th>'; }).join('') + '</tr>' + rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td style="padding:6px 8px;border:1px solid #DCD2C1">' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>' : '<p style="color:#7A7265;font-size:13px;margin:0">없음</p>'; };
  var h = '<div style="font-family:\'Malgun Gothic\',sans-serif;max-width:680px;color:#1E1C19">' +
    '<div style="height:6px;background:linear-gradient(90deg,#E0472E 0 20%,#F07A22 20% 40%,#F4BE2E 40% 60%,#4FA864 60% 80%,#2A9DB0 80%)"></div>' +
    '<h2 style="margin:14px 0 2px">JOIL 주간 업무 요약</h2><p style="color:#7A7265;margin:0 0 6px">' + wd(x.week) + ' ~ ' + wd(x.weekEnd) + (x.holidays.length ? ' · 공휴일: ' + x.holidays.map(function (d) { return H(md_(d.date) + ' ' + d.name); }).join(', ') : '') + '</p>';
  if (x.notices.length) h += sec('📢 공지', x.notices.map(function (n) { return '<div style="background:#FBF8F2;border:1px solid #DCD2C1;border-radius:8px;padding:8px 10px;margin-bottom:6px"><b>' + (n.pinned ? '📌 ' : '') + H(n.title) + '</b> <span style="color:#7A7265;font-size:12px">' + H(n.owner) + ' · ' + H(n.at) + '</span>' + (n.body ? '<div style="font-size:13px;white-space:pre-wrap;margin-top:4px">' + H(n.body) + '</div>' : '') + '</div>'; }).join(''));
  h += sec('🛡 이번 주 당직', tbl(['구분', '담당', '기간'], x.duty.map(function (d) { return [H(d.label), '<b>' + H(d.name) + '</b>', d.from === d.to ? wd(d.from) : wd(d.from) + ' ~ ' + wd(d.to)]; })));
  if (x.cover && x.cover.length) h += sec('🔁 휴가로 대신 맡는 업무', tbl(['업무', '주담당 (휴가)', '대신', '기간'], x.cover.map(function (c) { return [H(c.task) + (c.cust ? ' <span style="color:#7A7265">' + H(c.cust) + '</span>' : ''), H(c.main) + ' · ' + H(c.kind), '<b>' + H(c.sub || '미정') + '</b>', c.start === c.end ? wd(c.start) : wd(c.start) + ' ~ ' + wd(c.end)]; })));
  h += sec('🌴 이번 주 휴가·근무', tbl(['이름', '종류', '날짜'], x.leaves.map(function (l) { return [H(l.name), H(l.kind) + (l.hours ? ' ' + l.hours + 'h' : ''), l.start === l.end ? wd(l.start) : wd(l.start) + ' ~ ' + wd(l.end)]; })));
  h += sec('✅ 이번 주 할 일' + (x.overdue ? ' <span style="color:#E0472E;font-size:13px">(밀린 할 일 ' + x.overdue + '건)</span>' : ''), tbl(['기한', '할 일', '담당'], x.tasks.map(function (t) { return [wd(t.date), (t.cust ? '[' + H(t.cust) + '] ' : '') + H(t.title), H(t.who)]; })));
  if (x.reqs) {
    h += sec('📨 견적', '<p style="font-size:13px;margin:0 0 8px">지난주 접수 <b>' + x.reqs.received + '</b> · 제출 <b>' + x.reqs.submitted + '</b> · 수주 <b>' + x.reqs.won + '</b> · 미수주 <b>' + x.reqs.lost + '</b> · 지금 진행 중 <b>' + x.reqs.open + '</b>건</p>' +
      tbl(['회신 기한', '거래처', '제목'], x.reqs.due.map(function (r) { return [(r.late ? '<b style="color:#E0472E">' + wd(r.date) + ' 지남</b>' : wd(r.date)), H(r.cust), H(r.title)]; })));
    if (x.contracts.length || x.docs.length) h += sec('⏰ 만료 임박 (30일)', tbl(['구분', '이름', '만료일'], x.contracts.map(function (c) { return ['계약', H(c.name), wd(c.end)]; }).concat(x.docs.map(function (c) { return ['서류', H(c.name), wd(c.end)]; }))));
  }
  h += sec('⏱ 지난주 추가근무', tbl(['이름', '야간근무', '휴일근무', '당직', '합계'], x.ot.map(function (o) { return [H(o.name), o['야간근무'] || '–', o['휴일근무'] || '–', o['당직'] || '–', '<b>' + o.total + '시간</b>']; })));
  return h + '<p style="color:#7A7265;font-size:12px;margin-top:24px">JOIL · 조일그룹 견적·실적 시스템에서 자동으로 보낸 메일이에요. 받지 않으려면 관리자에게 말씀해 주세요.</p></div>';
}
function weeklySend_(week, onlyMe) {
  var x = weekly_(week, null), staff = calStaff_(), to;
  if (onlyMe) {
    var me = staff.filter(function (s) { return s.email && (s.account === onlyMe.id || s.name === onlyMe.name); })[0];
    if (!me) throw new Error('직원 목록에서 내 이름(또는 계정)에 메일 주소를 먼저 넣으세요.');
    to = [me.email];
  } else to = staff.filter(function (s) { return s.active && s.weekly && s.email; }).map(function (s) { return s.email; });
  if (!to.length) throw new Error('"주간 요약 받기"를 체크한 직원이 없어요.');
  var subj = '[JOIL] 주간 업무 요약 ' + md_(x.week) + '~' + md_(x.weekEnd), html = weeklyHtml_(x);
  to.forEach(function (e) { MailApp.sendEmail({ to: e, subject: subj, htmlBody: html, name: 'JOIL 조일그룹' }); });
  return { sent: to.length, to: to };
}
/** 시간 트리거: 매주 월요일 아침 */
function sendWeeklySummary() { if (sbAllOn_()) return sbRunRemote_('sendWeeklySummary'); try { weeklySend_(null, null); } catch (e) { console.error(e); } }
/** 메뉴에서 실행: 메일 권한 승인 + 매주 월요일 8시 자동 발송 켜기 */
function installWeeklyTrigger() {
  MailApp.getRemainingDailyQuota();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'sendWeeklySummary') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('sendWeeklySummary').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8).inTimezone(TZ).create();
  notify_('매주 월요일 오전 8시에 주간 업무 요약 메일을 보냅니다. ("주간 요약 받기"를 체크한 직원)');
}

/* ───────────── 견적모음 ───────────── */

var QUOTE_HEADER = ['견적ID', '저장일', '아이디', '이름', '견적명', '거래처', '메모', '상태', '종류', '건수', '상차지', '하차지', '원본기록ID', '조회일', '수정일', '실적연결', '조정', '조정기록'];
var QUOTE_STATUS = ['작성', '제출', '수주', '미수주'];

function quotesSheet_() {
  var sh = cacheSheet_(SHEET_QUOTES, QUOTE_HEADER);
  if (String(sh.getRange(1, QUOTE_HEADER.length).getValue()) !== QUOTE_HEADER[QUOTE_HEADER.length - 1]) sh.getRange(1, 1, 1, QUOTE_HEADER.length).setValues([QUOTE_HEADER]).setFontWeight('bold');
  return sh;
}

function quoteRowToObj_(r) {
  return {
    id: String(r[0]), savedAt: fmt_(r[1]), userId: String(r[2]), userName: String(r[3]), name: String(r[4]), client: String(r[5]),
    memo: String(r[6]), status: String(r[7]), type: String(r[8]), count: r[9], from: String(r[10]), to: String(r[11]),
    recordId: String(r[12]), queriedAt: fmt_(r[13]), updatedAt: fmt_(r[14]), link: parseLink_(r[15]), hasAdj: !!r[16]
  };
}

function findQuote_(id) {
  var sh = quotesSheet_();
  if (!id || sh.getLastRow() < 2) return null;
  var hit = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
  if (!hit) return null;
  return { row: hit.getRow(), data: quoteRowToObj_(sh.getRange(hit.getRow(), 1, 1, QUOTE_HEADER.length).getValues()[0]) };
}

function checkQuoteFields_(f) {
  var name = String(f.name || '').trim();
  if (!name) throw new Error('견적명을 입력하세요.');
  if (name.length > 100) throw new Error('견적명은 100자 이내로 입력하세요.');
  var status = QUOTE_STATUS.indexOf(f.status) !== -1 ? f.status : '작성';
  return { name: name, client: String(f.client || '').trim().slice(0, 100), memo: String(f.memo || '').slice(0, 2000), status: status };
}

function quotesSave_(session, req) {
  var log = findLogByRecord_(String(req.recordId || ''));
  if (!log) throw new Error('저장할 조회 기록을 찾을 수 없습니다.');
  if (session.role !== 'admin' && log.id !== session.id) throw new Error('본인 조회만 저장할 수 있습니다.');
  var snap = readPacked_(SHEET_SNAP, log.recordId);
  if (!snap) throw new Error('보관 기간이 지나 저장할 수 없는 기록입니다.');
  var f = checkQuoteFields_(req);
  var id = newId_('E');
  appendPacked_(SHEET_QDATA, id, session.id, snap.meta, snap.items);
  var isBatch = snap.meta.type === '대량';
  var first = snap.items[0] || {};
  var origins = {};
  snap.items.forEach(function (it) { origins[it.origin] = true; });
  var from = isBatch ? (Object.keys(origins).length === 1 ? first.origin : '여러 상차지') : (first.result ? first.result.origin.address : first.origin);
  var to = isBatch ? '하차지 ' + snap.items.length + '곳' : (first.result ? first.result.dest.address : first.dest);
  var now = now_();
  var adj = cleanAdj_(req.adj);
  quotesSheet_().appendRow([id, now, session.id, session.name, f.name, f.client, f.memo, f.status, snap.meta.type, snap.items.length, from, to, log.recordId, log.at, now, '', adj ? JSON.stringify(adj) : '',
    JSON.stringify([{ at: now, by: session.name + ' (' + session.id + ')', note: '견적 저장' + (adj ? ' (조정 포함: ' + String(req.adjNote || '').slice(0, 200) + ')' : '') }])]);
  return { quote: findQuote_(id).data };
}

function quotesList_(session, req) {
  var sh = quotesSheet_();
  var isAdmin = session.role === 'admin';
  var q = String(req.q || '').trim();
  var out = [];
  if (sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, QUOTE_HEADER.length).getValues().forEach(function (r) {
      var o = quoteRowToObj_(r);
      if (!isAdmin && o.userId !== session.id) return;
      if (q && (o.name + ' ' + o.client + ' ' + o.memo + ' ' + o.from + ' ' + o.to + ' ' + o.userName).indexOf(q) === -1) return;
      out.push(o);
    });
  }
  return { quotes: out.reverse() };
}

function quoteAccess_(session, id) {
  var found = findQuote_(id);
  if (!found) throw new Error('견적을 찾을 수 없습니다.');
  if (session.role !== 'admin' && found.data.userId !== session.id) throw new Error('본인 견적만 볼 수 있습니다.');
  return found;
}

function quotesGet_(session, id) {
  var found = quoteAccess_(session, id);
  var data = readPacked_(SHEET_QDATA, found.data.id);
  if (!data) throw new Error('견적 데이터가 없습니다.');
  var row = quotesSheet_().getRange(found.row, 17, 1, 2).getValues()[0];
  var meta = data.meta;
  if (meta.ver) { var vs = SpreadsheetApp.getActive().getSheetByName(SHEET_VER); var vh = vs && vs.getLastRow() >= 2 && vs.getRange(2, 1, vs.getLastRow() - 1, 1).createTextFinder(meta.ver).matchEntireCell(true).findNext(); if (vh) meta.verAt = fmt_(vs.getRange(vh.getRow(), 2).getValue()); }
  return { quote: found.data, meta: meta, items: data.items, adj: parseJson_(row[0], null), adjLog: parseJson_(row[1], []) };
}

function parseLink_(v) { try { return v ? JSON.parse(String(v)) : null; } catch (e) { return null; } }

function quotesUpdate_(session, id, patch) {
  var found = quoteAccess_(session, id);
  if (patch && patch.hasOwnProperty('adj')) {
    var adj = cleanAdj_(patch.adj);
    var cell = quotesSheet_().getRange(found.row, 17);
    var s = adj ? JSON.stringify(adj) : '';
    if (s.length > CELL_LIMIT) throw new Error('조정이 너무 많아 저장할 수 없습니다.');
    cell.setValue(s);
    addAdjLog_(found.row, session, patch.adjNote || (adj ? '금액 조정' : '조정 모두 해제'));
  }
  if (patch && patch.hasOwnProperty('link')) {
    var l = patch.link;
    var clean = l ? { cust: String(l.cust || '').slice(0, 100), from: String(l.from || '').slice(0, 100), to: String(l.to || '').slice(0, 100), weight: String(l.weight || '').slice(0, 30),
      since: /^\d{4}-\d{2}$/.test(l.since) ? l.since : '', price: Number(l.price) || 0, ton: String(l.ton || '').slice(0, 20) } : null;
    if (clean && !clean.cust) throw new Error('연결할 매출처를 고르세요.');
    quotesSheet_().getRange(found.row, 16).setValue(clean ? JSON.stringify(clean) : '');
  }
  var f = checkQuoteFields_(Object.assign({}, found.data, patch || {}));
  quotesSheet_().getRange(found.row, 5, 1, 4).setValues([[f.name, f.client, f.memo, f.status]]);
  quotesSheet_().getRange(found.row, 15).setValue(now_());
  return { quote: findQuote_(id).data };
}

function quotesDelete_(session, id) {
  var found = quoteAccess_(session, id);
  var dsh = SpreadsheetApp.getActive().getSheetByName(SHEET_QDATA);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    packedRows_(SHEET_QDATA, found.data.id).sort(function (a, b) { return b - a; }).forEach(function (row) { dsh.deleteRow(row); });
    quotesSheet_().deleteRow(findQuote_(id).row);
  } finally {
    lock.releaseLock();
  }
  return {};
}

/** 공통: 주소 → 좌표 → 경로 → 계산. 한 건이 실패해도 나머지는 계속합니다. */
function quoteMany_(pairs, req, ver) {
  var s = ver ? ver.settings : getSettings_();
  var tariff = ver ? ver.tariff : tariffFor_(req.tariff, s);
  var baseTon = joilFindTon(s, req.baseTon) || joilFindTon(s, s.milkrun.baseTon) || s.tons[0];
  var tollClass = Number(baseTon.tollClass) || 1;
  var specials = req.specialsResolved || resolveSpecials_(s, req.specials, req.cust);

  var diesel = (req.dieselMode === 'manual' && Number(req.dieselPrice) > 0)
    ? { price: Number(req.dieselPrice), source: '직접 입력' }
    : dieselPrice_();

  var queries = [];
  pairs.forEach(function (p) { queries.push(p.origin, p.dest); });
  var points = geocodeMany_(queries);

  var routeReqs = [];
  pairs.forEach(function (p) {
    var o = points[p.origin], d = points[p.dest];
    if (o && !o.error && d && !d.error) routeReqs.push({ origin: o, dest: d });
  });
  var routes = routeMany_(routeReqs, tollClass);

  var items = pairs.map(function (p) {
    var o = points[p.origin], d = points[p.dest];
    if (!o || o.error) return { error: '상차지: ' + ((o && o.error) || '주소를 찾지 못했습니다') };
    if (!d || d.error) return { error: '하차지: ' + ((d && d.error) || '주소를 찾지 못했습니다') };
    var r = routes[routeKey_(o, d, tollClass)];
    if (!r || r.error) return { error: (r && r.error) || '경로를 찾지 못했습니다' };
    var result = joilComputeQuote({
      origin: o, dest: d, distanceKm: r.km, toll: r.toll, dieselPrice: diesel.price, baseTon: baseTon.name, specials: specials
    }, s, tariff);
    result.origin = o;
    result.dest = d;
    result.dieselSource = diesel.source;
    return { result: result };
  });
  return { items: items, diesel: diesel, baseTon: baseTon.name, specials: specials.map(function (x) { return x.id; }), cust: req.cust ? String(req.cust) : '', tariff: { id: tariff.id || JOIL_TARIFF_DEFAULT, name: tariff.name || '' } };
}

/* ───────────── 영구 캐시 (시트) ───────────── */
/*
 * 조회한 주소와 경로는 시트에 계속 저장해 두고 다시 씁니다. → 같은 상차지에서 전국으로 보내는 반복 견적이 빠르고
 * 카카오 호출도 줄어듭니다. 도로·요금이 바뀌었다고 생각되면 관리자 > API 키 > "캐시 비우기".
 * 빠른 조회를 위해 스크립트 캐시(6시간)를 앞에 한 겹 더 둡니다.
 */

function cacheSheet_(name, header) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** keys → { key: value } (스크립트 캐시 → 시트 순서로 찾음) */
function cacheGetMany_(prefix, sheetName, header, keys, parseRow) {
  var found = {};
  if (!keys.length) return found;
  var sc = CacheService.getScriptCache();
  var hashed = {};
  keys.forEach(function (k) { hashed[prefix + md5_(k)] = k; });
  var hits = sc.getAll(Object.keys(hashed));
  Object.keys(hits).forEach(function (hk) { found[hashed[hk]] = JSON.parse(hits[hk]); });

  var missing = keys.filter(function (k) { return !found.hasOwnProperty(k); });
  if (!missing.length) return found;
  var sh = cacheSheet_(sheetName, header);
  var last = sh.getLastRow();
  if (last < 2) return found;
  var want = {};
  missing.forEach(function (k) { want[k] = true; });
  var warm = {};
  sh.getRange(2, 1, last - 1, header.length).getValues().forEach(function (row) {
    var k = String(row[0]);
    if (want[k]) { found[k] = parseRow(row); warm[prefix + md5_(k)] = JSON.stringify(found[k]); }
  });
  if (Object.keys(warm).length) sc.putAll(warm, 21600);
  return found;
}

function cachePutMany_(prefix, sheetName, header, entries) {
  if (!entries.length) return;
  var sc = CacheService.getScriptCache();
  var warm = {};
  entries.forEach(function (e) { warm[prefix + md5_(e.key)] = JSON.stringify(e.value); });
  sc.putAll(warm, 21600);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return; // 저장 못 해도 계산 결과에는 영향 없음
  try {
    var sh = cacheSheet_(sheetName, header);
    var rows = entries.map(function (e) { return e.row; });
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, header.length).setValues(rows);
  } finally {
    lock.releaseLock();
  }
}

var GEO_HEADER = ['주소(입력)', '위도', '경도', '시도', '찾은 주소', '저장일'];
var ROUTE_HEADER = ['경로키', '거리(km)', '통행료', '저장일'];

function cacheInfo_() {
  var ss = SpreadsheetApp.getActive();
  var g = ss.getSheetByName(SHEET_GEO_CACHE), r = ss.getSheetByName(SHEET_ROUTE_CACHE);
  return { addresses: g ? Math.max(0, g.getLastRow() - 1) : 0, routes: r ? Math.max(0, r.getLastRow() - 1) : 0 };
}

function clearCache_() {
  var ss = SpreadsheetApp.getActive();
  [SHEET_GEO_CACHE, SHEET_ROUTE_CACHE].forEach(function (n) { var sh = ss.getSheetByName(n); if (sh) ss.deleteSheet(sh); });
  // 스크립트 캐시는 키를 모두 알 수 없으므로 접두어를 바꿔서 무효화
  PropertiesService.getScriptProperties().setProperty('CACHE_GEN', String(Date.now()));
  dropCalcCache_();
  return cacheInfo_();
}

function cacheGen_() {
  return PropertiesService.getScriptProperties().getProperty('CACHE_GEN') || '0';
}

/* ───────────── 카카오 API ───────────── */

function kakaoKey_() {
  var key = PropertiesService.getScriptProperties().getProperty('KAKAO_REST_KEY');
  if (!key) throw new Error('카카오 REST 키가 설정되지 않았습니다. 관리자 > API 키에서 입력하세요.');
  return key;
}

/**
 * 여러 요청을 동시에 보내고, 한도 초과(429)나 일시 오류(5xx)는 1초 쉬고 한 번 더 시도합니다.
 * 반환: [{ code, json }]
 */
function fetchAllKakao_(urls) {
  var key = kakaoKey_();
  var out = new Array(urls.length);
  var todo = urls.map(function (u, i) { return i; });
  for (var attempt = 0; attempt < 2 && todo.length; attempt++) {
    if (attempt > 0) Utilities.sleep(1200);
    var res = UrlFetchApp.fetchAll(todo.map(function (i) {
      return { url: urls[i], headers: { Authorization: 'KakaoAK ' + key }, muteHttpExceptions: true };
    }));
    var retry = [];
    res.forEach(function (r, j) {
      var i = todo[j], code = r.getResponseCode();
      if ((code === 429 || code >= 500) && attempt === 0) { retry.push(i); return; }
      var json = null;
      try { json = JSON.parse(r.getContentText()); } catch (e) { /* 무시 */ }
      out[i] = { code: code, json: json };
    });
    todo = retry;
  }
  return out;
}

function kakaoError_(code) {
  if (code === 401 || code === 403) return '카카오 키 인증 실패 (키와 사용 설정을 확인하세요)';
  if (code === 429) return '카카오 호출 한도 초과 (잠시 후 다시 시도)';
  return '카카오 API 오류 (' + code + ')';
}

/** 주소 여러 개 → { 주소: point | {error} } */
function geocodeMany_(queries) {
  var uniq = [];
  var seen = {};
  queries.forEach(function (q) { if (q && !seen[q]) { seen[q] = true; uniq.push(q); } });
  var prefix = 'G' + cacheGen_() + '_';
  var found = cacheGetMany_(prefix, SHEET_GEO_CACHE, GEO_HEADER, uniq, function (row) {
    return { lat: Number(row[1]), lng: Number(row[2]), sido: String(row[3]), address: String(row[4]) };
  });
  var missing = uniq.filter(function (q) { return !found[q]; });
  if (!missing.length) return found;

  // 1차: 주소 검색
  var res = fetchAllKakao_(missing.map(function (q) {
    return 'https://dapi.kakao.com/v2/local/search/address.json?size=1&query=' + encodeURIComponent(q);
  }));
  var needKeyword = [];
  res.forEach(function (r, i) {
    var q = missing[i];
    if (r.code !== 200) { found[q] = { error: kakaoError_(r.code) }; return; }
    var doc = r.json.documents && r.json.documents[0];
    if (!doc) { needKeyword.push(q); return; }
    var region = doc.address || doc.road_address || {};
    found[q] = { lat: Number(doc.y), lng: Number(doc.x), sido: region.region_1depth_name || firstToken_(doc.address_name), address: doc.address_name };
  });

  // 2차: 주소로 안 나오면 장소(키워드) 검색 — 예) "쿠팡 평택1센터"
  if (needKeyword.length) {
    fetchAllKakao_(needKeyword.map(function (q) {
      return 'https://dapi.kakao.com/v2/local/search/keyword.json?size=1&query=' + encodeURIComponent(q);
    })).forEach(function (r, i) {
      var q = needKeyword[i];
      if (r.code !== 200) { found[q] = { error: kakaoError_(r.code) }; return; }
      var doc = r.json.documents && r.json.documents[0];
      if (!doc) { found[q] = { error: '주소를 찾지 못했습니다 ("' + q + '")' }; return; }
      found[q] = {
        lat: Number(doc.y), lng: Number(doc.x), sido: firstToken_(doc.address_name),
        address: doc.address_name + (doc.place_name ? ' (' + doc.place_name + ')' : '')
      };
    });
  }

  var today = now_();
  cachePutMany_(prefix, SHEET_GEO_CACHE, GEO_HEADER, missing.filter(function (q) { return found[q] && !found[q].error; }).map(function (q) {
    var p = found[q];
    return { key: q, value: p, row: [q, p.lat, p.lng, p.sido, p.address, today] };
  }));
  return found;
}

function routeKey_(o, d, tollClass) {
  return o.lng.toFixed(6) + ',' + o.lat.toFixed(6) + '>' + d.lng.toFixed(6) + ',' + d.lat.toFixed(6) + '#' + tollClass;
}

/** 경로 여러 개 → { 경로키: { km, toll } | {error} }  (기준 톤수 차종으로 1번씩만 조회) */
function routeMany_(list, tollClass) {
  var keys = [], byKey = {};
  list.forEach(function (x) {
    var k = routeKey_(x.origin, x.dest, tollClass);
    if (!byKey[k]) { byKey[k] = x; keys.push(k); }
  });
  var prefix = 'R' + cacheGen_() + '_';
  var found = cacheGetMany_(prefix, SHEET_ROUTE_CACHE, ROUTE_HEADER, keys, function (row) {
    return { km: Number(row[1]), toll: Number(row[2]) };
  });
  var missing = keys.filter(function (k) { return !found[k]; });
  if (!missing.length) return found;

  var res = fetchAllKakao_(missing.map(function (k) {
    var x = byKey[k];
    return 'https://apis-navi.kakaomobility.com/v1/directions?summary=true&priority=RECOMMEND&car_fuel=DIESEL&car_type=' + tollClass +
      '&origin=' + x.origin.lng + ',' + x.origin.lat + '&destination=' + x.dest.lng + ',' + x.dest.lat;
  }));
  var fresh = [];
  var today = now_();
  res.forEach(function (r, i) {
    var k = missing[i];
    if (r.code !== 200) { found[k] = { error: kakaoError_(r.code) }; return; }
    var route = r.json && r.json.routes && r.json.routes[0];
    if (!route || route.result_code !== 0) { found[k] = { error: '경로 없음: ' + ((route && route.result_msg) || '알 수 없음') }; return; }
    var v = { km: route.summary.distance / 1000, toll: (route.summary.fare && route.summary.fare.toll) || 0 };
    found[k] = v;
    fresh.push({ key: k, value: v, row: [k, v.km, v.toll, today] });
  });
  cachePutMany_(prefix, SHEET_ROUTE_CACHE, ROUTE_HEADER, fresh);
  return found;
}

function testKakao_() {
  var p = geocodeMany_(['서울특별시 중구 세종대로 110'])['서울특별시 중구 세종대로 110'];
  if (p.error) throw new Error(p.error);
  return { message: '카카오 연결 정상: ' + p.address };
}

/* ───────────── 매출매입 분석 ───────────── */
/*
 * 사업자 × 월 단위로 저장합니다. (같은 사업자·월을 다시 올리면 덮어씀)
 * 화면에서 엑셀을 읽어 JSON → gzip → base64 로 보내고, 서버는 그 문자열을 4.5만 자씩 잘라 시트에 보관.
 * 분석은 권한이 있는 사람의 브라우저에서 이뤄지고, 서버는 저장·전달·권한 확인만 합니다.
 *  분석목록: 키 | 사업자 | 월 | 건수 | 매출합 | 매입합 | 파일명 | 업로드일시 | 업로더
 *  분석데이터: 키 | 순번 | 데이터조각
 *  매출처설정: 원본 매출처 | 표시 이름 | 숨김
 */

var SHEET_AN_INDEX = '분석목록';
var SHEET_AN_DATA = '분석데이터';
var SHEET_AN_MAP = '매출처설정';
var SHEET_AN_LOG = '분석접속기록';
var AN_INDEX_HEADER = ['키', '사업자', '월', '건수', '매출합', '매입합', '파일명', '업로드일시', '업로더'];
var AN_DATA_HEADER = ['키', '순번', '데이터'];
var AN_MAP_HEADER = ['원본 매출처', '표시 이름', '숨김'];
var AN_BUSINESSES = ['조일물류', '명일로지스', '조일로지스'];
var AN_LOAD_MAX = 12; // 한 번 요청에 보내는 사업자·월 묶음 수

function anKey_(biz, month) { return biz + '|' + month; }

function analysisIndex_(session) {
  var idx = cacheSheet_(SHEET_AN_INDEX, AN_INDEX_HEADER);
  var list = idx.getLastRow() < 2 ? [] : idx.getRange(2, 1, idx.getLastRow() - 1, AN_INDEX_HEADER.length).getValues().map(function (r) {
    var kp = String(r[0]).split('|'); // 시트가 월을 날짜로 바꾸므로 키에서 꺼냄
    return { key: String(r[0]), biz: kp[0], month: kp[1], count: Number(r[3]), sales: Number(r[4]), buys: Number(r[5]), fileName: String(r[6]), uploadedAt: fmt_(r[7]), uploader: String(r[8]) };
  });
  var map = cacheSheet_(SHEET_AN_MAP, AN_MAP_HEADER);
  var mapping = map.getLastRow() < 2 ? [] : map.getRange(2, 1, map.getLastRow() - 1, 3).getValues().map(function (r) {
    return { raw: String(r[0]), display: String(r[1] || ''), hidden: r[2] === 'Y' || r[2] === true };
  });
  var log = cacheSheet_(SHEET_AN_LOG, ['일시', '아이디', '이름', '데이터 묶음 수']);
  log.appendRow([now_(), session.id, session.name, list.length]);
  return { index: list, mapping: mapping, businesses: AN_BUSINESSES, rules: analysisRules_(), notes: notesList_() };
}

/** 압축된 데이터 문자열을 그대로 돌려줌 (풀기는 브라우저에서) */
function analysisLoad_(keys) {
  keys = (keys || []).map(String).slice(0, AN_LOAD_MAX);
  var sh = cacheSheet_(SHEET_AN_DATA, AN_DATA_HEADER);
  var out = {};
  if (!keys.length || sh.getLastRow() < 2) return { data: out };
  var want = {};
  keys.forEach(function (k) { want[k] = []; });
  // 키 열만 먼저 읽어서 필요한 줄만 골라 읽음
  var keyCol = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  var rowsByKey = {};
  keyCol.forEach(function (r, i) { if (want[r[0]]) (rowsByKey[r[0]] = rowsByKey[r[0]] || []).push(i + 2); });
  Object.keys(rowsByKey).forEach(function (k) {
    var rows = rowsByKey[k];
    var first = rows[0], last = rows[rows.length - 1];
    var vals = sh.getRange(first, 1, last - first + 1, 3).getValues();
    var parts = vals.filter(function (v) { return v[0] === k; }).sort(function (a, b) { return a[1] - b[1]; });
    out[k] = parts.map(function (v) { return String(v[2]); }).join('');
  });
  return { data: out };
}

function analysisUpload_(session, req) {
  var biz = String(req.biz || '');
  var month = String(req.month || '');
  if (AN_BUSINESSES.indexOf(biz) === -1) throw new Error('사업자를 선택하세요.');
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('월 형식이 올바르지 않습니다: ' + month);
  var data = String(req.data || '');
  if (!data) throw new Error('데이터가 비어 있습니다.');

  // 서버에서 한 번 풀어서 건수·합계를 직접 확인 (화면이 보낸 숫자를 그대로 믿지 않음)
  var rows = JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(data), 'application/x-gzip')).getDataAsString('UTF-8'));
  if (!Array.isArray(rows) || !rows.length) throw new Error('행이 없습니다.');
  var sales = 0, buys = 0;
  rows.forEach(function (r) {
    if (String(r[0]).slice(0, 7) !== month) throw new Error('다른 달 행이 섞여 있습니다: ' + r[0]);
    sales += Number(r[5]) || 0; buys += Number(r[6]) || 0;
  });
  if (req.count != null && Number(req.count) !== rows.length) throw new Error('건수가 맞지 않습니다. 다시 시도하세요.');

  var key = anKey_(biz, month);
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    removeAnalysisRows_(key);
    var sh = cacheSheet_(SHEET_AN_DATA, AN_DATA_HEADER);
    var parts = [];
    for (var i = 0; i < data.length; i += CELL_LIMIT) parts.push([key, parts.length + 1, data.slice(i, i + CELL_LIMIT)]);
    sh.getRange(sh.getLastRow() + 1, 1, parts.length, 3).setValues(parts);
    cacheSheet_(SHEET_AN_INDEX, AN_INDEX_HEADER).appendRow([key, biz, "'" + month, rows.length, sales, buys, String(req.fileName || '').slice(0, 200), now_(), session.name + ' (' + session.id + ')']);
  } finally {
    lock.releaseLock();
  }
  return { key: key, count: rows.length, sales: sales, buys: buys };
}

function removeAnalysisRows_(key) {
  [[SHEET_AN_DATA, AN_DATA_HEADER], [SHEET_AN_INDEX, AN_INDEX_HEADER]].forEach(function (s) {
    var sh = cacheSheet_(s[0], s[1]);
    if (sh.getLastRow() < 2) return;
    var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(key).matchEntireCell(true).findAll()
      .map(function (rg) { return rg.getRow(); }).sort(function (a, b) { return b - a; });
    // 이어진 줄은 한 번에 지움
    var i = 0;
    while (i < rows.length) {
      var end = rows[i], start = end;
      while (i + 1 < rows.length && rows[i + 1] === start - 1) { i++; start = rows[i]; }
      sh.deleteRows(start, end - start + 1);
      i++;
    }
  });
}

function analysisDelete_(key) {
  key = String(key || '');
  if (!key) throw new Error('삭제할 데이터를 선택하세요.');
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { removeAnalysisRows_(key); } finally { lock.releaseLock(); }
  return {};
}

function analysisSaveMap_(map) {
  if (!Array.isArray(map)) throw new Error('매출처 설정 형식이 올바르지 않습니다.');
  var rows = map.filter(function (m) { return m && String(m.raw || '') !== ''; }).map(function (m) {
    return [String(m.raw), String(m.display || '').trim().slice(0, 100), m.hidden ? 'Y' : ''];
  });
  var sh = cacheSheet_(SHEET_AN_MAP, AN_MAP_HEADER);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 3).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, 3).setValues(rows);
  return { count: rows.length };
}

/* 제외·분류 규칙: 원본은 그대로 두고 보여줄 때만 적용 (스크립트 속성에 JSON) */
var AN_RULE_FIELDS = ['any', 'cust', 'from', 'to', 'weight', 'car', 'driver', 'etc', 'note'];
function analysisRules_() {
  var raw = PropertiesService.getScriptProperties().getProperty('AN_RULES');
  return raw ? JSON.parse(raw) : [];
}
function analysisSaveRules_(rules) {
  if (!Array.isArray(rules)) throw new Error('규칙 형식이 올바르지 않습니다.');
  if (rules.length > 200) throw new Error('규칙은 200개까지 만들 수 있습니다.');
  var clean = rules.map(function (r) {
    var word = String(r.word || '').trim();
    if (!word) throw new Error('단어가 비어 있는 규칙이 있습니다.');
    if (AN_RULE_FIELDS.indexOf(r.field) === -1) throw new Error('칸 선택이 올바르지 않습니다.');
    var action = r.action === 'class' ? 'class' : 'exclude';
    var cat = String(r.cat || '').trim().slice(0, 30);
    if (action === 'class' && !cat) throw new Error('분류 규칙은 분류 이름이 필요합니다: ' + word);
    return {
      on: r.on !== false, field: r.field, mode: ['eq', 'contains', 'starts'].indexOf(r.mode) !== -1 ? r.mode : 'contains',
      word: word.slice(0, 100), biz: AN_BUSINESSES.indexOf(r.biz) !== -1 ? r.biz : '', action: action, cat: action === 'class' ? cat : '',
      memo: String(r.memo || '').slice(0, 200)
    };
  });
  PropertiesService.getScriptProperties().setProperty('AN_RULES', JSON.stringify(clean));
  return { rules: clean };
}

function analysisAccessLog_(limit) {
  var sh = cacheSheet_(SHEET_AN_LOG, ['일시', '아이디', '이름', '데이터 묶음 수']);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var n = Math.min(limit, last - 1);
  return sh.getRange(last - n + 1, 1, n, 4).getValues().reverse().map(function (r) { return { at: fmt_(r[0]), id: r[1], name: r[2], n: r[3] }; });
}

/* ───────────── 서류함 (구글 드라이브) ───────────── */
/*
 * 파일은 대리님 드라이브의 비공개 폴더 "조일그룹 서류함"에, 목록(이름·분류·유효기간 등)은 서류목록 시트에 둡니다.
 * 보기·다운로드·올리기·삭제: 견적 권한자 (누가 올리고 지웠는지 기록)
 * 처음 한 번: 시트 메뉴 조일그룹 시스템 → 서류함 준비 (드라이브 권한 승인)
 */

var SHEET_DOCS = '서류목록';
var DOCS_HEADER = ['파일ID', '사업자', '분류', '서류명', '파일명', '형식', '크기', '발급일', '만료일', '메모', '올린사람', '올린일시', '수정일시'];
var DOC_MAX_BYTES = 20 * 1024 * 1024;

function docsFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('DOCS_FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* 지워졌으면 새로 */ } }
  var folder = DriveApp.createFolder('조일그룹 서류함');
  props.setProperty('DOCS_FOLDER', folder.getId());
  return folder;
}

/** 시트 메뉴에서 한 번: 폴더 만들고 드라이브 권한 승인 */
function setupDocs() {
  var f = docsFolder_();
  cacheSheet_(SHEET_DOCS, DOCS_HEADER);
  notify_('서류함을 준비했습니다. 드라이브 폴더: ' + f.getName());
}

function docRowToObj_(r) {
  return {
    id: String(r[0]), biz: String(r[1]), cat: String(r[2]), name: String(r[3]), fileName: String(r[4]), mime: String(r[5]), size: Number(r[6]) || 0,
    issued: textDate_(r[7]), expires: textDate_(r[8]), memo: String(r[9] || ''), by: String(r[10] || ''), at: fmt_(r[11]), updated: fmt_(r[12])
  };
}
function textDate_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v || '').replace(/^'/, ''); }

function docsList_() {
  var sh = cacheSheet_(SHEET_DOCS, DOCS_HEADER);
  if (sh.getLastRow() < 2) return { docs: [] };
  return { docs: sh.getRange(2, 1, sh.getLastRow() - 1, DOCS_HEADER.length).getValues().filter(function (r) { return r[0]; }).map(docRowToObj_) };
}

function findDoc_(id) {
  var sh = cacheSheet_(SHEET_DOCS, DOCS_HEADER);
  if (!id || sh.getLastRow() < 2) return null;
  var hit = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
  return hit ? { row: hit.getRow(), data: docRowToObj_(sh.getRange(hit.getRow(), 1, 1, DOCS_HEADER.length).getValues()[0]) } : null;
}

function checkDocMeta_(m) {
  var name = String(m.name || '').trim();
  if (!name) throw new Error('서류명을 입력하세요.');
  var d = function (v) { v = String(v || '').trim(); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('날짜 형식은 YYYY-MM-DD 입니다: ' + v); return v; };
  return { name: name.slice(0, 100), biz: String(m.biz || '').slice(0, 30), cat: String(m.cat || '기타').slice(0, 30), issued: d(m.issued), expires: d(m.expires), memo: String(m.memo || '').slice(0, 500) };
}

function docsUpload_(session, req) {
  var m = checkDocMeta_(req);
  var bytes = Utilities.base64Decode(String(req.data || ''));
  if (!bytes.length) throw new Error('파일이 비어 있습니다.');
  if (bytes.length > DOC_MAX_BYTES) throw new Error('파일은 20MB까지 올릴 수 있습니다.');
  var fileName = String(req.fileName || m.name).replace(/[\\/:*?"<>|]/g, '_').slice(0, 150);
  var mime = String(req.mime || 'application/octet-stream');
  var file = docsFolder_().createFile(Utilities.newBlob(bytes, mime, fileName));
  var now = now_();
  cacheSheet_(SHEET_DOCS, DOCS_HEADER).appendRow([file.getId(), m.biz, m.cat, m.name, fileName, mime, bytes.length, "'" + m.issued, "'" + m.expires, m.memo, session.name + ' (' + session.id + ')', now, now]);
  return { doc: findDoc_(file.getId()).data };
}

function docsUpdate_(session, id, patch) {
  var found = findDoc_(id);
  if (!found) throw new Error('서류를 찾을 수 없습니다.');
  var m = checkDocMeta_(Object.assign({}, found.data, patch || {}));
  var sh = cacheSheet_(SHEET_DOCS, DOCS_HEADER);
  sh.getRange(found.row, 2, 1, 3).setValues([[m.biz, m.cat, m.name]]);
  sh.getRange(found.row, 8, 1, 3).setValues([["'" + m.issued, "'" + m.expires, m.memo]]);
  sh.getRange(found.row, 13).setValue(now_() + ' · ' + session.name);
  return { doc: findDoc_(id).data };
}

function docsGet_(id) {
  var found = findDoc_(id);
  if (!found) throw new Error('서류를 찾을 수 없습니다.');
  var blob = DriveApp.getFileById(found.data.id).getBlob();
  return { doc: found.data, data: Utilities.base64Encode(blob.getBytes()) };
}

/** 여러 서류를 ZIP 하나로 (입찰 서류 묶음 등) */
function docsZip_(ids) {
  ids = (ids || []).slice(0, 50);
  if (!ids.length) throw new Error('서류를 고르세요.');
  var used = {};
  var blobs = ids.map(function (id) {
    var found = findDoc_(id);
    if (!found) return null;
    var b = DriveApp.getFileById(found.data.id).getBlob();
    var ext = (found.data.fileName.match(/\.[^.]+$/) || [''])[0];
    var base = ((found.data.biz ? found.data.biz + '_' : '') + found.data.name).replace(/[\\/:*?"<>|]/g, '_'), nm = base + ext, k = 2;
    while (used[nm]) nm = base + '(' + (k++) + ')' + ext;
    used[nm] = true;
    return b.setName(nm);
  }).filter(Boolean);
  var zip = Utilities.zip(blobs, '서류.zip');
  return { data: Utilities.base64Encode(zip.getBytes()) };
}

function docsDelete_(session, id) {
  var found = findDoc_(id);
  if (!found) throw new Error('서류를 찾을 수 없습니다.');
  try { DriveApp.getFileById(found.data.id).setTrashed(true); } catch (e) { /* 이미 없음 */ }
  cacheSheet_(SHEET_DOCS, DOCS_HEADER).deleteRow(found.row);
  Logger.log('서류 삭제: ' + found.data.name + ' by ' + session.id);
  return {};
}

/* ───────────── 회사 정보 (견적서 양식) ───────────── */

var COMPANY_FIELDS = ['name', 'ceo', 'bizNo', 'addr', 'tel', 'fax', 'email', 'manager', 'bank'];
function companies_() {
  var raw = PropertiesService.getScriptProperties().getProperty('COMPANIES');
  var list = raw ? JSON.parse(raw) : {};
  // 직인 이미지는 크기가 커서 시트에
  var sh = SpreadsheetApp.getActive().getSheetByName('회사직인');
  if (sh && sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) { if (list[r[0]]) list[r[0]].stamp = String(r[1] || ''); });
  return list;
}
function saveCompanies_(companies) {
  if (!companies || typeof companies !== 'object') throw new Error('회사 정보 형식이 올바르지 않습니다.');
  var meta = {}, stamps = [];
  AN_BUSINESSES.forEach(function (biz) {
    var c = companies[biz] || {};
    meta[biz] = {};
    COMPANY_FIELDS.forEach(function (k) { meta[biz][k] = String(c[k] || '').slice(0, 200); });
    var stamp = String(c.stamp || '');
    if (stamp && (!/^data:image\/(png|jpeg|webp);base64,/.test(stamp) || stamp.length > CELL_LIMIT)) throw new Error(biz + ' 직인 이미지가 너무 크거나 형식이 맞지 않습니다.');
    stamps.push([biz, stamp]);
  });
  PropertiesService.getScriptProperties().setProperty('COMPANIES', JSON.stringify(meta));
  var sh = cacheSheet_('회사직인', ['사업자', '직인(이미지)']);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).clearContent();
  sh.getRange(2, 1, stamps.length, 2).setValues(stamps);
  return { companies: companies_() };
}

/* ───────────── 주소 자동완성 ───────────── */

/** 지금까지 조회된 주소(입력한 그대로) — 최근 것부터 최대 3000개 */
function addrList_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SHEET_GEO_CACHE);
  if (!sh || sh.getLastRow() < 2) return { list: [] };
  var n = sh.getLastRow() - 1, start = Math.max(2, sh.getLastRow() - 2999);
  var vals = sh.getRange(start, 1, sh.getLastRow() - start + 1, 5).getValues().reverse();
  var seen = {}, out = [];
  vals.forEach(function (r) { var q = String(r[0]); if (q && !seen[q]) { seen[q] = true; out.push([q, String(r[4] || '')]); } });
  return { list: out, total: n };
}

/* ───────────── 물류 정보 (유가 · 뉴스 · 날씨) ─────────────
 * 로그인한 사람 누구나 볼 수 있음 (회사 기밀 아님)
 * 뉴스: 구글 뉴스 RSS를 키워드별로 모아 제외 단어로 거름 · 30분 캐시
 * 날씨: Open-Meteo (키 없음) · 도별 대표 지점 · 1시간 캐시
 */

var NEWS_DEFAULT = {
  include: ['화물연대', '화물 파업', '안전운임', '화물차 운송', '물류 업계', '운송업계', '경유 가격', '고속도로 통행료', '항만 파업', '컨테이너 운임', '국토부 화물', '택배 노조'],
  exclude: ['교통사고', '추돌', '음주운전', '사망사고', '부고', '인사'],
  watch: ['쿠팡', 'CJ대한통운', '한진', '롯데글로벌로지스']
};
var WEATHER_REGIONS = [
  { name: '경기도', city: '수원', lat: 37.26, lon: 127.03 },
  { name: '충청도', city: '대전', lat: 36.35, lon: 127.38 },
  { name: '전라도', city: '광주', lat: 35.16, lon: 126.85 },
  { name: '강원도', city: '강릉', lat: 37.75, lon: 128.88 },
  { name: '경상도', city: '대구', lat: 35.87, lon: 128.60 }
];

function newsRules_() {
  var raw = PropertiesService.getScriptProperties().getProperty('NEWS_RULES');
  var r = raw ? JSON.parse(raw) : {};
  return { include: r.include || NEWS_DEFAULT.include, exclude: r.exclude || NEWS_DEFAULT.exclude, watch: r.watch || NEWS_DEFAULT.watch, blockSources: r.blockSources || [] };
}
function saveNewsRules_(rules) {
  var clean = function (list) {
    var seen = {};
    return (list || []).map(function (w) { return String(w || '').trim().slice(0, 40); }).filter(function (w) { if (!w || seen[w]) return false; seen[w] = true; return true; }).slice(0, 40);
  };
  var r = { include: clean(rules && rules.include), exclude: clean(rules && rules.exclude), watch: clean(rules && rules.watch), blockSources: clean(rules && rules.blockSources) };
  if (!r.include.length && !r.watch.length) throw new Error('모을 키워드를 하나 이상 넣으세요.');
  PropertiesService.getScriptProperties().setProperty('NEWS_RULES', JSON.stringify(r));
  CacheService.getScriptCache().remove('NEWS');
  return { rules: r };
}

function xmlText_(s) {
  return String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
}
function parseRss_(xml, keyword, kind) {
  var out = [], m, re = /<item>([\s\S]*?)<\/item>/g;
  while ((m = re.exec(xml))) {
    var it = m[1], g = function (tag) { var x = new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>').exec(it); return x ? xmlText_(x[1]) : ''; };
    var title = g('title'), source = g('source');
    var su = /<source[^>]*url="([^"]*)"/.exec(it), host = '';
    if (su) { var hm = /^https?:\/\/([^\/:?#]+)/i.exec(su[1]); host = hm ? hm[1].toLowerCase() : ''; }
    if (source && title.slice(-(source.length + 3)) === ' - ' + source) title = title.slice(0, -(source.length + 3));
    var t = Date.parse(g('pubDate'));
    out.push({ title: title, link: g('link'), source: source, host: host, at: isNaN(t) ? 0 : t, kw: keyword, kind: kind });
  }
  return out;
}

/** 국내 기사만: 제목에 한글이 있고, 언론사가 국내(한글 이름 · .kr 주소 · 국내 방송사) */
var KR_MEDIA = ['KBS', 'MBC', 'SBS', 'YTN', 'JTBC', 'MBN', 'TV조선', 'TV CHOSUN', 'KTV', 'OBS', 'EBS', 'TBS', 'CBS', 'BBS', 'ZDNet Korea', 'ZDNET Korea', 'iMBC', 'Newsis', 'News1', 'NEWSIS', 'KMIB', 'SBS Biz', 'MTN', 'Edaily', 'inews24', 'etnews', 'thebell', 'Bloter', 'Ajunews', 'Hankyung', 'Chosunbiz', 'JoongAng', 'Dong-A'];
var KR_HOSTS = ['chosun.com', 'donga.com', 'hankyung.com', 'mk.co.kr', 'newsis.com', 'news1.kr', 'yna.co.kr', 'yonhapnewstv.co.kr', 'kbs.co.kr', 'imbc.com', 'sbs.co.kr', 'ytn.co.kr', 'jtbc.co.kr', 'joins.com', 'joongang.co.kr', 'hani.co.kr', 'khan.co.kr', 'hankookilbo.com', 'segye.com', 'kmib.co.kr', 'munhwa.com', 'seoul.co.kr', 'sedaily.com', 'edaily.co.kr', 'asiae.co.kr', 'mt.co.kr', 'heraldcorp.com', 'fnnews.com', 'etnews.com', 'dt.co.kr', 'inews24.com', 'zdnet.co.kr', 'nocutnews.co.kr', 'ohmynews.com', 'pressian.com', 'ajunews.com', 'newspim.com', 'businesspost.co.kr', 'mbn.co.kr', 'tvchosun.com', 'klnews.co.kr', 'cargonews.co.kr', 'ksg.co.kr', 'bloter.net', 'thebell.co.kr', 'wowtv.co.kr', 'sbsbiz.co.kr', 'biz.chosun.com', 'news.naver.com', 'n.news.naver.com', 'v.daum.net'];
function isDomesticNews_(n) {
  var hangul = /[\uAC00-\uD7A3]/;
  if (!hangul.test(n.title || '')) return false;
  var src = String(n.source || ''), host = String(n.host || '');
  if (hangul.test(src)) return true;
  if (/\.kr$/.test(host)) return true;
  if (KR_HOSTS.some(function (h) { return host === h || host.slice(-(h.length + 1)) === '.' + h; })) return true;
  return KR_MEDIA.some(function (m) { return src.toLowerCase().indexOf(m.toLowerCase()) !== -1; });
}

function news_(force) {
  var cache = CacheService.getScriptCache();
  if (!force) { var hit = cache.get('NEWS'); if (hit) return JSON.parse(hit); }
  var rules = newsRules_();
  var qs = rules.include.map(function (k) { return [k, 'topic']; }).concat(rules.watch.map(function (k) { return [k, 'watch']; }));
  var reqs = qs.map(function (q) {
    return { url: 'https://news.google.com/rss/search?q=' + encodeURIComponent('"' + q[0] + '" when:7d') + '&hl=ko&gl=KR&ceid=KR:ko', muteHttpExceptions: true };
  });
  var res = [];
  for (var i = 0; i < reqs.length; i += 20) res = res.concat(UrlFetchApp.fetchAll(reqs.slice(i, i + 20)));
  var byTitle = {}, failed = 0, foreign = 0;
  res.forEach(function (r, i) {
    if (r.getResponseCode() !== 200) { failed++; return; }
    parseRss_(r.getContentText(), qs[i][0], qs[i][1]).forEach(function (n) {
      var key = n.title.replace(/[\s"'“”‘’\[\]…·,.]/g, '').slice(0, 40);
      if (!key) return;
      var prev = byTitle[key];
      if (prev) { if (prev.kws.indexOf(n.kw) === -1) prev.kws.push(n.kw); if (n.kind === 'watch') prev.watch = true; return; }
      if (!isDomesticNews_(n)) { foreign++; return; }
      byTitle[key] = { title: n.title, link: n.link, source: n.source, at: n.at, kws: [n.kw], watch: n.kind === 'watch' };
    });
  });
  var ex = rules.exclude, blocked = rules.blockSources || [];
  var since = Date.now() - 7 * 86400000;
  var list = Object.keys(byTitle).map(function (k) { return byTitle[k]; }).filter(function (n) {
    if (n.at && n.at < since) return false;
    if (blocked.some(function (b) { return n.source === b || (n.source || '').indexOf(b) !== -1; })) return false;
    return !ex.some(function (w) { return n.title.indexOf(w) !== -1; });
  }).sort(function (a, b) { return b.at - a.at; }).slice(0, 120);
  var out = { items: list, at: now_(), failed: failed, foreign: foreign, keywords: rules };
  var s = JSON.stringify(out);
  while (s.length > 95000 && out.items.length > 10) { out.items = out.items.slice(0, Math.floor(out.items.length * 0.8)); s = JSON.stringify(out); }
  try { cache.put('NEWS', s, 1800); } catch (e) { /* 캐시 생략 */ }
  return out;
}

/* ───────────── 주식 시세 (네이버 금융, 1분 캐시) ─────────────
 * 비공식 주소라 바뀌면 오류 문구가 화면에 그대로 나옴 → 여기만 고치면 됨 */
var STOCK_UA = { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://m.stock.naver.com/' };
var STOCK_CUR = { USD: '$', JPY: '¥', CNY: '¥', HKD: 'HK$', EUR: '€', GBP: '£' };
function stockNum_(v) { var n = Number(String(v == null ? '' : v).replace(/[,%\s+]/g, '')); return isFinite(n) ? n : null; }
/** 국내: 6자리 숫자 · 해외: 네이버 로이터 코드 (예: AAPL.O, TSLA.O, 7203.T) */
function stockForeign_(code) { return !/^\d{6}$/.test(code); }
function stockCodeOk_(code) { return /^\d{6}$/.test(code) || /^[A-Za-z0-9][A-Za-z0-9.\-]{0,19}$/.test(code); }
function stockParse_(code, json) {
  var d = (json && json.datas || [])[0];
  if (!d) throw new Error('시세 형식이 바뀌었어요');
  var dir = d.compareToPreviousPrice && d.compareToPreviousPrice.name || '';
  var diff = stockNum_(d.compareToPreviousClosePrice), rate = stockNum_(d.fluctuationsRatio);
  if (diff != null && /FALL|LOWER/.test(dir) && diff > 0) diff = -diff;
  if (rate != null && /FALL|LOWER/.test(dir) && rate > 0) rate = -rate;
  var foreign = stockForeign_(code), cur = foreign ? String(d.currencyType && d.currencyType.code || 'USD') : 'KRW';
  return { code: code, name: String(d.stockName || d.stockNameEng || code), foreign: foreign, cur: cur, sym: foreign ? (STOCK_CUR[cur] || cur + ' ') : '',
    price: stockNum_(d.closePrice), diff: diff, rate: rate, open: stockNum_(d.openPrice), high: stockNum_(d.highPrice), low: stockNum_(d.lowPrice),
    volume: stockNum_(d.accumulatedTradingVolume), market: String(d.marketStatus || ''), at: String(d.localTradedAt || '') };
}
/** 내가 고른 종목만 (최대 5) */
function stockQuotes_(codes) {
  var keys = (codes || []).map(function (c) { return String(c).trim(); }).filter(stockCodeOk_).slice(0, 5);
  var cache = CacheService.getScriptCache(), hit = keys.length ? cache.getAll(keys.map(function (k) { return 'STK_' + k; })) : {}, out = {}, need = [];
  keys.forEach(function (k) { var v = hit['STK_' + k]; if (v) out[k] = JSON.parse(v); else need.push(k); });
  if (need.length) {
    var res = UrlFetchApp.fetchAll(need.map(function (k) { return { url: 'https://polling.finance.naver.com/api/realtime/' + (stockForeign_(k) ? 'worldstock/stock/' : 'domestic/stock/') + encodeURIComponent(k), headers: STOCK_UA, muteHttpExceptions: true }; })), put = {};
    res.forEach(function (r, i) {
      var k = need[i];
      try {
        if (r.getResponseCode() !== 200) throw new Error('응답 ' + r.getResponseCode());
        out[k] = stockParse_(k, JSON.parse(r.getContentText())); put['STK_' + k] = JSON.stringify(out[k]);
      } catch (e) { out[k] = { code: k, name: k, foreign: stockForeign_(k), error: e.message }; }
    });
    if (Object.keys(put).length) cache.putAll(put, 60);
  }
  return { quotes: keys.map(function (k) { return out[k]; }), at: now_() };
}
/** 국내·해외 종목 찾기 */
function stockSearch_(q) {
  q = String(q || '').trim(); if (!q) return { items: [] };
  if (/^\d{6}$/.test(q)) { var one = stockQuotes_([q]).quotes[0]; return { items: one && !one.error ? [{ code: q, name: one.name, market: '', ticker: q }] : [] }; }
  var key = 'STKQ2_' + encodeURIComponent(q).slice(0, 200), cache = CacheService.getScriptCache(), hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var r = UrlFetchApp.fetch('https://ac.stock.naver.com/ac?q=' + encodeURIComponent(q) + '&target=stock', { headers: STOCK_UA, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('종목 검색 응답 ' + r.getResponseCode());
  var j = JSON.parse(r.getContentText()), items = (j.items || []).map(function (x) {
    var kor = (x.nationCode || 'KOR') === 'KOR', code = kor ? String(x.code || '') : String(x.reutersCode || x.code || '');
    if (kor && !/^\d{6}$/.test(code)) return null;
    if (!kor && !stockCodeOk_(code)) return null;
    return { code: code, name: String(x.name || code), ticker: String(x.code || code), market: String(x.typeName || x.typeCode || '') + (kor ? '' : ' · ' + String(x.nationName || x.nationCode || '해외')), foreign: !kor };
  }).filter(Boolean).slice(0, 12);
  var out = { items: items }; cache.put(key, JSON.stringify(out), 86400); return out;
}
/** 최근 3개월 일별 종가 */
function stockChart_(code) {
  code = String(code || '').trim(); if (!stockCodeOk_(code)) throw new Error('종목 코드를 확인하세요.');
  var key = 'STKC_' + code, cache = CacheService.getScriptCache(), hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var pts = [];
  if (!stockForeign_(code)) {
    var r = UrlFetchApp.fetch('https://fchart.stock.naver.com/sise.nhn?symbol=' + code + '&timeframe=day&count=70&requestType=0', { headers: STOCK_UA, muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error('차트 응답 ' + r.getResponseCode());
    var re = /data="([^"]+)"/g, m;
    while ((m = re.exec(r.getContentText()))) { var f = m[1].split('|'); if (f.length >= 5) pts.push({ d: f[0].slice(0, 4) + '-' + f[0].slice(4, 6) + '-' + f[0].slice(6, 8), c: Number(f[4]) }); }
  } else {
    var end = new Date(), start = new Date(end.getTime() - 100 * 86400000), fmt = function (d) { return Utilities.formatDate(d, 'UTC', 'yyyyMMdd') + '0000'; };
    var r2 = UrlFetchApp.fetch('https://api.stock.naver.com/chart/foreign/item/' + encodeURIComponent(code) + '/day?startDateTime=' + fmt(start) + '&endDateTime=' + fmt(end), { headers: STOCK_UA, muteHttpExceptions: true });
    if (r2.getResponseCode() !== 200) throw new Error('차트 응답 ' + r2.getResponseCode());
    var j = JSON.parse(r2.getContentText()), arr = Array.isArray(j) ? j : (j.priceInfos || []);
    arr.forEach(function (x) { var d = String(x.localDate || x.localTradedAt || '').replace(/\D/g, '').slice(0, 8), c = stockNum_(x.closePrice); if (d.length === 8 && c != null) pts.push({ d: d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8), c: c }); });
    pts = pts.slice(-70);
  }
  var out = { code: code, points: pts }; cache.put(key, JSON.stringify(out), 1800); return out;
}

function weather_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('WEATHER'); if (hit) return JSON.parse(hit);
  var R = WEATHER_REGIONS;
  var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + R.map(function (r) { return r.lat; }).join(',') + '&longitude=' + R.map(function (r) { return r.lon; }).join(',') +
    '&current=temperature_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,snowfall_sum,wind_speed_10m_max&timezone=Asia%2FSeoul&forecast_days=3';
  var r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('날씨 정보를 받지 못했습니다. 잠시 후 다시 시도하세요.');
  var data = JSON.parse(r.getContentText());
  if (!Array.isArray(data)) data = [data];
  var out = { at: now_(), regions: R.map(function (reg, i) {
    var d = data[i] || {}, dl = d.daily || {}, cur = d.current || {};
    return {
      name: reg.name, city: reg.city,
      now: { temp: cur.temperature_2m, code: cur.weather_code, wind: cur.wind_speed_10m },
      days: (dl.time || []).map(function (t, k) {
        return { date: t, code: dl.weather_code[k], max: dl.temperature_2m_max[k], min: dl.temperature_2m_min[k], pop: dl.precipitation_probability_max[k], rain: dl.precipitation_sum[k], snow: dl.snowfall_sum[k], wind: dl.wind_speed_10m_max[k] };
      })
    };
  }) };
  try { cache.put('WEATHER', JSON.stringify(out), 3600); } catch (e) { /* 캐시 생략 */ }
  return out;
}

/** 유가 상세: 기록 전체 + 견적에 쓰는 오늘 경유가 */
function dieselAll_() {
  var h = dieselHistoryMap_(), dates = Object.keys(h).sort();
  return { now: dieselPrice_(), rows: dates.map(function (d) { return [d, h[d].price]; }) };
}

/* ───────────── 경유가 (오피넷) ───────────── */
/*
 * 하루 한 번(아침 7시) 오피넷 "최근 7일 전국 평균 경유가"를 받아 유가기록 시트에 쌓습니다.
 * 빠진 날이 있어도 7일치를 받으니 자동으로 메워지고, 견적 계산은 이 기록을 씁니다 (계산할 때마다 오피넷을 부르지 않음).
 *  유가기록: 날짜(텍스트) | 경유(원/L) | 출처 | 기록시각
 * 처음 한 번: Apps Script 편집기에서 installDieselTrigger 실행 (또는 시트 메뉴 조일그룹 시스템 → 유가 자동 기록 켜기)
 */

var SHEET_DIESEL = '유가기록';
var DIESEL_HEADER = ['날짜', '경유(원/L)', '출처', '기록시각'];

function dieselSheet_() { return cacheSheet_(SHEET_DIESEL, DIESEL_HEADER); }

/** { 'YYYY-MM-DD': {price, source} } */
function dieselHistoryMap_() {
  var sh = dieselSheet_(), out = {};
  if (sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues().forEach(function (r) {
    var d = r[0] instanceof Date ? Utilities.formatDate(r[0], TZ, 'yyyy-MM-dd') : String(r[0]).replace(/^'/, '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number(r[1]) > 0) out[d] = { price: Number(r[1]), source: String(r[2] || '') };
  });
  return out;
}

/** 여러 날짜를 한 번에 넣거나 고침 (같은 날짜는 덮어씀) */
function upsertDiesel_(entries) {
  if (!entries.length) return 0;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = dieselSheet_();
    var rowOf = {};
    if (sh.getLastRow() >= 2) {
      sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().forEach(function (r, i) {
        var d = r[0] instanceof Date ? Utilities.formatDate(r[0], TZ, 'yyyy-MM-dd') : String(r[0]).replace(/^'/, '');
        rowOf[d] = i + 2;
      });
    }
    var now = now_(), add = [];
    entries.forEach(function (e) {
      var row = ["'" + e.date, Math.round(e.price * 100) / 100, e.source, now];
      if (rowOf[e.date]) sh.getRange(rowOf[e.date], 1, 1, 4).setValues([row]);
      else add.push(row);
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, 4).setValues(add);
    // 날짜순 정렬 (텍스트 날짜라 그대로 정렬됨)
    if (sh.getLastRow() > 2) sh.getRange(2, 1, sh.getLastRow() - 1, 4).sort(1);
    CacheService.getScriptCache().remove('DIESEL_TODAY');
    return entries.length;
  } finally {
    lock.releaseLock();
  }
}

/** 오피넷 최근 7일 전국 평균 경유가 → 기록 (트리거가 매일 호출) */
function recordDieselDaily() {
  if (sbAllOn_()) return sbRunRemote_('recordDieselDaily'); // 전체 전환 뒤: 자료가 Supabase 에 있어서 거기서 돌려요
  var key = PropertiesService.getScriptProperties().getProperty('OPINET_KEY');
  if (!key) throw new Error('오피넷 키가 없습니다. 관리자 > API 키에서 입력하세요.');
  var res = UrlFetchApp.fetch('https://www.opinet.co.kr/api/avgRecentPrice.do?out=json&prodcd=D047&code=' + encodeURIComponent(key), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('오피넷 응답 오류 (' + res.getResponseCode() + ')');
  var oils = (JSON.parse(res.getContentText()).RESULT || {}).OIL || [];
  var entries = oils.filter(function (o) { return !o.PRODCD || o.PRODCD === 'D047'; }).map(function (o) {
    var d = String(o.DATE || o.TRADE_DT || '');
    return { date: d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8), price: Number(o.PRICE), source: '오피넷 전국평균' };
  }).filter(function (e) { return /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.price > 0; });
  if (!entries.length) throw new Error('오피넷에서 받은 경유가가 없습니다.');
  upsertDiesel_(entries);
  PropertiesService.getScriptProperties().setProperty('DIESEL_LAST_FETCH', Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'));
  return entries.length;
}

/** 매일 아침 7시 자동 기록 켜기 (처음 한 번 편집기에서 실행) */
function installDieselTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'recordDieselDaily') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('recordDieselDaily').timeBased().everyDays(1).atHour(7).inTimezone(TZ).create();
  var n = 0;
  try { n = recordDieselDaily(); } catch (e) { notify_('자동 기록은 켰지만 지금 조회는 실패했습니다: ' + e.message); return; }
  notify_('유가 자동 기록을 켰습니다. 매일 아침 7시에 기록돼요. (방금 최근 ' + n + '일치를 받았습니다)');
}

function dieselTriggerOn_() {
  try {
    return ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'recordDieselDaily'; });
  } catch (e) { return null; } // 권한 승인 전
}

function dieselStatus_() {
  var h = dieselHistoryMap_(), dates = Object.keys(h).sort();
  return {
    count: dates.length, first: dates[0] || '', last: dates[dates.length - 1] || '',
    lastPrice: dates.length ? h[dates[dates.length - 1]].price : null,
    triggerOn: dieselTriggerOn_(), hasKey: !!PropertiesService.getScriptProperties().getProperty('OPINET_KEY')
  };
}

function dieselHistory_() {
  var h = dieselHistoryMap_();
  return { rows: Object.keys(h).sort().map(function (d) { return [d, h[d].price, h[d].source]; }), status: dieselStatus_() };
}

/** 홈 화면용: 오늘 견적에 쓰는 경유가 + 최근 n일 기록 */
function dieselRecent_(n) {
  var h = dieselHistoryMap_(), dates = Object.keys(h).sort().slice(-n);
  return { now: dieselPrice_(), rows: dates.map(function (d) { return [d, h[d].price]; }) };
}

/** 오피넷 사이트에서 내려받은 과거 유가 엑셀을 화면에서 읽어 보낸 것 */
function dieselImport_(rows) {
  var entries = (rows || []).map(function (r) { return { date: String(r[0]), price: Number(r[1]), source: '엑셀 가져오기' }; })
    .filter(function (e) { return /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.price > 0 && e.price < 10000; });
  if (!entries.length) throw new Error('가져올 날짜·경유가가 없습니다.');
  return { count: upsertDiesel_(entries), status: dieselStatus_() };
}

/**
 * 견적 계산에 쓸 경유가
 * - 자동: 기록 중 가장 최근 날짜 값. 오늘 기록이 없으면 하루 한 번만 오피넷에서 받아 옴.
 * - 직접: 관리자 기본값
 */
function dieselPrice_() {
  var s = getSettings_();
  var manual = { price: Number(s.fuel.manualPrice) || 0, source: '관리자 기본값' };
  if (s.fuel.mode !== 'auto') return manual;
  var cache = CacheService.getScriptCache();
  var hit = cache.get('DIESEL_TODAY');
  if (hit) return JSON.parse(hit);

  var props = PropertiesService.getScriptProperties();
  var today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  if (props.getProperty('OPINET_KEY') && props.getProperty('DIESEL_LAST_FETCH') !== today) {
    try { recordDieselDaily(); } catch (e) { props.setProperty('DIESEL_LAST_FETCH', today); /* 오늘은 다시 시도하지 않음 */ }
  }
  var h = dieselHistoryMap_(), dates = Object.keys(h).sort();
  if (!dates.length) { manual.source = '관리자 기본값 (유가 기록 없음)'; return manual; }
  var d = dates[dates.length - 1];
  var out = { price: Math.round(h[d].price), source: (h[d].source || '오피넷') + ' (' + d + ')' };
  cache.put('DIESEL_TODAY', JSON.stringify(out), 60 * 60);
  return out;
}

/* ───────────── 도구 ───────────── */

function hash_(pw, salt) {
  var h = String(salt) + ':' + String(pw);
  for (var i = 0; i < HASH_ROUNDS; i++) {
    h = toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + String(salt), Utilities.Charset.UTF_8));
  }
  return h;
}

function md5_(s) {
  return toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8));
}

function toHex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function randomPassword_() {
  var chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var out = '';
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid());
  for (var i = 0; i < 10; i++) out += chars.charAt((bytes[i] & 0xff) % chars.length);
  return out + '7';
}

function firstToken_(s) { return String(s || '').split(' ')[0]; }
function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }
function fmt_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd HH:mm') : String(v || ''); }

/* ───────────── 차량 위치 (Supabase · 서버 이전 1단계) ─────────────
   기사 폰 Traccar 앱 → Supabase 함수 'track' 이 위치 저장(supabase/ 폴더) → 여기서 서비스 키로 읽어 화면에 줘요.
   서비스 키는 스크립트 속성 SB_KEY 에만(관리자 화면에서 입력, 화면으로 돌려보내지 않음). Supabase 표는 RLS 로 브라우저에서 못 읽어요. */
var TRACK_COLS = 'id,plate,device_id,driver_name,driver_phone,affiliation,company,ton,body_type,memo,active,last_time,last_lat,last_lng,last_speed,last_battery,last_received,stay_since,track_mode';

function sb_(method, path, body, prefer) {
  var p = PropertiesService.getScriptProperties(), url = p.getProperty('SB_URL'), key = p.getProperty('SB_KEY');
  if (!url || !key) throw new Error('차량 위치 서버(Supabase)가 아직 연결되지 않았어요. 관리자 화면 → 외부 키에서 Supabase 주소와 서비스 키를 넣어 주세요.');
  var h = { apikey: key };
  if (/^eyJ/.test(key)) h.Authorization = 'Bearer ' + key; // 예전 형식(JWT) 키만 Authorization 도 필요
  if (prefer) h.Prefer = prefer;
  var o = { method: method, headers: h, muteHttpExceptions: true };
  if (body != null) { o.contentType = 'application/json'; o.payload = JSON.stringify(body); }
  var res = UrlFetchApp.fetch(url.replace(/\/+$/, '') + '/rest/v1/' + path, o), code = res.getResponseCode(), txt = res.getContentText();
  if (code >= 300) {
    if (code === 409 || /duplicate key/.test(txt)) throw new Error('같은 차량번호나 기기 ID가 이미 등록돼 있어요.');
    if (code === 401 || code === 403) throw new Error('Supabase 서비스 키가 맞지 않아요. 관리자 화면에서 다시 넣어 주세요.');
    throw new Error('차량 위치 서버 오류 (' + code + ')');
  }
  return txt ? JSON.parse(txt) : null;
}
/** 기기 ID 비교용 (받는 함수 norm 과 같게): 띄어쓰기·하이픈 빼고 대문자 */
function trackNorm_(s) { return String(s || '').replace(/[\s-]/g, '').toUpperCase(); }

/** 기사 앱에 넣을 서버 주소(비밀 키 포함) — 6시간 기억 */
function trackAppUrl_() {
  var c = CacheService.getScriptCache(), hit = c.get('TRACK_APPURL');
  if (hit) return hit;
  var k = sb_('get', 'app_settings?key=eq.track_key&select=value'), base = String(PropertiesService.getScriptProperties().getProperty('SB_URL')).replace(/\/+$/, '');
  var u = k && k[0] ? base + '/functions/v1/track/' + k[0].value : '';
  if (u) c.put('TRACK_APPURL', u, 21600);
  return u;
}

function trackList_() {
  var today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  return { vehicles: sb_('get', 'vehicles?select=' + TRACK_COLS + '&order=plate'), appUrl: trackAppUrl_(), now: new Date().toISOString(), today: today,
    links: sb_('get', 'track_links?date=gte.' + today + '&select=token,vehicle_id,date,started_at,ended_at&order=created_at') || [] };
}

/** 용차 위치 링크 만들기 (앱 없이 문자 링크로 그날 하루) — 차량번호로 찾고 없으면 '용차'로 등록. 기사 이름·연락처는 넣었을 때만 바꿈(용차는 날마다 바뀜) */
function trackLinkMake_(session, req) {
  var plate = String(req.plate || '').trim().slice(0, 30), date = String(req.date || Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'));
  if (!plate) throw new Error('차량번호를 넣어 주세요.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd')) throw new Error('오늘이나 이후 날짜를 골라 주세요.');
  var v = (sb_('get', 'vehicles?plate=eq.' + encodeURIComponent(plate) + '&select=id') || [])[0], patch = { active: true, updated_at: new Date().toISOString() };
  ['driver_name', 'driver_phone', 'company'].forEach(function (k) { var x = String(req[k] == null ? '' : req[k]).trim().slice(0, 60); if (x) patch[k] = x; });
  if (v) sb_('patch', 'vehicles?id=eq.' + v.id, patch);
  else v = sb_('post', 'vehicles', Object.assign({ plate: plate, device_id: trackNorm_(plate).slice(0, 60), affiliation: '용차' }, patch), 'return=representation')[0];
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  sb_('post', 'track_links', { token: token, vehicle_id: v.id, date: date, created_by: String(session.name || session.id || '') });
  var out = trackList_(); out.token = token; return out;
}

function trackLinkEnd_(token) {
  if (!/^[a-f0-9]{24,64}$/.test(String(token || ''))) throw new Error('링크를 다시 골라 주세요.');
  sb_('patch', 'track_links?token=eq.' + token + '&ended_at=is.null', { ended_at: new Date().toISOString() });
  return trackList_();
}

/** 하루(한국 시간) 경로 */
function trackRoute_(id, date) {
  if (!/^\d+$/.test(String(id)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('차량과 날짜를 확인해 주세요.');
  var from = new Date(date + 'T00:00:00+09:00'), to = new Date(from.getTime() + 864e5);
  var rows = sb_('get', 'positions?vehicle_id=eq.' + id + '&fix_time=gte.' + encodeURIComponent(from.toISOString()) + '&fix_time=lt.' + encodeURIComponent(to.toISOString()) + '&select=fix_time,lat,lng,speed,battery&order=fix_time&limit=5000');
  return { points: (rows || []).map(function (r) { return { t: r.fix_time, lat: r.lat, lng: r.lng, speed: r.speed, battery: r.battery }; }) };
}

/** 차량 등록·수정 */
function trackSave_(v) {
  var str = function (x, n) { return String(x == null ? '' : x).trim().slice(0, n || 100); };
  var row = { plate: str(v.plate, 30), device_id: trackNorm_(v.device_id || v.plate).slice(0, 60), driver_name: str(v.driver_name, 40), driver_phone: str(v.driver_phone, 30),
    affiliation: str(v.affiliation, 10), company: str(v.company, 60), ton: str(v.ton, 20), body_type: str(v.body_type, 30), memo: str(v.memo, 500), active: v.active !== false, updated_at: new Date().toISOString() };
  if (v.track_mode != null) row.track_mode = v.track_mode === 'work' ? 'work' : 'always'; // 배차 출발~도착만 (022)
  if (!row.plate) throw new Error('차량번호를 넣어 주세요.');
  if (['', '지입', '직영', '용차'].indexOf(row.affiliation) === -1) throw new Error('소속은 지입·직영·용차 중 하나예요.');
  var id = String(v.id || '');
  if (id && !/^\d+$/.test(id)) throw new Error('차량을 다시 골라 주세요.');
  var r = id ? sb_('patch', 'vehicles?id=eq.' + id, row, 'return=representation') : sb_('post', 'vehicles', row, 'return=representation');
  if (!r || !r.length) throw new Error('차량을 찾지 못했어요. 새로고침해 주세요.');
  return trackList_();
}

/** 차량 지우기 (관리자만) — 그 차의 위치 기록·용차 링크도 같이 지워져요(DB 연결 삭제) */
function trackDelete_(session, id) {
  if (session.role !== 'admin') throw new Error('차량 지우기는 관리자만 할 수 있어요.');
  if (!/^\d+$/.test(String(id || ''))) throw new Error('차량을 다시 골라 주세요.');
  sb_('delete', 'vehicles?id=eq.' + id);
  return trackList_();
}

/** 관리자: Supabase 주소·서비스 키 저장 (키는 돌려보내지 않음) — 저장 전에 한 번 읽어 보고 틀리면 되돌림 */
function trackKeysSave_(url, key) {
  var p = PropertiesService.getScriptProperties(), old = { u: p.getProperty('SB_URL'), k: p.getProperty('SB_KEY') };
  url = String(url || '').trim() || old.u; key = String(key || '').trim() || old.k;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(String(url))) throw new Error('Supabase 주소는 https://○○○.supabase.co 형식이에요.');
  if (!key) throw new Error('서비스 키를 넣어 주세요.');
  p.setProperty('SB_URL', url.replace(/\/+$/, '')); p.setProperty('SB_KEY', key);
  CacheService.getScriptCache().remove('TRACK_APPURL');
  try { sb_('get', 'vehicles?select=id&limit=1'); }
  catch (e) { if (old.u) p.setProperty('SB_URL', old.u); else p.deleteProperty('SB_URL'); if (old.k) p.setProperty('SB_KEY', old.k); else p.deleteProperty('SB_KEY'); throw e; }
  return { keys: keyStatus_() };
}

/* ───────────── 서버 이전 (Supabase) 준비 도구 ─────────────
   docs/서버이전.md 참고. 전환 전까지는 구글 시트가 원본이에요. 여기 있는 건 모두 관리자가 눌러야만 움직여요.
   - 시험 복사(admin.sbCopy): 시트를 조각으로 읽어 Supabase joil 표로 (처음 조각에서 그 표를 비워서 여러 번 눌러도 중복 없음)
   - 비교(admin.sbCompare): 같은 달의 업체·날짜별 오더 수·호차 수, 업체별 번들·금액 합계를 양쪽에서 계산해 다른 곳만
   - 무료 자동 백업(sbBackupNightly): 전환 뒤 Supabase → 구글 시트(별도 파일)로 매일 밤 복사 · 켜기 전엔 안 돌아요
   - int.*: Supabase 서버가 사진 파일(드라이브)·주소 좌표(카카오)를 구글 쪽에 맡길 때 (비밀값 SB_GAS_SECRET 확인)
   - SB_AUTH = '1' 이면 Supabase 로그인 토큰도 받아요(견적·일정처럼 아직 안 옮긴 메뉴용) — 전환할 때 켜요 */
function sbRpc_(name, args) { return sb_('post', 'rpc/' + name, args || {}); }
function sbT_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd HH:mm:ss') : dispTxt_(v); }
function sbN_(v) { return v === '' || v == null || isNaN(Number(v)) ? null : Number(v); }
function sbYN_(v) { return v === true || String(v) === 'Y' ? 'Y' : 'N'; }
function sbGasSecret_() { var p = PropertiesService.getScriptProperties(), s = p.getProperty('SB_GAS_SECRET'); if (!s) { s = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); p.setProperty('SB_GAS_SECRET', s); } return s; }
/** 옮기는 순서: [표 이름, 시트 이름, 헤더, 줄 → 표 칸] */
function sbPlan_() {
  return [
    ['accounts', SHEET_USERS, USER_COLS, function (r) { return { id: String(r[0]), name: sbT_(r[1]), role: sbT_(r[2]), status: sbT_(r[3]), pw_hash: String(r[4]), salt: String(r[5]), must_change: sbYN_(r[6]), created_at: sbT_(r[7]), last_login: sbT_(r[8]), perms: r[9] === '' || r[9] == null ? null : String(r[9]), disp_tabs: sbT_(r[10]) }; }],
    ['disp_orders', SHEET_DISP_ORD, DISP_ORD_HEADER, function (r, row) { return { id: String(r[0]), cust: String(r[1]), date: textDate_(r[2]), key: String(r[3]), data: parseJson_(r[4], {}) || {}, truck: r[5] === '' ? null : Number(r[5]), seq: Number(r[6]) || 0, by_name: sbT_(r[7]), at: sbT_(r[8]), note_in: sbT_(r[9]), note_drv: sbT_(r[10]), sheet_row: row }; }],
    ['disp_trucks', SHEET_DISP_TRK, DISP_TRK_HEADER, function (r, row) { return { cust: String(r[0]), date: textDate_(r[1]), no: Number(r[2]) || 0, car: sbT_(r[3]), driver: sbT_(r[4]), phone: sbT_(r[5]), time: sbT_(r[6]), ton: sbT_(r[7]), memo: sbT_(r[8]), by_name: sbT_(r[9]), at: sbT_(r[10]), token: String(r[11] || ''), status: sbT_(r[12]), ret_cost: Number(r[13]) || 0, wait: Number(r[14]) || 0, support: Number(r[15]) || 0, join_tk: sbT_(r[16]), rev: sbN_(r[17]), cost: sbN_(r[18]), src: sbT_(r[19]), sheet_row: row }; }],
    ['receipts', SHEET_RECEIPTS, RECEIPT_HEADER, function (r) { return { id: String(r[0]), cust: String(r[1]), date: textDate_(r[2]), no: Number(r[3]) || 0, fc: sbT_(r[4]), file_id: String(r[5]), at: sbT_(r[6]), size: Number(r[7]) || 0 }; }],
    ['drivers', SHEET_DRIVERS, DRIVER_HEADER, function (r) { return { id: String(r[0]), car: sbT_(r[1]), driver: sbT_(r[2]), phone: sbT_(r[3]), ton: sbT_(r[4]), memo: sbT_(r[5]), pin: sbYN_(r[6]), n: Number(r[7]) || 0, last: textDate_(r[8]), by_name: sbT_(r[9]), at: sbT_(r[10]), birth: sbT_(r[11]), org: sbT_(r[12]), black: sbT_(r[13]) }; }],
    ['loading_places', SHEET_LOADING, LOADING_HEADER, function (r) { return { id: String(r[0]), name: sbT_(r[1]), addr: sbT_(r[2]), time: sbT_(r[3]), contact: sbT_(r[4]), memo: sbT_(r[5]), by_name: sbT_(r[6]), at: sbT_(r[7]), rate_from: sbT_(r[8]), cust: sbT_(r[9]), manager: sbT_(r[10]) }; }],
    ['place_photos', SHEET_PLACE_PHOTOS, PLACE_PHOTO_HEADER, function (r) { return { id: String(r[0]), place_id: String(r[1]), file_id: String(r[2]), cap: sbT_(r[3]), by_name: sbT_(r[4]), at: sbT_(r[5]) }; }],
    ['dest_book', SHEET_DESTBOOK, DESTBOOK_HEADER, function (r) { return { kind: sbT_(r[0]), code: sbT_(r[1]), name: sbT_(r[2]), addr: sbT_(r[3]), by_name: sbT_(r[4]), at: sbT_(r[5]), cust: sbT_(r[6]), manager: sbT_(r[7]), tel: sbT_(r[8]), hours: sbT_(r[9]), rate_to: sbT_(r[10]), memo: sbT_(r[11]) }; }],
    ['disp_rates', SHEET_DISP_RATES2, DISP_RATE2_HEADER, function (r) { return { cust: sbT_(r[0]), from: sbT_(r[1]), to: sbT_(r[2]), ton: sbT_(r[3]), price: Number(r[4]) || 0, start: textDate_(r[5]), memo: sbT_(r[6]), dist: sbN_(r[7]), by_name: sbT_(r[8]), at: sbT_(r[9]) }; }],
    ['center_map', SHEET_DISP_MAP, DISP_MAP_HEADER, function (r) { return { fc: String(r[0]), dest: sbT_(r[1]), by_name: sbT_(r[2]), at: sbT_(r[3]) }; }],
    ['center_notes', SHEET_DISP_CN, DISP_CN_HEADER, function (r) { return { cust: String(r[0]), fc: sbT_(r[1]), note: sbT_(r[2]), ptn: sbYN_(r[3]), drv: sbYN_(r[4]), lock: sbYN_(r[5]), by_name: sbT_(r[6]), at: sbT_(r[7]) }; }]
  ];
}
var SB_CHUNK = 1500;
/** 시험 복사 한 조각: 화면이 { step, from } 을 받아 done 이 될 때까지 다시 불러요 (Apps Script 한 번 실행 6분 제한 때문에 나눠요) */
function sbCopy_(req) {
  var plan = sbPlan_(), step = Math.max(0, Number(req.step) || 0), from = Math.max(0, Number(req.from) || 0), t0 = Date.now();
  if (step === 0 && from === 0) { // 처음: 새 서버가 사진·좌표를 맡길 주소와 비밀값 · 단가표는 세로형으로 먼저 옮겨 둠
    try { sbRpc_('joil_prop_set', { p_key: 'GAS_URL', p_value: ScriptApp.getService().getUrl() }); } catch (e) { throw new Error('Supabase 연결 확인: ' + e.message + ' (supabase/migrations 006까지 적용됐는지 확인)'); }
    sbRpc_('joil_prop_set', { p_key: 'GAS_SECRET', p_value: sbGasSecret_() });
    dispRatesMigrate_();
  }
  if (step >= plan.length) { sbCopyProps_(); return { done: true, counts: sbRpc_('joil_counts') }; }
  var job = plan[step], sh = SpreadsheetApp.getActive().getSheetByName(job[1]), last = sh ? sh.getLastRow() : 0, rows = [], n = 0;
  while (true) {
    var cnt = Math.min(SB_CHUNK, last - 1 - from);
    var vals = cnt > 0 ? sh.getRange(from + 2, 1, cnt, job[2].length).getValues() : [];
    rows = []; vals.forEach(function (r, i) { if (r[0] !== '' || (job[0] === 'dest_book' && (r[1] !== '' || r[2] !== ''))) rows.push(job[3](r, from + i + 2)); });
    sbRpc_('joil_copy', { p_table: job[0], p_rows: rows, p_reset: from === 0 }); n += rows.length;
    from += Math.max(cnt, 0);
    if (cnt <= 0 || from >= last - 1) return { step: step + 1, from: 0, table: job[0], copied: n, done: false };
    if (Date.now() - t0 > 200000) return { step: step, from: from, table: job[0], copied: n, done: false }; // 실행 시간 넉넉히 남기고 다음 조각
  }
}
/** 스크립트 속성에 있던 배차 값 → 표: 탭·월별 단가·차도리 코드·바뀐 시각·예전 꼭 가야 하는 센터 + 화면 공개 설정 */
function sbCopyProps_() {
  var all = PropertiesService.getScriptProperties().getProperties(), tabs = [], prices = [], codes = [], stamps = [], props = [{ key: 'PUBLIC_SETTINGS', value: JSON.stringify(publicSettings_()) }];
  Object.keys(all).forEach(function (k) {
    var v = all[k], m;
    if (k.indexOf('DISP_TABS_') === 0) tabs.push({ cust: k.slice(10), tabs: parseJson_(v, []) });
    else if (k.indexOf('DISP_PRICE_') === 0) prices.push({ cust: k.slice(11), prices: parseJson_(v, {}) });
    else if (k.indexOf('DISP_CODES_') === 0) codes.push({ cust: k.slice(11), codes: parseJson_(v, {}) });
    else if ((m = k.match(/^DST\|(.*)\|(\d{4}-\d{2}-\d{2})$/))) stamps.push({ cust: m[1], date: m[2], stamp: Number(v) || 0 });
    else if (k.indexOf('DISP_MUST_') === 0 || k === 'DISP_RATES_V2') props.push({ key: k, value: v });
  });
  [['disp_tabs', tabs], ['disp_prices', prices], ['disp_codes', codes], ['disp_stamps', stamps], ['props', props]].forEach(function (x) { sbRpc_('joil_copy', { p_table: x[0], p_rows: x[1], p_reset: true }); });
}
/** 비교: 시트 쪽 요약 (Supabase joil_summary 와 같은 계산) */
function sbSummary_(ym) {
  var inM = function (c, d) { return String(d).slice(0, 7) === ym; }, o = { orders: {}, trucks: {}, bundle: {}, money: {} };
  headerSheet_(SHEET_DISP_ORD, DISP_ORD_HEADER); dispTrkSheet_();
  rowsWhere_(SHEET_DISP_ORD, DISP_ORD_HEADER, 1, 2, inM).forEach(function (r) {
    var c = String(r[1]), d = textDate_(r[2]); if (d.slice(0, 7) !== ym) return; o.orders[c + '|' + d] = (o.orders[c + '|' + d] || 0) + 1;
    var b = String((parseJson_(r[4], {}) || {}).bundle || ''); if (/패키지/.test(b)) return;
    o.bundle[c] = Math.round(((o.bundle[c] || 0) + (Number(b.replace(/[^0-9.]/g, '')) || 0)) * 100) / 100;
  });
  rowsWhere_(SHEET_DISP_TRK, DISP_TRK_HEADER, 0, 1, inM).forEach(function (r) {
    var c = String(r[0]), d = textDate_(r[1]); if (d.slice(0, 7) !== ym) return; o.trucks[c + '|' + d] = (o.trucks[c + '|' + d] || 0) + 1;
    var m = o.money[c] || (o.money[c] = { rev: 0, cost: 0, ret: 0, wait: 0, support: 0 });
    m.rev += Number(r[17]) || 0; m.cost += Number(r[18]) || 0; m.ret += Number(r[13]) || 0; m.wait += Number(r[14]) || 0; m.support += Number(r[15]) || 0;
  });
  return o;
}
function sbCompare_(req) {
  var ym = String(req.ym || ''); if (!/^\d{4}-\d{2}$/.test(ym)) throw new Error('월을 확인하세요.');
  var a = sbSummary_(ym), b = sbRpc_('joil_summary', { p_ym: ym }) || {}, diffs = [];
  ['orders', 'trucks', 'bundle'].forEach(function (k) {
    var x = a[k] || {}, y = b[k] || {}, keys = Object.keys(x).concat(Object.keys(y).filter(function (q) { return !(q in x); })).sort();
    keys.forEach(function (q) { var u = Number(x[q]) || 0, v = Number(y[q]) || 0; if (Math.abs(u - v) > 0.001) diffs.push({ what: { orders: '오더 수', trucks: '호차 수', bundle: '번들 합계' }[k], key: q, sheet: u, sb: v }); });
  });
  var mk = Object.keys(a.money).concat(Object.keys(b.money || {}).filter(function (q) { return !(q in a.money); })).sort();
  mk.forEach(function (c) { ['rev', 'cost', 'ret', 'wait', 'support'].forEach(function (f) { var u = Number((a.money[c] || {})[f]) || 0, v = Number(((b.money || {})[c] || {})[f]) || 0; if (u !== v) diffs.push({ what: { rev: '매출 직접 입력 합계', cost: '실제 매입 합계', ret: '회차비 합계', wait: '대기료 합계', support: '운송료지원 합계' }[f], key: c, sheet: u, sb: v }); }); });
  var cnt = function (s) { var n = 0; Object.keys(s.orders || {}).forEach(function (k) { n += Number(s.orders[k]) || 0; }); return n; }, cntT = function (s) { var n = 0; Object.keys(s.trucks || {}).forEach(function (k) { n += Number(s.trucks[k]) || 0; }); return n; };
  return { ym: ym, same: !diffs.length, diffs: diffs.slice(0, 300), total: { sheet: { orders: cnt(a), trucks: cntT(a) }, sb: { orders: cnt(b), trucks: cntT(b) } } };
}
/** Supabase 서버가 맡기는 일 (비밀값으로만) */
function sbInternal_(req) {
  var s = PropertiesService.getScriptProperties().getProperty('SB_GAS_SECRET');
  if (!s || String(req.secret || '') !== s) throw new Error('권한이 없어요.');
  switch (String(req.action)) {
    case 'int.fileGet': return { data: Utilities.base64Encode(DriveApp.getFileById(String(req.fileId)).getBlob().getBytes()) };
    case 'int.filePut': var bytes = Utilities.base64Decode(String(req.data || '')); if (!bytes.length) throw new Error('사진이 비어 있어요.'); if (bytes.length > 6 * 1024 * 1024) throw new Error('사진이 너무 커요.');
      var f = (req.folder === 'place' ? placePhotoFolder_() : receiptFolder_()).createFile(Utilities.newBlob(bytes, 'image/jpeg', String(req.name || 'photo.jpg').slice(0, 200))); return { fileId: f.getId(), size: bytes.length };
    case 'int.fileTrash': try { DriveApp.getFileById(String(req.fileId)).setTrashed(true); } catch (e) { /* 이미 없음 */ } return {};
    case 'int.geo': return { coords: dispGeo_(req.addrs) };
    case 'int.drive': return { result: sbDrive_(req.op, req.arg || {}) };
  }
  throw new Error('알 수 없는 요청입니다: ' + req.action);
}
/** SB_AUTH 가 켜져 있으면 Supabase 로그인 토큰으로 계정 확인 (5분 캐시) */
function sbWho_(token) {
  var p = PropertiesService.getScriptProperties(); if (p.getProperty('SB_AUTH') !== '1' || !/^[0-9a-f-]{60,80}$/.test(String(token))) return null;
  var cache = CacheService.getScriptCache(), ck = 'SBW_' + toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(token), Utilities.Charset.UTF_8)).slice(0, 40), hit = cache.get(ck);
  var u = hit ? JSON.parse(hit) : sbRpc_('joil_whoami', { p_token: String(token) });
  if (!u || !u.id) return null;
  if (!hit) cache.put(ck, JSON.stringify(u), 300);
  if (!u.active) throw new Error('사용이 중지된 계정입니다.');
  return { id: String(u.id), name: String(u.name), role: String(u.role), mustChange: !!u.mustChange, perms: permsOf_(u.role, u.perms == null ? '' : u.perms), dispTabs: tabsOf_(u.tabs) };
}
/* 무료 자동 백업: Supabase joil 표 → 별도 구글 시트 파일 '조일 Supabase 백업' (표마다 시트 하나, 매일 밤 통째로 다시 씀) */
var SB_BACKUP_TABLES = ['accounts', 'disp_orders', 'disp_trucks', 'receipts', 'drivers', 'loading_places', 'place_photos', 'dest_book', 'disp_rates', 'center_map', 'center_notes', 'disp_tabs', 'disp_prices', 'disp_codes', 'disp_stamps', 'props'];
function sbBackupFile_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('SB_BACKUP_FILE');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { /* 새로 */ } }
  var ss = SpreadsheetApp.create('조일 Supabase 백업'); p.setProperty('SB_BACKUP_FILE', ss.getId()); return ss;
}
function sbBackupNightly() {
  var ss = sbBackupFile_(), out = {}, t0 = Date.now();
  SB_BACKUP_TABLES.forEach(function (t) {
    var rows = [], off = 0; while (true) { var part = sbRpc_('joil_dump', { p_table: t, p_offset: off, p_limit: 5000 }) || []; rows = rows.concat(part); off += part.length; if (part.length < 5000) break; }
    var cols = rows.length ? Object.keys(rows[0]) : ['(빈 표)'], sh = ss.getSheetByName(t) || ss.insertSheet(t);
    var vals = [cols].concat(rows.map(function (r) { return cols.map(function (c) { var v = r[c]; return v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'string' ? "'" + v : v; }); }));
    sh.clearContents(); sh.getRange(1, 1, vals.length, cols.length).setValues(vals); out[t] = rows.length;
  });
  // 전체 전환 뒤: 나머지 메뉴 시트도 (시트 이름 앞에 '시트_')
  (sbRpc_('joil_sheet_list') || []).forEach(function (m) {
    if (Date.now() - t0 > 300000) return; // 6분 실행 한도 전에 멈춤 (다음 날 다시)
    var rows = [], from = 1; while (true) { var part = sbRpc_('joil_sheet_dump', { p_sheet: m.name, p_from: from, p_limit: 5000 }) || []; rows = rows.concat(part); if (part.length < 5000) break; from += 5000; }
    var w = rows.reduce(function (a, r) { return Math.max(a, (r || []).length); }, 1), nm = ('시트_' + m.name).slice(0, 90), sh = ss.getSheetByName(nm) || ss.insertSheet(nm);
    var vals = rows.map(function (r) { var t = (r || []).map(function (v) { return v && typeof v === 'object' && v.$d ? new Date(v.$d) : typeof v === 'string' ? "'" + v : v == null ? '' : v; }); while (t.length < w) t.push(''); return t; });
    sh.clearContents(); if (vals.length) sh.getRange(1, 1, vals.length, w).setValues(vals); out['시트_' + m.name] = rows.length;
  });
  PropertiesService.getScriptProperties().setProperty('SB_BACKUP_LAST', JSON.stringify({ at: now_(), rows: out, ms: Date.now() - t0 }));
  return out;
}
function installSbBackupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'sbBackupNightly') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('sbBackupNightly').timeBased().everyDays(1).atHour(2).create();
  return { on: true };
}
function sbBackupOff_() { ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'sbBackupNightly') ScriptApp.deleteTrigger(t); }); return { on: false }; }
function sbStatus_() {
  var p = PropertiesService.getScriptProperties(), on = false; try { on = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'sbBackupNightly'; }); } catch (e) { /* 권한 전 */ }
  var counts = null, err = ''; try { counts = sbRpc_('joil_counts'); } catch (e) { err = e.message; }
  return { connected: !!(p.getProperty('SB_URL') && p.getProperty('SB_KEY')), counts: counts, error: err, sbAuth: p.getProperty('SB_AUTH') === '1', backupOn: on, backupLast: parseJson_(p.getProperty('SB_BACKUP_LAST'), null) };
}
/** 편집기에서 실행: 구글 쪽이 Supabase 로그인 토큰도 받게 (속성이 50개가 넘으면 설정 화면에서 못 고쳐서) */
function sbAuthOn() { PropertiesService.getScriptProperties().setProperty('SB_AUTH', '1'); }
function sbAuthOff() { PropertiesService.getScriptProperties().deleteProperty('SB_AUTH'); }
/** 편집기에서 실행: 전체 전환 뒤 예약 작업(유가 기록·주간 메일)을 Supabase 에서 돌리게 */
function sbAllOn() { PropertiesService.getScriptProperties().setProperty('SB_ALL', '1'); PropertiesService.getScriptProperties().setProperty('SB_AUTH', '1'); }
function sbAllOff() { PropertiesService.getScriptProperties().deleteProperty('SB_ALL'); }

/* ───────────── 서버 이전 4단계: 나머지 메뉴 전체 (Code.js 를 Supabase 에서 그대로 실행 · supabase/functions/joil/gas.js) ─────────────
   - 전체 시험 복사(admin.sbCopyAll): 배차·계정 밖의 모든 시트를 '시트 그대로'(줄 값 배열, 날짜 = {$d}) + 스크립트 속성
   - 전체 비교(admin.sbCompareAll): 시트마다 줄 수·내용 지문(MD5)을 양쪽에서 계산
   - 전체 전환 뒤(SB_ALL = '1'): 예약 작업(유가 기록·주간 메일)은 Supabase 에서 돌리고, 드라이브·메일만 여기서 대행(int.drive) */
var SB_DISP_SHEETS = ['배차오더', '배차호차', '상차지', '상차지사진', '하차지주소록', '기사풀', '배차단가표', '배차단가', '센터도착', '도착지특이사항', '인수증', '계정'];
function sbAllOn_() { return PropertiesService.getScriptProperties().getProperty('SB_ALL') === '1'; }
function sbFnUrl_() { var u = PropertiesService.getScriptProperties().getProperty('SB_URL'); if (!u) throw new Error('Supabase 주소(SB_URL)가 없어요.'); return u.replace(/\/+$/, '') + '/functions/v1/joil'; }
function sbRunRemote_(fn) {
  var res = UrlFetchApp.fetch(sbFnUrl_(), { method: 'post', contentType: 'text/plain', payload: JSON.stringify({ action: 'sys.run', secret: sbGasSecret_(), fn: fn }), muteHttpExceptions: true });
  var j = parseJson_(res.getContentText(), {}); if (!j.ok) throw new Error('Supabase 예약 작업 실패: ' + (j.error || res.getResponseCode()));
  return j.result;
}
function sbEnc_(v) { return v instanceof Date ? { $d: v.toISOString() } : v; }
function sbSheetNames_() { return SpreadsheetApp.getActive().getSheets().map(function (s) { return s.getName(); }).filter(function (n) { return SB_DISP_SHEETS.indexOf(n) === -1; }); }
/** 전체 시험 복사 한 조각: 화면이 { i, from } 을 받아 done 이 될 때까지 다시 불러요 */
function sbCopyAll_(req) {
  var names = sbSheetNames_(), i = Math.max(0, Number(req.i) || 0), from = Math.max(1, Number(req.from) || 1), t0 = Date.now(), n = 0;
  if (i === 0 && from === 1) {
    var all = PropertiesService.getScriptProperties().getProperties(), props = [];
    Object.keys(all).forEach(function (k) { if (!/^(RT_|DST\|)/.test(k)) props.push({ key: k, value: all[k] }); });
    props.push({ key: 'GAS_URL_SELF', value: ScriptApp.getService().getUrl() });
    sbRpc_('joil_gas_props_copy', { p_rows: props, p_reset: true });
    sbRpc_('joil_prop_set', { p_key: 'GAS_URL', p_value: ScriptApp.getService().getUrl() }); sbRpc_('joil_prop_set', { p_key: 'GAS_SECRET', p_value: sbGasSecret_() });
  }
  if (i >= names.length) return { done: true, sheets: names.length };
  var sh = SpreadsheetApp.getActive().getSheetByName(names[i]), last = sh.getLastRow(), w = Math.max(1, sh.getLastColumn());
  while (true) {
    var cnt = Math.min(1000, last - from + 1), rows = cnt > 0 ? sh.getRange(from, 1, cnt, w).getValues().map(function (r) { return r.map(sbEnc_); }) : [];
    sbRpc_('joil_sheet_copy', { p_sheet: names[i], p_start: from, p_rows: rows, p_reset: from === 1 }); n += rows.length; from += Math.max(cnt, 0);
    if (cnt <= 0 || from > last) return { i: i + 1, from: 1, sheet: names[i], copied: n, done: false };
    if (Date.now() - t0 > 200000) return { i: i, from: from, sheet: names[i], copied: n, done: false };
  }
}
function sbMd5_(rows) { return toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(rows), Utilities.Charset.UTF_8)); }
/** 전체 비교: 시트마다 줄 수·내용 지문 (Supabase 쪽은 함수 sys.hashes 가 같은 방식으로 계산) */
function sbCompareAll_() {
  var names = sbSheetNames_(), mine = {};
  names.forEach(function (n) { var sh = SpreadsheetApp.getActive().getSheetByName(n), last = sh.getLastRow(), w = Math.max(1, sh.getLastColumn()); var rows = last ? sh.getRange(1, 1, last, w).getValues().map(function (r) { return r.map(sbEnc_); }) : []; mine[n] = { rows: rows.length, md5: sbMd5_(rows) }; });
  var res = UrlFetchApp.fetch(sbFnUrl_(), { method: 'post', contentType: 'text/plain', payload: JSON.stringify({ action: 'sys.hashes', secret: sbGasSecret_(), names: names }), muteHttpExceptions: true });
  var j = parseJson_(res.getContentText(), {}); if (!j.ok) throw new Error('Supabase 비교 실패: ' + (j.error || res.getResponseCode()));
  var diffs = names.filter(function (n) { var b = j.hashes[n] || {}; return b.rows !== mine[n].rows || b.md5 !== mine[n].md5; }).map(function (n) { return { sheet: n, sheetRows: mine[n].rows, sbRows: (j.hashes[n] || {}).rows || 0 }; });
  return { same: !diffs.length, sheets: names.length, diffs: diffs };
}
/** 드라이브·메일 대행 (Supabase 실행기의 DriveApp·MailApp) */
function sbDrive_(op, a) {
  var meta = function (f) { return { id: f.getId(), name: f.getName(), size: f.getSize(), mime: f.getMimeType(), url: f.getUrl() }; };
  switch (op) {
    case 'fmeta': var fo = DriveApp.getFolderById(String(a.id)); return { id: fo.getId(), name: fo.getName() };
    case 'mkdir': return { id: (a.parent ? DriveApp.getFolderById(String(a.parent)) : DriveApp.getRootFolder()).createFolder(String(a.name)).getId() };
    case 'create': return meta(DriveApp.getFolderById(String(a.folder)).createFile(Utilities.newBlob(Utilities.base64Decode(String(a.data || '')), String(a.mime || 'application/octet-stream'), String(a.name || 'file'))));
    case 'meta': return meta(DriveApp.getFileById(String(a.id)));
    case 'get': var f = DriveApp.getFileById(String(a.id)), b = f.getBlob(); return { data: Utilities.base64Encode(b.getBytes()), mime: b.getContentType(), name: f.getName() };
    case 'trash': DriveApp.getFileById(String(a.id)).setTrashed(a.on !== false); return {};
    case 'rename': DriveApp.getFileById(String(a.id)).setName(String(a.name)); return {};
    case 'mail': MailApp.sendEmail(a); return {};
  }
  throw new Error('알 수 없는 드라이브 작업: ' + op);
}
