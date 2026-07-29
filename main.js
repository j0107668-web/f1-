// main.js — UI/시작 흐름 오케스트레이션 + 손 입력을 게임에 연결
import { Game } from "./game.js";
import { HandController } from "./hands.js";

const $ = (id) => document.getElementById(id);

const overlay = $("overlay");
const startBtn = $("startbtn");
const statusEl = $("status");
const hud = $("hud");
const camwrap = $("camwrap");
const handhint = $("handhint");

const game = new Game($("game"));
const hands = new HandController($("cam"), $("camoverlay"));

// HUD 갱신
const speedEl = $("speed"),
  rpmbar = $("rpmbar"),
  lapEl = $("lap"),
  timeEl = $("time"),
  bestEl = $("best"),
  needle = $("steerneedle"),
  drsEl = $("drs");

game.onHud = (s) => {
  speedEl.textContent = s.speed;
  rpmbar.style.width = Math.min(100, s.rpm * 100) + "%";
  lapEl.textContent = s.lap;
  timeEl.textContent = fmtTime(s.lapTime);
  bestEl.textContent = s.bestLap == null ? "--:--.---" : fmtTime(s.bestLap);
  needle.style.transform = `translateY(-6px) rotate(${s.steer * 120}deg)`;
  drsEl.className = s.drs ? "on" : "off";
};

startBtn.addEventListener("click", async () => {
  startBtn.disabled = true;
  try {
    await hands.init((msg) => (statusEl.textContent = msg));
  } catch (err) {
    console.error(err);
    startBtn.disabled = false;
    statusEl.textContent =
      "카메라/모델 로드 실패: " +
      (err && err.name === "NotAllowedError"
        ? "카메라 권한이 거부되었습니다."
        : (err.message || err));
    return;
  }

  // 손 추적 루프 (게임 렌더와 독립적으로 실행)
  const trackLoop = () => {
    const st = hands.update();
    game.setControls(st.steer, st.brake);
    // 손 힌트 표시/숨김
    handhint.style.opacity = st.hands >= 1 ? 0 : 1;
    requestAnimationFrame(trackLoop);
  };
  requestAnimationFrame(trackLoop);

  // UI 전환 & 게임 시작
  overlay.classList.add("gone");
  setTimeout(() => overlay.classList.add("hidden"), 500);
  hud.classList.remove("hidden");
  camwrap.classList.remove("hidden");
  game.start();
});

function fmtTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec * 1000) % 1000);
  return `${m}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}
