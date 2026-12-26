**결론: Supabase Edge Function에서 다음메일 IMAP(imap.daum.net:993, TLS) 접속이 돼요 — 도쿄 3/3, 서울 1/1 성공(로그인은 시험하지 않음).**

- 시험 시각: 2026-12-26 09:17 UTC (한국 18:17), 약 4초 동안 4번 호출
- 방법: 임시 함수 `imap-probe`(verify_jwt true)에서 `Deno.connectTls` → 인사말 → `a1 CAPABILITY` → `a2 LOGOUT` → 닫기, 주소마다 10초 제한, 세 주소 동시에
- 실행 지역은 응답 헤더 `x-sb-edge-region`과 함수 안 `SB_REGION`으로 확인(요청한 지역과 모두 같음)

## 주소별 결과 (확인된 사실)

시간은 ms, 접속 시작부터 잰 누적 시간. 도쿄는 1·2·3번째 호출 순서.

| 주소 | 지역 | 성공 | TLS 완료 | 인사말 받음 | 끝까지(LOGOUT) | 오류 |
|---|---|---|---|---|---|---|
| imap.daum.net | 도쿄 | 3/3 | 182 · 72 · 83 | 296 · 182 · 194 | 366 · 656 · 265 | 없음 |
| imap.daum.net | 서울 | 1/1 | 12 | 64 | 71 | 없음 |
| imap.kakao.com | 도쿄 | 3/3 | 191 · 72 · 83 | 301 · 185 · 197 | 370 · 257 · 268 | 없음 |
| imap.kakao.com | 서울 | 1/1 | 18 | 68 | 77 | 없음 |
| imap.gmail.com (비교용) | 도쿄 | 3/3 | 8 · 7 · 18 | 124 · 134 · 145 | 341 · 370 · 385 | 없음 |
| imap.gmail.com (비교용) | 서울 | 1/1 | 60 | 250 | 552 | 없음 |

인사말·CAPABILITY는 4번 모두 같았어요(접속마다 바뀌는 세션 문자열만 다름).

- **imap.daum.net / imap.kakao.com** (둘이 같은 형식)
  - 인사말: `* OK IMAP4 ready <세션 문자열>`
  - CAPABILITY: `* CAPABILITY NAMESPACE IMAP4rev1 SASL-IR UIDPLUS AUTH=PLAIN LITERAL+ MOVE ID` → `a1 OK CAPABILITY completed.`
  - LOGOUT: `* BYE IMAP4rev1 Server logging out` → `a2 OK LOGOUT completed.`
- **imap.gmail.com**
  - 인사말: `* OK Gimap ready for requests from <접속한 서버 IP> <세션 문자열>` (IP는 공개 저장소라 뺐어요)
  - CAPABILITY: `* CAPABILITY IMAP4rev1 UNSELECT IDLE NAMESPACE QUOTA ID XLIST CHILDREN X-GM-EXT-1 XYZZY SASL-IR AUTH=XOAUTH2 AUTH=PLAIN AUTH=PLAIN-CLIENTTOKEN AUTH=OAUTHBEARER` → `a1 OK`

## 임시 함수 정리 (확인된 사실)

- 시작할 때 함수 목록: `joil`·`info`·`track`만 있었음 → 앞 세션의 `imap-probe`는 **남아 있지 않았음**
- 이번에 만든 `imap-probe`는 삭제함(응답 200), 다시 조회한 목록에 없음
- `joil`(v34)·`info`(v33)·`track`(v5)은 시험 전후 목록 정보(버전·수정 시각·코드 해시 포함)가 완전히 같음

## 추정 · 확인 못 한 것

- 로그인, 메일 목록·본문 읽기는 시험하지 않았어요. 다음메일이 해외(도쿄) IP의 로그인을 막는지는 아직 몰라요.
- 추정: 서버가 `AUTH=PLAIN`만 알려 주니 아이디 + 비밀번호(또는 앱 비밀번호) 방식일 거예요. 구글식 OAuth는 목록에 없어요.
- 추정: `IDLE`이 목록에 없어서 새 메일을 바로 알림받기보다 몇 분마다 확인하는 방식이 맞을 거예요(로그인 뒤 목록이 달라질 수 있음).
- 짧은 시간에 4번만 했으니 오래 돌렸을 때의 안정성이나 접속 횟수 제한은 알 수 없어요.
