-- 배차검색 기사 메모 (2026-12-10 · 사용자: 검색한 구간을 간 기사에게 오늘 전화했는지 직원끼리 같이 보고, 기사마다 비고를 남기려고)
-- 기사 키 = 전화번호 숫자(없으면 차량번호 띄어쓰기 뺀 것, 둘 다 없으면 기사명) — 화면 app.js srDrvKey 와 같게.
-- drv_memo: 기사마다 비고 한 개(계속 남음 · 빈 값 = 지운 것, 적은 사람·시각은 남김).
-- drv_calls: 전화완료 기록(누른 날짜 · 화면은 오늘 것만 보여 줌). 취소해도 줄은 남기고 undone_at 만 채워요(누가·언제 눌렀는지 기록).
-- 서버: core.js search.drvMemo·search.drvCall·search.drvNote (배차검색 권한 · 협력사 막힘). 실데이터라 저장소에는 넣지 않아요.
-- 되돌리기: drop table joil.drv_memo, joil.drv_calls;
create table if not exists joil.drv_memo (
  key     text primary key,
  name    text not null default '',      -- 그때 화면의 기사명·차량번호·전화 (보기용)
  car     text not null default '',
  phone   text not null default '',
  note    text not null default '',
  note_by text not null default '',
  note_at text not null default ''       -- yyyy-MM-dd HH:mm:ss (한국 시간)
);
create table if not exists joil.drv_calls (
  id        bigint generated always as identity primary key,
  key       text not null,
  date      text not null,               -- yyyy-MM-dd (한국 날짜)
  at        text not null,               -- yyyy-MM-dd HH:mm:ss
  by        text not null default '',
  name      text not null default '',
  undone_at text not null default '',
  undone_by text not null default ''
);
create index if not exists drv_calls_dk on joil.drv_calls (date, key);
alter table joil.drv_memo enable row level security;
alter table joil.drv_calls enable row level security;
revoke all on joil.drv_memo, joil.drv_calls from anon, authenticated;
grant select, insert, update, delete on joil.drv_memo, joil.drv_calls to service_role;
