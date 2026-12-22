// 다크 모드 색 자동 만들기: assets/style.css 에 색(#fff·rgba(…))을 직접 적은 규칙마다 'html[data-theme=dark] …' 규칙을 만들어
// style.css 맨 끝의 '다크 모드: 자동 생성' 칸에 다시 써요. 색을 직접 넣었으면 → node tools/dark-css.js 한 번 (테스트 ui/ui-settings 가 확인)
// 바꾸는 법: 글자색(color)은 어두운 색만 밝게, 배경·테두리는 밝은 색만 어둡게(색조는 그대로), 흰색 반투명 빛은 거의 안 보이게.
// 토큰(--bg 등)은 손으로 정한 값('다크 모드: 손으로' 칸)을 써요 — 이 도구는 :root·@keyframes·@media print 는 건드리지 않아요.
var fs = require('fs'), path = require('path');
var FILE = path.join(__dirname, '..', 'assets', 'style.css');
var START = '/* ==== 다크 모드: 자동 생성 (node tools/dark-css.js · 손으로 고치지 마세요) ==== */', END = '/* ==== 다크 모드: 자동 생성 끝 ==== */';

function hsl(r, g, b) { r /= 255; g /= 255; b /= 255; var mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, h = 0, s = 0, d = mx - mn; if (d) { s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; } return [h, s, l]; }
function rgb(h, s, l) { if (!s) { var v = Math.round(l * 255); return [v, v, v]; } var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q, f = function (t) { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }; return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map(function (x) { return Math.round(x * 255); }); }
function hex2(n) { return ('0' + n.toString(16)).slice(-2); }
/** 한 색 바꾸기 · kind = text(글자) | bg(배경·테두리·그림자) · 바꿀 필요 없으면 null */
function conv(c, kind) {
  var m, r, g, b, a = 1;
  if ((m = c.match(/^#([0-9a-f]{3,8})$/i))) { var x = m[1]; if (x.length === 3 || x.length === 4) x = x.split('').map(function (ch) { return ch + ch; }).join(''); r = parseInt(x.slice(0, 2), 16); g = parseInt(x.slice(2, 4), 16); b = parseInt(x.slice(4, 6), 16); if (x.length === 8) a = parseInt(x.slice(6, 8), 16) / 255; }
  else if ((m = c.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i))) { r = +m[1]; g = +m[2]; b = +m[3]; if (m[4] != null) a = /%$/.test(m[4]) ? parseFloat(m[4]) / 100 : +m[4]; }
  else return null;
  var t = hsl(r, g, b), h = t[0], s = t[1], l = t[2], nl = l, ns = s;
  if (kind === 'text') { if (l >= 0.55) return null; nl = 0.95 - l * 0.6; }
  else if (l > 0.92 && s < 0.15 && a < 1) { a = Math.round(a * 0.12 * 100) / 100; nl = 1; } // 흰색 반투명 빛 → 아주 옅게
  else if (l > 0.6) { nl = 0.11 + (1 - l) * 0.8; ns = Math.min(s * 0.3, 0.3); }
  else if (l < 0.3) { nl = l + 0.1; }
  else return null;
  var o = rgb(h, ns, Math.max(0, Math.min(1, nl)));
  return a < 1 ? 'rgba(' + o.join(', ') + ', ' + a + ')' : '#' + o.map(hex2).join('').toUpperCase();
}
var COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g;
function kindOf(prop) { return /^(color|-webkit-text-fill-color|caret-color|text-decoration-color)$/.test(prop) ? 'text' : /^(background|border|outline|box-shadow|fill|stroke|text-shadow|column-rule|accent-color)/.test(prop) ? 'bg' : null; }
function darkDecls(body) {
  var out = [];
  body.split(';').forEach(function (d) {
    var i = d.indexOf(':'); if (i < 0) return; var prop = d.slice(0, i).trim().toLowerCase(), val = d.slice(i + 1).trim(), k = kindOf(prop);
    if (!k || prop.indexOf('--') === 0 || !COLOR.test(val)) return; COLOR.lastIndex = 0;
    var ch = false, nv = val.replace(COLOR, function (c) { var r = conv(c, k); if (r) { ch = true; return r; } return c; });
    if (ch) out.push(prop + ': ' + nv);
  });
  return out;
}
function splitSel(sel) { var out = [], d = 0, cur = ''; for (var i = 0; i < sel.length; i++) { var c = sel[i]; if (c === '(') d++; if (c === ')') d--; if (c === ',' && !d) { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out.map(function (x) { return x.trim(); }).filter(Boolean); }
function prefix(sel) {
  return splitSel(sel).map(function (x) {
    if (/^:root\b/.test(x) || /data-theme/.test(x)) return null; // 손으로 정한 다크 규칙은 그대로
    if (/^html\b/.test(x)) return x.replace(/^html/, 'html[data-theme="dark"]');
    return 'html[data-theme="dark"] ' + x;
  }).filter(Boolean).join(',\n');
}
/** 규칙들 훑기 (중첩 @media 한 단계) */
function walk(css, media, out) {
  var i = 0;
  while (i < css.length) {
    var open = css.indexOf('{', i); if (open < 0) break;
    var head = css.slice(i, open).replace(/\/\*[\s\S]*?\*\//g, '').trim(), depth = 1, j = open + 1;
    while (j < css.length && depth) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    var body = css.slice(open + 1, j - 1);
    if (/^@media/.test(head)) { if (!/print/.test(head)) walk(body, head, out); }
    else if (!/^@/.test(head) && head) { var ds = darkDecls(body.replace(/\/\*[\s\S]*?\*\//g, '')), ps = ds.length && prefix(head); if (ps) out.push({ media: media, text: ps + ' { ' + ds.join('; ') + '; }' }); }
    i = j;
  }
}
function build(src) {
  var a = src.indexOf(START), b = src.indexOf(END), base = a >= 0 ? src.slice(0, a) + (b >= 0 ? src.slice(b + END.length) : '') : src;
  var rules = []; walk(base.replace(/\/\*[\s\S]*?\*\//g, ''), '', rules);
  var lines = [], cur = null;
  rules.forEach(function (r) { if (r.media !== cur) { if (cur) lines.push('}'); if (r.media) lines.push(r.media + ' {'); cur = r.media || null; } lines.push(r.text); });
  if (cur) lines.push('}');
  var block = START + '\n@media screen {\n' + lines.join('\n') + '\n}\n' + END; // 인쇄(PDF)는 늘 밝게
  return a >= 0 && b >= 0 ? src.slice(0, a) + block + src.slice(b + END.length) : src.replace(/\s*$/, '\n\n' + block + '\n');
}
module.exports = { build: build, conv: conv, FILE: FILE };
if (require.main === module) {
  var src = fs.readFileSync(FILE, 'utf8'), next = build(src);
  if (process.argv.indexOf('--check') !== -1) { console.log(next === src ? '다크 모드 색 최신' : '다크 모드 색이 예전 것 — node tools/dark-css.js 를 돌려 주세요'); process.exit(next === src ? 0 : 1); }
  fs.writeFileSync(FILE, next); console.log('다크 모드 규칙을 다시 만들었어요: ' + (next.split(START)[1].split('\n').length - 2) + '줄');
}
