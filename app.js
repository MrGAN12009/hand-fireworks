'use strict';
const byId = id => document.getElementById(id);
const video = byId('video');
const canvas = byId('canvas');
const context = canvas.getContext('2d');
const start = byId('start');
const stopButton = byId('stop');
const statusLabel = byId('status');
const placeholder = byId('placeholder');
const message = byId('message');
const hint = message.textContent;
let generation = 0;
const points = byId('points');
const gesture = byId('gesture');
const vision = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const modelAssetPath = 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task';
const names = {
  Closed_Fist: 'Кулак', Open_Palm: 'Открытая ладонь', Pointing_Up: 'Указательный палец вверх',
  Thumb_Down: 'Большой палец вниз', Thumb_Up: 'Большой палец вверх', Victory: 'Победа', ILoveYou: 'Я тебя люблю'
};
let recognizer = null;
let frameId = null;
let landmarks = [];
let loading = Promise.resolve();

function toCanvas(landmark) {
  return { x: (1 - landmark.x) * canvas.width, y: landmark.y * canvas.height };
}

const snow = {
  holdMs: 500,
  maxDistance: 0.055,
  maxFlakes: 320,
  perSecond: 42
};
const flakes = [];
let anchor = null;

const wave = { windowMs: 400, gapMs: 200, distance: 0.25, cooldownMs: 1000 };
const samples = [];
let blockedUntil = 0;
let burstCount = 0;
const sparks = [];
const counter = byId('bursts');

function detectWave(name, point, now) {
  if (name !== 'Open_Palm' || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) {
    samples.length = 0;
    return false;
  }
  if (now < blockedUntil) return false;
  if (samples.length && now - samples.at(-1).time > wave.gapMs) samples.length = 0;
  while (samples.length && now - samples[0].time > wave.windowMs) samples.shift();
  const { x, y } = point;
  samples.push({ x, y, time: now });
  if (samples.length < 3) return false;
  for (let i = 0; i < samples.length - 1; i++) {
    const dx = Math.abs(x - samples[i].x);
    const dy = Math.abs(y - samples[i].y);
    if (dx + Number.EPSILON >= wave.distance && dx > dy + Number.EPSILON) {
      samples.length = 0;
      blockedUntil = now + wave.cooldownMs;
      return true;
    }
  }
  return false;
}

function launchBurst(point) {
  anchor = null;
  counter.textContent = String(++burstCount);
  const origin = toCanvas(point);
  const scale = Math.min(canvas.width, canvas.height);
  for (let i = 0; i < 96; i++) {
    const angle = (i + Math.random()) * Math.PI * 2 / 96;
    const speed = scale * (0.2 + Math.random() * 0.62);
    sparks.push({ ...origin, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      age: 0, life: 0.75 + Math.random() * 0.65, width: scale * (0.002 + Math.random() * 0.004),
      color: ['#ffb31a', '#ffda54', '#fff3b0'][i % 3] });
  }
}

function drawSparks(dt) {
  if (!sparks.length) return;
  const drag = Math.exp(-2.4 * dt);
  const gravity = Math.min(canvas.width, canvas.height) * 0.62;
  context.save();
  context.globalCompositeOperation = 'lighter';
  context.lineCap = 'round';
  context.shadowColor = '#ffad12';
  context.shadowBlur = 6;
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.age += dt;
    if (s.age >= s.life) {
      sparks.splice(i, 1);
      continue;
    }
    s.vx *= drag;
    s.vy = s.vy * drag + gravity * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    const trail = Math.min(s.age, 0.045);
    context.globalAlpha = (1 - s.age / s.life) ** 1.5;
    context.strokeStyle = s.color;
    context.lineWidth = s.width;
    context.beginPath();
    context.moveTo(s.x - s.vx * trail, s.y - s.vy * trail);
    context.lineTo(s.x, s.y);
    context.stroke();
  }
  context.restore();
}

const light = { lifeMs: 2000, gapMs: 200 };
const ink = [];
let lastTip = null;

function updateLight(name, tip, now) {
  if (name !== 'Pointing_Up' || !Number.isFinite(tip?.x) || !Number.isFinite(tip?.y)) {
    lastTip = null;
    return;
  }
  const end = toCanvas(tip);
  const start = lastTip && now - lastTip.time <= light.gapMs ? lastTip.position : null;
  ink.push({ start, end, time: now });
  lastTip = { position: end, time: now };
}

function drawLight(now) {
  if (lastTip && now - lastTip.time > light.gapMs) lastTip = null;
  while (ink.length && now - ink[0].time >= light.lifeMs) ink.shift();
  if (!ink.length) return;
  const unit = Math.max(1, Math.min(canvas.width, canvas.height) / 480);
  context.save();
  context.lineCap = 'round';
  context.shadowColor = '#ffad00';
  // Сначала ореол всего рисунка, затем светлая сердцевина поверх него.
  for (const core of [false, true]) {
    context.lineWidth = (core ? 2 : 6) * unit;
    context.shadowBlur = (core ? 3 : 13) * unit;
    context.strokeStyle = context.fillStyle = core ? '#fffbe0' : '#ffb916';
    for (const { start, end, time } of ink) {
      const remaining = 1 - (now - time) / light.lifeMs;
      context.globalAlpha = remaining * remaining * (3 - 2 * remaining) * (core ? 1 : 0.65);
      if (start) {
        context.beginPath();
        context.moveTo(start.x, start.y);
        context.lineTo(end.x, end.y);
        context.stroke();
      }
      context.beginPath();
      context.arc(end.x, end.y, (core ? 2 : 4) * unit, 0, Math.PI * 2);
      context.fill();
    }
  }
  context.restore();
}

const victory = { durationMs: 3000, absenceMs: 200 };
const confetti = [];
let victoryHeld = false;
let missingSince = null;

function updateVictory(name, hand, now) {
  if (!hand.length) {
    missingSince ??= now;
    if (now - missingSince >= victory.absenceMs) victoryHeld = false;
    return;
  }
  // Даже если между пропажей и возвращением не было других измерений.
  if (missingSince !== null && now - missingSince >= victory.absenceMs) victoryHeld = false;
  missingSince = null;
  if (name !== 'Victory') {
    victoryHeld = false;
    return;
  }
  if (victoryHeld) return;
  const index = hand[8], middle = hand[12];
  if (![index?.x, index?.y, middle?.x, middle?.y].every(Number.isFinite)) return;
  victoryHeld = true;
  launchConfetti(toCanvas({
    x: (index.x + middle.x) / 2,
    y: Math.max(0.02, Math.min(index.y, middle.y) - 0.025)
  }), now);
}

function launchConfetti(origin, now) {
  const colors = ['#ff527e', '#ffd540', '#4df5ca', '#6ebaff', '#c88aff', '#ff8a3d'];
  const scale = Math.min(canvas.width, canvas.height);
  for (let i = 0; i < 84; i++) {
    const angle = ((i + Math.random()) / 84 - 0.5) * 2.45;
    const speed = scale * (0.63 + Math.random() * 0.68);
    confetti.push({ origin, born: now, color: colors[i % colors.length],
      vx: speed * Math.sin(angle), lift: speed * Math.cos(angle),
      fall: canvas.height * (0.22 + Math.random() * 0.25),
      size: scale * (0.009 + Math.random() * 0.011),
      spin: (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 8),
      phase: Math.random() * Math.PI * 2 });
  }
}

function drawConfetti(now) {
  for (let i = confetti.length - 1; i >= 0; i--) {
    const c = confetti[i];
    const age = now - c.born;
    if (age >= victory.durationMs) {
      confetti.splice(i, 1);
      continue;
    }
    // Сопротивление воздуха гасит разлёт, затем преобладает падение.
    const t = age / 1000;
    const travel = (1 - Math.exp(-3 * t)) / 3;
    const sway = Math.sin(c.phase + 4 * t) - Math.sin(c.phase);
    const x = c.origin.x + c.vx * travel + c.size * 1.6 * sway;
    const y = c.origin.y - c.lift * travel + c.fall * (t - travel);
    const turn = c.phase + c.spin * t;
    context.save();
    context.translate(x, y);
    context.rotate(turn);
    context.scale(0.15 + 0.85 * Math.abs(Math.cos(turn * 1.3)), 1);
    context.globalAlpha = Math.min(1, (victory.durationMs - age) / 350);
    context.fillStyle = c.color;
    context.fillRect(-c.size / 2, -c.size, c.size, 2 * c.size);
    context.restore();
  }
}

function resetEffects() {
  confetti.length = 0;
  victoryHeld = false;
  missingSince = null;
  ink.length = 0;
  lastTip = null;
  samples.length = 0;
  sparks.length = 0;
  anchor = null;
  flakes.length = 0;
}

function updatePalm(name, point, now) {
  if (name === 'Closed_Fist') return resetEffects();
  if (detectWave(name, point, now)) return launchBurst(point);
  if (name !== 'Open_Palm' || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) {
    anchor = null;
    return;
  }
  const { x, y } = point;
  // Сравниваем с началом удержания, а не с предыдущим кадром.
  if (!anchor || Math.hypot(x - anchor.x, y - anchor.y) > snow.maxDistance) {
    anchor = { x, y, since: now, emitted: 0 };
    return;
  }
  const elapsed = now - anchor.since - snow.holdMs;
  if (elapsed < 0) return;
  // Снег появляется только на свежем результате, без залпа после паузы.
  const due = 1 + Math.floor(elapsed * snow.perSecond / 1000);
  const count = Math.min(due - anchor.emitted, 6, snow.maxFlakes - flakes.length);
  anchor.emitted = due;
  for (let i = 0; i < count; i++) {
    flakes.push({
      x: Math.random(), y: 0, radius: 0.002 + Math.random() * 0.005,
      speed: 0.095 + Math.random() * 0.16,
      phase: Math.random() * Math.PI * 2, frequency: 0.8 + Math.random() * 1.4
    });
  }
}

function drawScene(dt, now = performance.now()) {
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#f4fbff';
  for (let i = flakes.length - 1; i >= 0; i--) {
    const f = flakes[i];
    f.y += f.speed * dt;
    f.phase += f.frequency * dt;
    if (f.y - f.radius > 1) {
      flakes.splice(i, 1);
      continue;
    }
    const sway = Math.min(0.016, f.x, 1 - f.x) * Math.sin(f.phase);
    const { x, y } = toCanvas({ x: f.x + sway, y: f.y });
    context.globalAlpha = 0.42 + f.radius * 75;
    context.beginPath();
    context.arc(x, y, f.radius * canvas.height, 0, Math.PI * 2);
    context.fill();
  }
  context.globalAlpha = 1;
  drawSparks(dt);
  drawConfetti(now);
  drawLight(now);
  drawPoints();
}

function drawPoints() {
  if (!points.checked) return;
  const radius = Math.max(3, Math.min(canvas.width, canvas.height) / 115);
  context.fillStyle = '#d0ff63';
  context.strokeStyle = '#101400';
  context.lineWidth = radius / 3;
  for (const point of landmarks) {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) continue;
    const { x, y } = toCanvas(point);
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
    context.stroke();
  }
}


function renderResult(result, now) {
  landmarks = result?.landmarks?.[0] ?? [];
  const best = result?.gestures?.[0]?.[0];
  const name = best?.categoryName;
  updateVictory(name, landmarks, now);
  updatePalm(name, landmarks[9], now);
  updateLight(name, landmarks[8], now);
  if (!landmarks.length) gesture.textContent = 'Руки не видно';
  else if (!name || name === 'None' || name === 'Unknown') gesture.textContent = 'Рука видна, жест не определён';
  else {
    const score = Number.isFinite(best.score) ? ` · ${Math.round(best.score * 100)}%` : '';
    gesture.textContent = (names[name] || name) + score;
  }
}

function recognitionError(resource, error) {
  console.error(resource, error);
  shutdown();
  show('error', 'Ошибка распознавания', resource);
}

function run(request) {
  let previous = performance.now();
  let lastTime = -1;
  let lastCall = -Infinity;
  function frame() {
    if (request !== generation) return;
    const now = performance.now();
    if (video.readyState >= 2 && video.currentTime !== lastTime && now - lastCall >= 50) {
      lastTime = video.currentTime;
      lastCall = now;
      try {
        renderResult(recognizer.recognizeForVideo(video, performance.now()), now);
      } catch (error) {
        return recognitionError('Не удалось обработать видеокадр. Включите камеру заново.', error);
      }
    }
    drawScene((now - previous) / 1000, now);
    previous = now;
    frameId = requestAnimationFrame(frame);
  }
  frameId = requestAnimationFrame(frame);
}

async function initRecognition(request) {
  if (request !== generation) return;
  let resource = 'библиотеку MediaPipe';
  try {
    statusLabel.textContent = 'Загрузка MediaPipe…';
    const { FilesetResolver, GestureRecognizer } = await import(`${vision}/vision_bundle.mjs`);
    if (request !== generation) return;
    resource = 'среду WASM';
    statusLabel.textContent = 'Подготовка WASM…';
    const files = await FilesetResolver.forVisionTasks(`${vision}/wasm`);
    if (request !== generation) return;
    resource = 'модель жестов';
    statusLabel.textContent = 'Загрузка WASM и модели жестов…';
    const model = await GestureRecognizer.createFromOptions(files, {
      baseOptions: { modelAssetPath }, runningMode: 'VIDEO', numHands: 1
    });
    if (request !== generation) return model.close();
    recognizer = model;
    statusLabel.dataset.state = 'ready';
    statusLabel.textContent = 'Распознавание включено';
    run(request);
  } catch (error) {
    if (request !== generation) return;
    // При сетевом сбое Chrome даёт одинаковый TypeError для WASM и модели.
    if (/wasm|webassembly/i.test(String(error)) || error?.stack?.includes('/wasm/') ||
        error?.target?.src?.includes('/wasm/')) resource = 'среду WASM';
    recognitionError(`Не удалось загрузить ${resource}. Проверьте подключение и повторите попытку.`, error);
  }
}

function show(state, label, text = '') {
  statusLabel.dataset.state = state;
  statusLabel.textContent = label;
  placeholder.hidden = state === 'live';
  message.textContent = text;
  start.disabled = state === 'pending' || state === 'live';
  stopButton.disabled = !start.disabled;
}

function syncSize() {
  if (!video.srcObject || !video.videoWidth || !video.videoHeight) return;
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
}
video.addEventListener('loadedmetadata', syncSize);
video.addEventListener('resize', syncSize);

function release(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

function shutdown() {
  generation++;
  if (frameId !== null) cancelAnimationFrame(frameId);
  frameId = null;
  landmarks = [];
  resetEffects();
  blockedUntil = 0;
  burstCount = 0;
  counter.textContent = '0';
  gesture.textContent = 'Жест: —';
  try { recognizer?.close(); } catch (error) { console.error(error); }
  recognizer = null;
  release(video.srcObject);
  video.srcObject = null;
  context.clearRect(0, 0, canvas.width, canvas.height);
  show('idle', 'Камера выключена', hint);
}

function fail(name) {
  const errors = {
    NotAllowedError: 'Доступ к камере запрещён. Разрешите его в настройках сайта и системы.',
    NotFoundError: 'Камера не найдена. Подключите её и попробуйте снова.',
    NotReadableError: 'Не удалось получить изображение. Закройте другие приложения, использующие камеру, и повторите попытку.',
    Unsupported: 'Камера недоступна в этом браузере. Откройте локальную страницу в Safari или Chrome.'
  };
  shutdown();
  show('error', 'Ошибка камеры', errors[name] || 'Не удалось включить камеру. Проверьте подключение и повторите попытку.');
}

start.addEventListener('click', async () => {
  if (start.disabled) return;
  if (!navigator.mediaDevices?.getUserMedia) return fail('Unsupported');
  const request = ++generation;
  show('pending', 'Подключение…', 'Разрешите браузеру доступ к камере');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: "user"}, audio: false});
    // Разрешение может прийти уже после остановки или ухода со страницы.
    if (request !== generation) return release(stream);
    video.srcObject = stream;
    for (const track of stream.getTracks()) {
      track.addEventListener('ended', () => {
        if (request === generation) fail('NotReadableError');
      }, {once: true});
    }
    await video.play();
    if (request !== generation) return;
    show('live', 'Подготовка распознавания…');
    // Не запускаем две инициализации WASM одновременно при быстром перезапуске.
    loading = loading.then(() => initRecognition(request));
  } catch (error) {
    if (request === generation) fail(error.name);
  }
});
stopButton.addEventListener('click', shutdown);
window.addEventListener('pagehide', shutdown);