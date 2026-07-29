// hands.js — MediaPipe Tasks Vision 기반 손 추적 → 조향/브레이크 입력으로 변환
// CDN에서 ESM으로 직접 로드하므로 별도 빌드/번들이 필요 없다.

import {
  HandLandmarker,
  FilesetResolver,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.0.0/vision_bundle.mjs";

const WASM_BASE =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.0.0/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

// 두 손 브레이크: 중립 대비 세로 낙폭(정규화 0~1) 임계값
const DEAD = 0.06; // 이만큼 내리기 전엔 브레이크 없음(지터 방지)
const FULL = 0.26; // 이만큼 내리면 풀 브레이크

// 손 연결선(간단 표시용)
const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export class HandController {
  constructor(video, overlayCanvas) {
    this.video = video;
    this.overlay = overlayCanvas;
    this.octx = overlayCanvas.getContext("2d");
    this.landmarker = null;
    this.lastVideoTime = -1;

    // 외부에서 읽는 제어 상태 (스무딩된 값)
    this.state = {
      ready: false,
      hands: 0,
      steer: 0,     // -1(좌) ~ +1(우)
      brake: 0,     // 0 ~ 1
    };
    this._steerRaw = 0;
    this._neutralY = null; // 두 손 핸들의 중립(기준) 높이 — 자동 보정
  }

  async init(onStatus = () => {}) {
    onStatus("AI 손 인식 모델 로딩 중…");
    const vision = await FilesetResolver.forVisionTasks(WASM_BASE);
    this.landmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands: 2,
    });
    onStatus("카메라 준비 중…");

    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: 640, height: 360 },
      audio: false,
    });
    this.video.srcObject = stream;
    await this.video.play();

    // 오버레이 캔버스 해상도 = 영상 해상도
    this.overlay.width = this.video.videoWidth || 640;
    this.overlay.height = this.video.videoHeight || 360;

    this.state.ready = true;
    return this.state;
  }

  // 매 프레임 호출: 손을 감지하고 제어 상태를 갱신한다.
  update() {
    if (!this.landmarker || this.video.readyState < 2) return this.state;

    const t = this.video.currentTime;
    if (t === this.lastVideoTime) return this.state; // 새 프레임 없음
    this.lastVideoTime = t;

    let result;
    try {
      result = this.landmarker.detectForVideo(this.video, performance.now());
    } catch {
      return this.state;
    }

    const hands = result.landmarks || [];
    this.state.hands = hands.length;
    this._compute(hands);
    this._draw(hands);
    return this.state;
  }

  _compute(hands) {
    let targetSteer = 0;
    let brake = 0;

    if (hands.length >= 2) {
      // 두 손의 중심점 → 두 점을 잇는 선의 기울기로 조향 (핸들 회전)
      const a = handCenter(hands[0]);
      const b = handCenter(hands[1]);
      const left = a.x < b.x ? a : b;
      const right = a.x < b.x ? b : a;
      // 화면은 거울. right.y - left.y 부호가 곧 실제 회전 방향과 일치.
      const angle = Math.atan2(right.y - left.y, right.x - left.x);
      targetSteer = clamp(angle / 0.55, -1, 1); // 약 ±31°에서 풀타각

      // 브레이크: 두 손을 아래로 내리면 감속 (그립/주먹과 무관 → 오작동 없음)
      // 좌우로 기울여도 두 손 평균 높이는 유지되므로 조향과 간섭하지 않는다.
      const avgY = (a.y + b.y) / 2;
      if (this._neutralY == null) this._neutralY = avgY;
      const drop = avgY - this._neutralY;           // +면 손을 내린 상태
      brake = clamp((drop - DEAD) / (FULL - DEAD), 0, 1);
      // 브레이크 구간이 아닐 때만 중립 높이를 천천히 재보정(사람별 그립 높이 적응)
      if (drop < DEAD) {
        this._neutralY += (avgY - this._neutralY) * 0.03;
        this._neutralY = clamp(this._neutralY, 0.15, 0.6);
      }
    } else if (hands.length === 1) {
      // 한 손: 화면상 좌우 위치로 조향 (거울이므로 x를 뒤집는다)
      const c = handCenter(hands[0]);
      const mx = 1 - c.x;
      targetSteer = clamp((mx - 0.5) * 2.6, -1, 1);
      brake = isFist(hands[0]) ? 1 : 0; // 한 손 모드는 그립을 조향에 쓰지 않으므로 주먹=브레이크 유지
    } else {
      // 손 없음: 조향 중립 복귀, 안전상 살짝 감속. 다음 그립에서 중립 높이 재설정.
      targetSteer = 0;
      brake = 0.25;
      this._neutralY = null;
    }

    // 조향 스무딩 (지터 완화)
    this._steerRaw += (targetSteer - this._steerRaw) * 0.35;
    this.state.steer = this._steerRaw;
    this.state.brake += (brake - this.state.brake) * 0.4;
  }

  _draw(hands) {
    const ctx = this.octx;
    const w = this.overlay.width;
    const h = this.overlay.height;
    ctx.clearRect(0, 0, w, h);

    for (const lm of hands) {
      // 연결선
      ctx.strokeStyle = "rgba(23,201,100,.9)";
      ctx.lineWidth = 3;
      for (const [i, j] of CONNECTIONS) {
        ctx.beginPath();
        ctx.moveTo(lm[i].x * w, lm[i].y * h);
        ctx.lineTo(lm[j].x * w, lm[j].y * h);
        ctx.stroke();
      }
      // 관절점
      ctx.fillStyle = "#fff";
      for (const p of lm) {
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 두 손 사이 핸들 라인
    if (hands.length >= 2) {
      const a = handCenter(hands[0]);
      const b = handCenter(hands[1]);
      ctx.strokeStyle = "rgba(225,6,0,.95)";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(a.x * w, a.y * h);
      ctx.lineTo(b.x * w, b.y * h);
      ctx.stroke();
    }
  }
}

// --- 헬퍼 ---
function handCenter(lm) {
  // 손목(0)과 중지 MCP(9)의 중간을 손 중심으로 사용
  return { x: (lm[0].x + lm[9].x) / 2, y: (lm[0].y + lm[9].y) / 2 };
}

// 손 크기 대비 손끝이 손목 쪽으로 말려 있으면 주먹으로 판정
function isFist(lm) {
  const palm = dist(lm[0], lm[9]); // 기준 크기
  if (palm < 1e-6) return false;
  const tips = [8, 12, 16, 20];   // 검지~새끼 끝
  const pips = [6, 10, 14, 18];   // 각 손가락 중간 관절
  let curled = 0;
  for (let k = 0; k < tips.length; k++) {
    // 손끝이 중간관절보다 손목에 가까우면 접힌 상태
    if (dist(lm[tips[k]], lm[0]) < dist(lm[pips[k]], lm[0])) curled++;
  }
  return curled >= 3;
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
