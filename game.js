// game.js — 캔버스 기반 의사 3D(pseudo-3D) F1 레이서
// 세그먼트 투영 방식으로 언덕/코너가 있는 트랙을 그리고, 손 입력으로 조향한다.
// 외부 의존성 없음(순수 canvas 2D).

// ---------------- 상수 ----------------
const SEG_LEN = 200;        // 세그먼트 길이
const RUMBLE_LEN = 3;       // 럼블(연석) 반복 주기(세그먼트)
const ROAD_W = 2200;        // 도로 반폭
const LANES = 3;
const CAM_H = 1000;         // 카메라 높이
const FOV = 100;            // 시야각
const DRAW_DIST = 320;      // 렌더 세그먼트 수
const FOG_DENSITY = 5;

const CENTRIFUGAL = 0.32;   // 코너 원심력
const HILL = 60;            // 언덕 최대 높이
const WALL_H = 620;         // 트랙사이드 방호벽 높이(월드 단위)

// 실사 톤의 아스팔트 & 트랙 팔레트
// road: 노면, edge: 흰색 트랙 경계선, grass: 잔디, kerb: 커브(연석)
const COL = {
  SKY_TOP: "#1c4a86",
  SKY_MID: "#6f9fd0",
  SKY_BOT: "#c8dcf0",
  LIGHT: { road: "#3a3a40", grass: "#4a7233", kerb: "#c22026", edge: "#dfe2e6", lane: "#e2e5ea" },
  DARK:  { road: "#333338", grass: "#457030", kerb: "#eef0f2", edge: "#dfe2e6", lane: null },
  START: { road: "#3a3a40", grass: "#4a7233", kerb: "#cfd2d6", edge: "#dfe2e6", lane: null, chk: true },
  FINISH:{ road: "#2b2b30", grass: "#4a7233", kerb: "#cfd2d6", edge: "#dfe2e6", lane: null, chk: true },
};
// 트랙사이드 광고/방호벽 색상 순환
const WALL_ADS = ["#b11116", "#0d3b66", "#e8e8ea", "#e0a80d", "#137a4b", "#1a1c22"];
// 배경 구름 (x,y 비율 / 반경 / 알파)
const CLOUDS = [
  { x: 0.10, y: 0.28, r: 0.055, a: 0.42 },
  { x: 0.38, y: 0.16, r: 0.075, a: 0.32 },
  { x: 0.66, y: 0.32, r: 0.05, a: 0.40 },
  { x: 0.88, y: 0.20, r: 0.065, a: 0.30 },
];

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.segments = [];
    this.trackLength = 0;
    this.cameraDepth = 1 / Math.tan(((FOV / 2) * Math.PI) / 180);
    this.playerZ = CAM_H * this.cameraDepth;
    this.maxSpeed = SEG_LEN / (1 / 60); // 세그먼트/프레임 상한

    // 상태
    this.position = 0;
    this.speed = 0;
    this.playerX = 0;      // -1..1 (도로 반폭 기준)
    this.steer = 0;
    this.brake = 0;
    this.running = false;

    // 랩 타이밍
    this.lap = 1;
    this.lapTime = 0;
    this.bestLap = null;

    // 연출용
    this.time = 0;
    this.shake = 0;

    // 콜백 (HUD 갱신)
    this.onHud = () => {};

    this._buildTrack();
    this._resize();
    window.addEventListener("resize", () => this._resize());
  }

  _resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.canvas.style.width = w + "px";
    this.canvas.style.height = h + "px";
    this.W = this.canvas.width;
    this.H = this.canvas.height;
    this._sky = null; // 그라디언트 캐시 무효화
  }

  setControls(steer, brake) {
    this.steer = steer;
    this.brake = brake;
  }

  start() {
    this.running = true;
    this.position = 0;
    this.speed = 0;
    this.lapTime = 0;
    this.lap = 1;
    this._last = performance.now();
    requestAnimationFrame((t) => this._frame(t));
  }

  // ---------------- 트랙 구성 ----------------
  _buildTrack() {
    const segs = this.segments;
    const add = (n, curve, y) => {
      const start = this._lastY();
      for (let i = 0; i < n; i++) {
        const seg = {
          index: segs.length,
          curve,
          p1: { world: { y: _ease(start, y, i / n), z: segs.length * SEG_LEN }, cam: {}, scr: {} },
          p2: { world: { y: _ease(start, y, (i + 1) / n), z: (segs.length + 1) * SEG_LEN }, cam: {}, scr: {} },
          color: Math.floor(segs.length / RUMBLE_LEN) % 2 ? COL.DARK : COL.LIGHT,
          sprite: null,
        };
        segs.push(seg);
      }
    };

    // 실제 F1 서킷 느낌: 직선-헤어핀-고속코너-시케인 조합 + 언덕
    add(60, 0, 0);                 // 스타트/피니시 스트레이트
    add(40, 2, 0);                 // 완만한 우
    add(40, -3, 30);              // 좌 + 오르막
    add(30, 0, 30);
    add(35, 5, 0);                 // 급한 우(헤어핀 진입)
    add(20, 6, -20);              // 헤어핀 정점 + 내리막
    add(40, 0, 0);
    add(40, -4, 0);                // 긴 좌
    add(25, -2, 40);              // 언덕 위 좌
    add(30, 3, 40);
    add(30, -5, 0);                // 시케인 1
    add(30, 5, 0);                 // 시케인 2
    add(50, 0, 0);                 // 백 스트레이트
    add(45, -3, -30);             // 내리막 좌
    add(40, 4, 0);                 // 마지막 우 코너
    add(60, 0, 0);                 // 홈 스트레이트

    this.trackLength = segs.length * SEG_LEN;

    // 스타트/피니시 체커 구간
    for (let i = 0; i < 4; i++) segs[i].color = COL.START;
    for (let i = 1; i <= 4; i++) segs[segs.length - i].color = COL.FINISH;
  }

  _lastY() {
    const s = this.segments;
    return s.length ? s[s.length - 1].p2.world.y : 0;
  }

  _segAt(z) {
    return this.segments[Math.floor(z / SEG_LEN) % this.segments.length];
  }

  // ---------------- 메인 루프 ----------------
  _frame(now) {
    if (!this.running) return;
    let dt = (now - this._last) / 1000;
    this._last = now;
    if (dt > 0.05) dt = 0.05; // 스파이크 방지
    this.time += dt;

    this._update(dt);
    this._render();
    this._hud();

    requestAnimationFrame((t) => this._frame(t));
  }

  _update(dt) {
    const speedPct = this.speed / this.maxSpeed;
    const dx = dt * 2 * speedPct; // 속도 비례 조향량

    // 조향
    this.playerX += this.steer * dx;

    // 코너 원심력
    const seg = this._segAt(this.position + this.playerZ);
    this.playerX -= dx * speedPct * seg.curve * CENTRIFUGAL;

    // 가감속
    const accel = this.maxSpeed / 4.5;
    const decel = -this.maxSpeed / 5;
    const brakePow = -this.maxSpeed / 1.4;
    if (this.brake > 0.35) {
      this.speed += brakePow * this.brake * dt;
    } else {
      // 손을 펴면 자동 가속
      this.speed += accel * dt;
    }
    // 자연 저항
    this.speed += decel * 0.2 * dt;

    // 오프로드 감속
    if (Math.abs(this.playerX) > 1 && this.speed > this.maxSpeed / 3) {
      this.speed += (-this.maxSpeed / 2) * dt;
      this.shake = Math.min(1, this.shake + dt * 4);
    } else {
      this.shake = Math.max(0, this.shake - dt * 3);
    }

    this.speed = _clamp(this.speed, 0, this.maxSpeed);
    this.playerX = _clamp(this.playerX, -2, 2);

    // 전진 + 랩 처리
    this.position += this.speed * dt;
    this.lapTime += dt;
    while (this.position >= this.trackLength) {
      this.position -= this.trackLength;
      if (this.bestLap == null || this.lapTime < this.bestLap) this.bestLap = this.lapTime;
      this.lap++;
      this.lapTime = 0;
    }
  }

  // ---------------- 렌더 ----------------
  _render() {
    const ctx = this.ctx;
    const W = this.W, H = this.H;

    // 화면 흔들림
    const sh = this.shake * 6 * this.dpr;
    ctx.save();
    if (sh > 0.1) ctx.translate((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh);

    this._drawSky(ctx, W, H);

    const baseSeg = this._segAt(this.position);
    const basePercent = (this.position % SEG_LEN) / SEG_LEN;
    const playerY = _interp(baseSeg.p1.world.y, baseSeg.p2.world.y, basePercent);

    let maxY = H;              // 클리핑(가까운 쪽이 먼 쪽을 가림)
    let x = 0;                 // 곡선 누적 x
    let dx = -(baseSeg.curve * basePercent);
    const cameraZ = this.position;

    const drawn = [];

    for (let n = 0; n < DRAW_DIST; n++) {
      const seg = this.segments[(baseSeg.index + n) % this.segments.length];
      const looped = seg.index < baseSeg.index;
      const camZ = cameraZ - (looped ? this.trackLength : 0);
      const fog = _fog(n / DRAW_DIST, FOG_DENSITY);

      this._project(seg.p1, this.playerX * ROAD_W - x, playerY + CAM_H, camZ, W, H);
      this._project(seg.p2, this.playerX * ROAD_W - x - dx, playerY + CAM_H, camZ, W, H);

      x += dx;
      dx += seg.curve;

      seg._fog = fog;
      seg._clipTop = seg.p2.scr.y;
      // 뒤(카메라 뒤) 또는 이미 가려진 세그먼트는 스킵
      if (seg.p1.cam.z <= this.cameraDepth || seg.p2.scr.y >= maxY || seg.p2.scr.y >= seg.p1.scr.y) {
        continue;
      }
      this._drawSegment(ctx, W, seg, maxY);
      maxY = seg.p2.scr.y;
      drawn.push(seg);
    }

    // 방호벽은 먼 것부터(뒤에서 앞으로) 그려 원근 겹침을 맞춘다
    for (let i = drawn.length - 1; i >= 0; i--) {
      this._wall(ctx, drawn[i], -1);
      this._wall(ctx, drawn[i], 1);
    }

    this._drawSpeedLines(ctx, W, H);
    this._drawCar(ctx, W, H);

    ctx.restore();
  }

  _project(p, camX, camY, camZ, W, H) {
    p.cam.x = (p.world.x || 0) - camX;
    p.cam.y = (p.world.y || 0) - camY;
    p.cam.z = p.world.z - camZ;
    if (p.cam.z < 1) p.cam.z = 1;
    const scale = this.cameraDepth / p.cam.z;
    p.scr.scale = scale;
    p.scr.x = Math.round(W / 2 + (scale * p.cam.x * W) / 2);
    p.scr.y = Math.round(H / 2 - (scale * p.cam.y * H) / 2);
    p.scr.w = Math.round((scale * ROAD_W * W) / 2);
  }

  _drawSky(ctx, W, H) {
    const horizon = H * 0.5;
    if (!this._sky) {
      const g = ctx.createLinearGradient(0, 0, 0, horizon);
      g.addColorStop(0, COL.SKY_TOP);
      g.addColorStop(0.6, COL.SKY_MID);
      g.addColorStop(1, COL.SKY_BOT);
      this._sky = g;
    }
    ctx.fillStyle = this._sky;
    ctx.fillRect(0, 0, W, horizon + 2);

    // 태양 + 은은한 광채
    const sunX = W * 0.66, sunY = H * 0.20;
    const rg = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, H * 0.55);
    rg.addColorStop(0, "rgba(255,251,238,.9)");
    rg.addColorStop(0.12, "rgba(255,247,224,.4)");
    rg.addColorStop(1, "rgba(255,247,224,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, horizon);

    // 구름 (패럴랙스)
    const cloudOff = -((this.position * 0.000012) % 1) * W;
    for (let rep = 0; rep < 2; rep++) {
      for (const cl of CLOUDS) {
        this._cloud(ctx, cloudOff + rep * W + cl.x * W, cl.y * horizon, cl.r * W, cl.a);
      }
    }

    // 원거리 수목/그랜드스탠드 실루엣 (2겹 패럴랙스, 낮고 흐릿하게)
    const layers = [
      { spd: 0.000018, col: "#9fb0b8", amp: 0.030, stand: false }, // 먼 헤이지 능선
      { spd: 0.000034, col: "#6f8574", amp: 0.042, stand: true },  // 수목/스탠드
    ];
    for (const L of layers) {
      const off = -((this.position * L.spd) % 1) * W;
      ctx.fillStyle = L.col;
      for (let rep = 0; rep < 3; rep++) {
        const base = off + rep * W;
        ctx.beginPath();
        ctx.moveTo(base, horizon);
        for (let i = 0; i <= 40; i++) {
          const t = i / 40;
          const px = base + t * W;
          // 완만한 능선 + 낮은 그랜드스탠드 블록
          let h = (Math.abs(Math.sin(i * 0.9) * 0.5 + Math.sin(i * 2.3) * 0.2) + 0.35) * H * L.amp;
          if (L.stand && i % 9 >= 2 && i % 9 <= 5) h = H * L.amp * 1.1; // 평평한 스탠드 지붕
          ctx.lineTo(px, horizon - h);
        }
        ctx.lineTo(base + W, horizon);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 지면 근처 헤이즈(원근감)
    const hz = ctx.createLinearGradient(0, horizon - H * 0.06, 0, horizon);
    hz.addColorStop(0, "rgba(200,220,236,0)");
    hz.addColorStop(1, "rgba(200,220,236,.85)");
    ctx.fillStyle = hz;
    ctx.fillRect(0, horizon - H * 0.06, W, H * 0.06);
  }

  _cloud(ctx, cx, cy, r, a) {
    // 납작하고 옅은 층운(cirrus 느낌)
    ctx.save();
    ctx.globalAlpha = a;
    for (const [dx, dy, rr] of [[-1.4, 0.05, 0.7], [-0.5, -0.1, 0.95], [0.5, 0.0, 0.85], [1.4, 0.08, 0.65], [0, 0.18, 0.6]]) {
      const px = cx + dx * r, py = cy + dy * r * 0.5;
      const g = ctx.createRadialGradient(px, py, 0, px, py, rr * r);
      g.addColorStop(0, "rgba(255,255,255,.9)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.save();
      ctx.translate(px, py);
      ctx.scale(1, 0.42); // 세로로 눌러 납작하게
      ctx.beginPath();
      ctx.arc(0, 0, rr * r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  _drawSegment(ctx, W, seg, maxY) {
    const c = seg.color;
    const p1 = seg.p1.scr, p2 = seg.p2.scr;

    // 잔디
    ctx.fillStyle = c.grass;
    ctx.fillRect(0, p2.y, W, p1.y - p2.y);

    // 노면(아스팔트)
    this._poly(ctx, p1.x - p1.w, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x - p2.w, p2.y, c.road);

    // 러버링된 레이싱 라인(중앙을 살짝 어둡게)
    const rl1 = p1.w * 0.46, rl2 = p2.w * 0.46;
    this._poly(ctx, p1.x - rl1, p1.y, p1.x + rl1, p1.y, p2.x + rl2, p2.y, p2.x - rl2, p2.y, "rgba(14,14,18,0.22)");

    // 커브(연석): 코너 또는 스타트/피니시 구간에만
    if (Math.abs(seg.curve) > 0.08 || c.chk) {
      const rw1 = p1.w * 0.12, rw2 = p2.w * 0.12;
      const light = Math.floor(seg.index / RUMBLE_LEN) % 2;
      const kcol = c.chk ? c.kerb : (light ? "#c22026" : "#eef0f2");
      this._poly(ctx, p1.x - p1.w - rw1, p1.y, p1.x - p1.w, p1.y, p2.x - p2.w, p2.y, p2.x - p2.w - rw2, p2.y, kcol);
      this._poly(ctx, p1.x + p1.w + rw1, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x + p2.w + rw2, p2.y, kcol);
    }

    // 흰색 트랙 경계선
    const ew1 = p1.w * 0.03, ew2 = p2.w * 0.03;
    const eo1 = p1.w * 0.92, eo2 = p2.w * 0.92;
    this._poly(ctx, p1.x - eo1 - ew1, p1.y, p1.x - eo1 + ew1, p1.y, p2.x - eo2 + ew2, p2.y, p2.x - eo2 - ew2, p2.y, c.edge);
    this._poly(ctx, p1.x + eo1 - ew1, p1.y, p1.x + eo1 + ew1, p1.y, p2.x + eo2 + ew2, p2.y, p2.x + eo2 - ew2, p2.y, c.edge);

    // 스타트/피니시 체커 라인
    if (c.chk) this._checker(ctx, seg);

    // 노면 안개
    if (seg._fog < 1) {
      ctx.globalAlpha = (1 - seg._fog) * 0.9;
      ctx.fillStyle = "#c0d2e2";
      ctx.fillRect(0, p2.y, W, p1.y - p2.y);
      ctx.globalAlpha = 1;
    }
  }

  _checker(ctx, seg) {
    const p1 = seg.p1.scr, p2 = seg.p2.scr;
    const cols = 10, row = Math.floor(seg.index / 1) % 2;
    for (let i = 0; i < cols; i++) {
      const fa = i / cols, fb = (i + 1) / cols;
      const x1a = p1.x - p1.w + 2 * p1.w * fa, x1b = p1.x - p1.w + 2 * p1.w * fb;
      const x2a = p2.x - p2.w + 2 * p2.w * fa, x2b = p2.x - p2.w + 2 * p2.w * fb;
      this._poly(ctx, x1a, p1.y, x1b, p1.y, x2b, p2.y, x2a, p2.y, (i + row) % 2 ? "#e9e9ec" : "#141418");
    }
  }

  // 도로변 연속 벽(콘크리트 베이스 + 광고 밴드 + 흰색 캡)
  _wall(ctx, seg, side) {
    const p1 = seg.p1.scr, p2 = seg.p2.scr, H = this.H;
    if (p1.scale <= 0 || p2.scale <= 0) return;
    const k = 1.30; // 커브 바깥쪽 위치
    const bx1 = p1.x + side * p1.w * k;
    const bx2 = p2.x + side * p2.w * k;
    const by1 = p1.y, by2 = p2.y;
    const h1 = p1.scale * WALL_H * H / 2;
    const h2 = p2.scale * WALL_H * H / 2;

    // fa..fb 높이 밴드를 그리는 헬퍼
    const band = (fa, fb, col) => {
      this._poly(ctx,
        bx1, by1 - fa * h1, bx2, by2 - fa * h2,
        bx2, by2 - fb * h2, bx1, by1 - fb * h1, col);
    };
    band(0, 0.55, "#8b9097");                          // 콘크리트
    band(0.55, 0.60, "#5c6067");                        // 그림자 라인
    band(0.60, 0.92, WALL_ADS[Math.floor(seg.index / 2) % WALL_ADS.length]); // 광고
    band(0.92, 1.0, "#e9ecef");                         // 흰색 캡

    // 캡 위 얇은 펜스 레일
    this._poly(ctx, bx1, by1 - h1, bx2, by2 - h2, bx2, by2 - h2 - 2, bx1, by1 - h1 - 2, "rgba(40,44,50,.55)");

    // 안개
    if (seg._fog < 1) {
      ctx.globalAlpha = (1 - seg._fog) * 0.9;
      this._poly(ctx, bx1, by1, bx2, by2, bx2, by2 - h2, bx1, by1 - h1, "#c0d2e2");
      ctx.globalAlpha = 1;
    }
  }

  _poly(ctx, x1, y1, x2, y2, x3, y3, x4, y4, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.lineTo(x4, y4);
    ctx.closePath();
    ctx.fill();
  }

  _drawSpeedLines(ctx, W, H) {
    const pct = this.speed / this.maxSpeed;
    if (pct < 0.55) return;
    const n = Math.floor((pct - 0.55) * 40);
    ctx.strokeStyle = `rgba(255,255,255,${(pct - 0.55) * 0.5})`;
    ctx.lineWidth = 2 * this.dpr;
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2 + this.time * 6;
      const r0 = W * 0.12;
      const r1 = r0 + 60 * this.dpr * pct;
      const cx = W / 2, cy = H * 0.52;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      ctx.stroke();
    }
  }

  // 뒤에서 본 실사형 F1 머신
  _drawCar(ctx, W, H) {
    const pct = this.speed / this.maxSpeed;
    const cx = W / 2 + this.steer * 30 * this.dpr;
    const baseY = H * 0.9;
    const bob = Math.sin(this.time * 22) * (0.4 + pct) * 1.6 * this.dpr; // 엔진 진동
    const y = baseY + bob;
    const s = W * 0.00062; // 차량 스케일(넓고 낮게)

    // 팀 컬러(페라리풍 딥레드) / 카본
    const RED = "#c1121f", RED_D = "#7c0912", RED_H = "#e63020";
    const CARBON = "#17181d", CARBON_L = "#282b32";

    ctx.save();
    ctx.translate(cx, y);
    ctx.rotate(this.steer * 0.04); // 코너링 롤

    // ---- 접지 그림자 ----
    ctx.fillStyle = "rgba(0,0,0,.4)";
    ctx.beginPath();
    ctx.ellipse(0, 150 * s, 360 * s, 34 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // ---- 리어 윙 (엔드플레이트 + 메인플레이트 + 상단 플랩/DRS) ----
    // 엔드플레이트
    ctx.fillStyle = CARBON;
    this._rr(ctx, -196 * s, -184 * s, 26 * s, 150 * s, 4 * s);
    this._rr(ctx, 170 * s, -184 * s, 26 * s, 150 * s, 4 * s);
    // 엔드플레이트 팀컬러 스트라이프
    ctx.fillStyle = RED;
    ctx.fillRect(-196 * s, -150 * s, 26 * s, 10 * s);
    ctx.fillRect(170 * s, -150 * s, 26 * s, 10 * s);
    // 메인 플레이트
    const wingGrad = ctx.createLinearGradient(0, -160 * s, 0, -132 * s);
    wingGrad.addColorStop(0, CARBON_L);
    wingGrad.addColorStop(1, CARBON);
    ctx.fillStyle = wingGrad;
    this._rr(ctx, -176 * s, -156 * s, 352 * s, 26 * s, 3 * s);
    ctx.fillStyle = RED_D;
    ctx.fillRect(-176 * s, -134 * s, 352 * s, 4 * s); // 트레일링 엣지
    // 상단 플랩(사이 DRS 슬롯)
    ctx.fillStyle = CARBON_L;
    this._rr(ctx, -170 * s, -184 * s, 340 * s, 16 * s, 3 * s);
    // 윙 지지 스트럿
    ctx.fillStyle = CARBON;
    ctx.fillRect(-10 * s, -150 * s, 20 * s, 96 * s);

    // ---- 리어 타이어 (광폭 슬릭) ----
    this._tire(ctx, -250 * s, 20 * s, 118 * s, 150 * s, pct);
    this._tire(ctx, 132 * s, 20 * s, 118 * s, 150 * s, pct);

    // ---- 바디워크: 사이드포드 + 엔진커버 + 플로어 ----
    // 플로어(바닥판)
    ctx.fillStyle = "#0e0f12";
    this._rr(ctx, -150 * s, 96 * s, 300 * s, 40 * s, 6 * s);

    // 사이드포드(좌우) — 아래로 넓어지는 형태
    for (const sgn of [-1, 1]) {
      const g = ctx.createLinearGradient(0, -20 * s, 0, 110 * s);
      g.addColorStop(0, RED_H);
      g.addColorStop(0.5, RED);
      g.addColorStop(1, RED_D);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(sgn * 36 * s, -14 * s);
      ctx.quadraticCurveTo(sgn * 150 * s, -6 * s, sgn * 156 * s, 70 * s);
      ctx.lineTo(sgn * 150 * s, 108 * s);
      ctx.lineTo(sgn * 30 * s, 108 * s);
      ctx.closePath();
      ctx.fill();
    }

    // 엔진 커버(중앙 스파인) — 위는 좁고 아래로 벌어짐
    const cover = ctx.createLinearGradient(-40 * s, -120 * s, 40 * s, 40 * s);
    cover.addColorStop(0, RED_D);
    cover.addColorStop(0.45, RED);
    cover.addColorStop(0.55, RED_H);
    cover.addColorStop(1, RED_D);
    ctx.fillStyle = cover;
    ctx.beginPath();
    ctx.moveTo(-42 * s, 108 * s);
    ctx.quadraticCurveTo(-30 * s, -70 * s, -20 * s, -118 * s);
    ctx.lineTo(20 * s, -118 * s);
    ctx.quadraticCurveTo(30 * s, -70 * s, 42 * s, 108 * s);
    ctx.closePath();
    ctx.fill();
    // 상단 스페큘러 하이라이트
    ctx.fillStyle = "rgba(255,255,255,.18)";
    ctx.beginPath();
    ctx.moveTo(-14 * s, -110 * s);
    ctx.quadraticCurveTo(-10 * s, -30 * s, -6 * s, 90 * s);
    ctx.lineTo(2 * s, 90 * s);
    ctx.quadraticCurveTo(-2 * s, -30 * s, -2 * s, -110 * s);
    ctx.closePath();
    ctx.fill();

    // ---- 디퓨저 (하단 중앙, 수직 스트레이크 + 레인라이트) ----
    ctx.fillStyle = "#0a0b0d";
    this._rr(ctx, -96 * s, 104 * s, 192 * s, 44 * s, 4 * s);
    ctx.strokeStyle = "rgba(150,155,165,.6)";
    ctx.lineWidth = 2 * s;
    for (let i = -3; i <= 3; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 26 * s, 108 * s);
      ctx.lineTo(i * 26 * s, 144 * s);
      ctx.stroke();
    }
    // 레인 라이트(빨간 발광) — 브레이크 시 더 밝게
    const rain = this.brake > 0.35 ? "#ff2a2a" : "#7a0d0d";
    ctx.fillStyle = rain;
    if (this.brake > 0.35) { ctx.shadowColor = "#ff0000"; ctx.shadowBlur = 16 * s; }
    this._rr(ctx, -7 * s, 112 * s, 14 * s, 22 * s, 3 * s);
    ctx.shadowBlur = 0;

    // ---- 에어박스 흡기구 ----
    ctx.fillStyle = "#0c0d10";
    ctx.beginPath();
    ctx.moveTo(-22 * s, -118 * s);
    ctx.quadraticCurveTo(0, -150 * s, 22 * s, -118 * s);
    ctx.lineTo(16 * s, -96 * s);
    ctx.lineTo(-16 * s, -96 * s);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(120,124,132,.7)";
    ctx.lineWidth = 1.5 * s;
    ctx.stroke();

    // ---- 헤일로 + 콕핏 + 헬멧 ----
    // 헤일로(후방 링)
    ctx.strokeStyle = "#0b0b0d";
    ctx.lineWidth = 13 * s;
    ctx.beginPath();
    ctx.arc(0, -60 * s, 40 * s, Math.PI * 1.08, Math.PI * 1.92);
    ctx.stroke();
    ctx.lineWidth = 11 * s;
    ctx.beginPath();
    ctx.moveTo(0, -96 * s);
    ctx.lineTo(0, -74 * s); // 중앙 스트럿
    ctx.stroke();
    // 헬멧
    const hel = ctx.createRadialGradient(-8 * s, -74 * s, 2 * s, 0, -66 * s, 30 * s);
    hel.addColorStop(0, "#ffffff");
    hel.addColorStop(1, "#c9ccd2");
    ctx.fillStyle = hel;
    ctx.beginPath();
    ctx.arc(0, -64 * s, 25 * s, 0, Math.PI * 2);
    ctx.fill();
    // 헬멧 팀컬러 밴드 + 바이저
    ctx.fillStyle = RED;
    ctx.fillRect(-25 * s, -76 * s, 50 * s, 9 * s);
    ctx.fillStyle = "#0f1420";
    this._rr(ctx, -20 * s, -62 * s, 40 * s, 12 * s, 5 * s);
    ctx.fillStyle = "rgba(120,180,255,.4)";
    this._rr(ctx, -18 * s, -61 * s, 22 * s, 4 * s, 2 * s); // 바이저 반사

    // ---- 넘버 롱델 ----
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, 40 * s, 24 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#111114";
    ctx.font = `900 ${34 * s}px "Arial Black", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("16", 0, 42 * s);

    // ---- 배기 열아지랑이 / 화염 ----
    if (pct > 0.4) {
      const fl = 0.4 + Math.abs(Math.sin(this.time * 30)) * 0.6;
      ctx.fillStyle = `rgba(255,${120 + fl * 80},40,${(pct - 0.4) * 0.7})`;
      ctx.beginPath();
      ctx.ellipse(0, -128 * s, 8 * s, 14 * s * fl, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // ---- 오프로드 시 타이어 연기 ----
    if (this.shake > 0.05) {
      ctx.fillStyle = `rgba(210,210,210,${this.shake * 0.5})`;
      for (let i = 0; i < 6; i++) {
        const rx = (i / 6 - 0.5) * 700 * s + Math.sin(this.time * 13 + i) * 20 * s;
        const ry = 120 * s - ((this.time * 200 + i * 37) % 140) * s;
        ctx.beginPath();
        ctx.arc(rx, ry, (18 + (i % 3) * 14) * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  // 광폭 슬릭 타이어(측면 벽 + 작은 센터 허브)
  _tire(ctx, x, y, w, h, pct) {
    const s = this.W * 0.00062;
    // 타이어 본체(좌→우 원통형 음영, 위쪽 살짝 하이라이트)
    const tg = ctx.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
    tg.addColorStop(0, "#050506");
    tg.addColorStop(0.3, "#202024");
    tg.addColorStop(0.5, "#2b2b30");
    tg.addColorStop(0.7, "#161619");
    tg.addColorStop(1, "#050506");
    ctx.fillStyle = tg;
    this._rr(ctx, x - w / 2, y - h / 2, w, h, 18 * s);
    // 상단 하이라이트(둥근 어깨)
    ctx.fillStyle = "rgba(255,255,255,.06)";
    this._rr(ctx, x - w / 2, y - h / 2, w, h * 0.18, 18 * s);
    // 사이드월 스텐실(피렐리 옐로 라인 느낌)
    ctx.strokeStyle = "rgba(224,168,13,.5)";
    ctx.lineWidth = 2.5 * s;
    ctx.beginPath();
    ctx.ellipse(x, y, w * 0.34, h * 0.30, 0, 0, Math.PI * 2);
    ctx.stroke();
    // 브레이크 디스크 발광(브레이크/고속 시만 은은히)
    const glow = this.brake > 0.35 ? 0.55 : (pct > 0.6 ? 0.22 : 0.08);
    ctx.fillStyle = `rgba(255,110,30,${glow})`;
    ctx.beginPath();
    ctx.arc(x, y, w * 0.13, 0, Math.PI * 2);
    ctx.fill();
    // 휠 커버(무광 다크 메탈, 작게)
    const hub = ctx.createRadialGradient(x - 2 * s, y - 2 * s, 1, x, y, w * 0.11);
    hub.addColorStop(0, "#3a3d44");
    hub.addColorStop(1, "#16181c");
    ctx.fillStyle = hub;
    ctx.beginPath();
    ctx.arc(x, y, w * 0.1, 0, Math.PI * 2);
    ctx.fill();
    // 센터락 너트(작은 포인트)
    ctx.fillStyle = "#c8ccd2";
    ctx.beginPath();
    ctx.arc(x, y, w * 0.028, 0, Math.PI * 2);
    ctx.fill();
  }

  // 둥근 사각형
  _rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fill();
  }

  _hud() {
    this.onHud({
      speed: Math.round((this.speed / this.maxSpeed) * 340),
      rpm: this.speed / this.maxSpeed,
      lap: this.lap,
      lapTime: this.lapTime,
      bestLap: this.bestLap,
      steer: this.steer,
      drs: this.speed / this.maxSpeed > 0.82 && Math.abs(this.steer) < 0.15,
    });
  }
}

// ---------------- 수학 헬퍼 ----------------
function _clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function _interp(a, b, t) { return a + (b - a) * t; }
function _ease(a, b, t) { return a + (b - a) * (1 - Math.cos(t * Math.PI)) / 2; }
function _fog(d, density) { return 1 / Math.pow(Math.E, d * d * density); }
