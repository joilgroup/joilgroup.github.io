-- 오더 보내기 (2026-12-21 · 사용자: 24시 앱 의존을 줄이려고 배차검색에서 찾은 기사들에게 오더 링크를 보내고 선착순 수락)
-- offers: 직원이 배차검색에서 입력한 오더 하나 (일반업체 · 배차시트와 따로). data = { from, to, ton, price(공급가·부가세 별도), item, loadAt, dropAt, memo }
--   status open(받는 중) · taken(누가 수락) · cancel(직원 취소). close_at = 상차 일시 → 지나면 아무도 수락 못 함.
-- offer_links: 기사마다 링크 하나(token). 수락은 offers 를 'open → taken' 으로 바꾸는 한 문장이라 동시에 눌러도 한 명만.
--   직원이 수락을 되돌리면 revoked_at 을 채우고 오더는 다시 open. 운행 단계(dep·arr·done·tax) 시각과 인수증(구글 드라이브 파일 id)도 여기에.
-- 알림: joil.alerts 에 kind 'ofr'(ref 'ofr|오더id') — 배차검색 권한 직원(과 관리자)에게만 보여요. 금액은 넣지 않아요.
-- 사업자 정보(기사가 홈택스에서 계산서를 발행할 때 보는 우리 상호·번호 등)는 props OFFER_BIZ (관리자 화면에서 입력 · 저장소엔 없음).
-- 되돌리기: drop table joil.offer_links, joil.offers; 그리고 018 의 public.joil_alerts 를 다시 실행.

create table if not exists joil.offers (
  id           text primary key,
  status       text not null default 'open',
  data         jsonb not null default '{}'::jsonb,
  close_at     timestamptz,
  created_by   text not null default '',
  created_name text not null default '',
  created_at   timestamptz not null default now(),
  taken_link   text,
  taken_at     timestamptz,
  cancel_at    timestamptz,
  cancel_by    text not null default ''
);
create index if not exists offers_created on joil.offers (created_at desc);
create table if not exists joil.offer_links (
  token      text primary key,
  offer_id   text not null references joil.offers (id) on delete cascade,
  name       text not null default '',
  car        text not null default '',
  phone      text not null default '',
  sent_at    timestamptz not null default now(),
  seen_at    timestamptz,
  decline_at timestamptz,
  accept_at  timestamptz,
  revoked_at timestamptz,
  dep_at     timestamptz,
  arr_at     timestamptz,
  done_at    timestamptz,
  tax_at     timestamptz,
  receipts   jsonb not null default '[]'::jsonb
);
create index if not exists offer_links_offer on joil.offer_links (offer_id);
alter table joil.offers enable row level security;
alter table joil.offer_links enable row level security;
revoke all on joil.offers, joil.offer_links from anon, authenticated;
grant select, insert, update, delete on joil.offers, joil.offer_links to service_role;

-- 알림 읽기: 'ofr' 는 배차검색 권한(또는 관리자)만 · 나머지는 예전 그대로(견적 권한 · 협력사는 배정 탭 긴급만)
create or replace function public.joil_alerts(p_token text) returns jsonb language plpgsql security definer set search_path = joil, public, extensions as $$
declare s record; u record; tabs text[]; perms text[]; q boolean; sr boolean;
begin
  select * into s from joil.sessions where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex') and expires_at > now();
  if not found then raise exception '로그인이 만료되었습니다. 다시 로그인하세요.'; end if;
  select * into u from joil.accounts where id = s.user_id;
  if not found or u.status <> '사용' then raise exception '사용이 중지된 계정입니다.'; end if;
  tabs := string_to_array(u.disp_tabs, E'\n');
  perms := string_to_array(coalesce(u.perms, 'quote'), ',');
  q := u.role = 'admin' or 'quote' = any (perms);
  sr := u.role = 'admin' or (u.role <> 'partner' and 'search' = any (perms));
  if u.role <> 'partner' and not q and not sr then return jsonb_build_object('ok', true, 'list', '[]'::jsonb); end if;
  return jsonb_build_object('ok', true, 'list', coalesce((select jsonb_agg(jsonb_build_object('kind', a.kind, 'cust', a.cust, 'date', a.date, 'n', a.n, 'nos', a.nos, 'msg', a.msg, 'lvl', a.lvl, 'at', to_char(a.updated_at at time zone 'Asia/Seoul', 'MM-DD HH24:MI')) order by a.date, (a.lvl = 'late') desc, a.cust, a.ref)
    from joil.alerts a where a.resolved_at is null and (case when a.kind = 'ofr' then sr when u.role = 'partner' then a.cust = any (tabs) and a.kind = 'urg' else q end)), '[]'::jsonb));
end $$;
revoke all on function public.joil_alerts(text) from public;
grant execute on function public.joil_alerts(text) to anon, authenticated, service_role;
