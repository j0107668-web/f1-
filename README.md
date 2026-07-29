# HandsOn F1 🏎️🖐️

웹캠에 비친 **손동작**으로 F1 머신을 조종하는 브라우저 레이싱 게임입니다.
[MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe)의 손 랜드마크 인식과
캔버스 기반 의사 3D(pseudo-3D) 렌더러로 만들어졌으며, **빌드 도구·npm 의존성이 전혀 없습니다.**

## 조작법

| 동작 | 결과 |
| --- | --- |
| 🖐️🖐️ 두 손을 핸들처럼 잡고 **기울이기** | 기울인 방향으로 코너링 |
| ✊ 주먹 쥐기 | 브레이크 (감속) |
| 🖐️ 손 펴기 | 자동 가속 |
| ☝️ 한 손만 인식 | 손의 좌우 위치로 조향 |

## 로컬 실행

```bash
node dev-server.mjs
```

브라우저에서 `http://localhost:5173` 접속 → **웹캠 켜고 시작**.
(카메라는 `localhost`/`https` 같은 보안 컨텍스트에서만 동작합니다.)

## GitHub Pages 배포

정적 파일만으로 동작하므로 별도 빌드가 필요 없습니다.

1. 이 폴더를 GitHub 저장소로 push
2. 저장소 **Settings → Pages → Build and deployment → Source: `Deploy from a branch`**
3. Branch를 `main` / `/ (root)`으로 지정하고 저장
4. 몇 분 뒤 `https://<사용자>.github.io/<저장소>/` 에서 플레이

> MediaPipe 모델과 wasm은 실행 시 CDN(jsDelivr, Google Storage)에서 로드됩니다.
> 오프라인 배포가 필요하면 해당 에셋을 로컬로 받아 `hands.js`의 URL만 상대경로로 바꾸면 됩니다.

## 파일 구조

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면 구조 / 시작 오버레이 / HUD |
| `style.css` | 스타일 |
| `hands.js` | MediaPipe 손 추적 → 조향·브레이크 입력 변환 |
| `game.js` | 의사 3D 트랙 렌더러 + 물리 + F1 머신 드로잉 |
| `main.js` | UI 흐름과 입력↔게임 연결 |
| `dev-server.mjs` | 로컬 테스트용 정적 서버 (배포엔 불필요) |

## 요구 사항

- 웹캠이 있는 최신 브라우저(Chrome/Edge 권장)
- 최초 실행 시 카메라 권한 허용
