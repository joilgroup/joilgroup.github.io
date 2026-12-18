-- 호차 '배차 업체' (2026-12-18 · 사용자: 조일배차 등 다른 운송업체가 차를 준 호차에 그 업체명·전화를 메모 → 차도리 엑셀 '기타' 칸)
-- 글 한 칸(100자 · 빈 값 = 없음). 직원만 보고 씀 — 협력사에는 서버(core.js dispScrub)가 지워서 보내요.
-- 변경 이력은 008 트리거가 칸을 자동으로 비교해서 따로 할 일 없음(금액 칸 아님).
-- 되돌리기: alter table joil.disp_trucks drop column src;
alter table joil.disp_trucks add column if not exists src text not null default '';
