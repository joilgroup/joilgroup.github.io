**결론: 다음메일 POP3 로그인도 실패 — 접속과 아이디 단계는 됐지만 비밀번호 단계에서 서버가 `Authentication failed`로 거절했어요(로그인 시도 1번, 다시 시도 안 함).**

- 시험 시각: 2026-12-26 10:16 UTC (한국 19:16)
- 방법: 임시 함수 `pop-login-probe`(verify_jwt true + 1회용 키) → `pop.daum.net:995` TLS, 서울(ap-northeast-2)에서 실행
- 아이디는 `DAUM_USER`에 저장된 그대로(주소를 덧붙이지 않음), 비밀번호는 `DAUM_PASS` 그대로

## 단계별 결과 (확인된 사실)

| 단계 | 결과 | 시간 | 서버 문구 |
|---|---|---|---|
| TLS 접속 | 성공 | 12ms | — |
| 인사말 | 성공 | 75ms | `+OK Kakao Lolli-POP; connection established.` |
| CAPA | 성공 | 3ms | `+OK Capability list follows` |
| USER | 성공 | 4ms | `+OK Password required for ***`(아이디 가림) |
| PASS | **실패** | 47ms | `-ERR Authentication failed` |
| STAT | 못 함(로그인 실패) | — | — |
| UIDL | 못 함(로그인 실패) | — | — |
| QUIT | 성공 | 3ms | `+OK Lolli-POP signing off` |

- 전체 145ms, 시간 초과 없음
- CAPA 목록: `USER`, `TOP`, `UIDL`
- 메일 개수: 알 수 없음
- 보낸 명령은 `CAPA`·`USER`·`PASS`·`QUIT`뿐. 메일함에 들어가지 못했으니 메일은 건드리지 않았음

## 임시 함수 정리 (확인된 사실)

- `pop-login-probe` 삭제(응답 200), 목록에 없음, 다시 불러도 404
- `joil`·`info`·`track`은 시험 전후 목록 정보(버전·수정 시각·코드 해시 포함)가 완전히 같음
- DB·Secrets·사이트 브랜치·저장소 코드는 바꾸지 않음

## 추정 (확인하지 않음)

- `USER`의 `+OK`는 아이디가 맞다는 뜻이 아닐 수 있어요. POP3 서버는 없는 아이디에도 `+OK`를 줄 수 있어요.
- 서버 문구만으로는 이유를 가릴 수 없어요. 남은 후보:
  1. 앱 비밀번호가 다른 카카오계정 것이거나, 지워졌거나, 잘못 복사됨
  2. 저장된 아이디가 이 메일의 실제 아이디와 다름
  3. 다음메일 환경설정에서 POP3·IMAP 사용이 꺼져 있음
  4. 서버가 클라우드 IP 로그인을 막음
- IMAP과 POP3가 모두 거절됐으니, IMAP 방식만의 문제일 가능성은 낮아졌어요.
- 다음 시험 전에: 같은 아이디·앱 비밀번호로 PC나 휴대폰 메일 앱에서 먼저 로그인해 보기. 거기서도 안 되면 1~3번, 거기서만 되면 4번이 유력해요. 실패가 쌓이면 계정이 잠길 수 있으니 그 전에는 더 시도하지 않는 게 좋아요.
