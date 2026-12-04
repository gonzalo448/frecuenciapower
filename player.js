const STREAM = "https://server4.hostradios.com:7044/stream";
const STATS = "https://server4.hostradios.com:7044/stats?json=1";
const ART = "https://server4.hostradios.com:7044/playingart?sid=1";

const audio = document.querySelector("#audio");
const playBtn = document.querySelector("#playBtn");
const deck = document.querySelector("#deck");
const muteBtn = document.querySelector("#muteBtn");
const volume = document.querySelector("#volume");
const songTitle = document.querySelector("#songTitle");
const songArtist = document.querySelector("#songArtist");
const cover = document.querySelector("#cover");
const liveBadge = document.querySelector("#liveBadge");
const liveLabel = document.querySelector("#liveLabel");
const message = document.querySelector("#message");
const listenersEl = document.querySelector("#listeners");
const uptimeEl = document.querySelector("#uptime");
const historyList = document.querySelector("#historyList");
const viz = document.querySelector("#viz");

const BAR_COUNT = 32;
const BAR_COLORS = ["#fa225b", "#ffb020", "#e66c35", "#85a752", "#067dcc", "#7c5cff", "#2ec4b6", "#ff5d8f"];
const bars = [];
for (let i = 0; i < BAR_COUNT; i += 1) {
  const bar = document.createElement("span");
  bar.style.background = BAR_COLORS[i % BAR_COLORS.length];
  viz.appendChild(bar);
  bars.push(bar);
}

let coverKey = "";
let coverObjectUrl = "";
let wantLive = false;
let retryTimer = 0;
let currentKey = "";
const history = [];

let audioCtx = null;
let analyser = null;
let wave = null;
let levels = [];
let raf = 0;

const savedVolume = localStorage.getItem("fp-volume");
if (savedVolume !== null && Number.isFinite(Number(savedVolume))) {
  volume.value = savedVolume;
}
applyVolume();

playBtn.addEventListener("click", () => {
  if (wantLive) stop();
  else start();
});

muteBtn.addEventListener("click", () => {
  if (Number(volume.value) === 0) {
    volume.value = localStorage.getItem("fp-volume-prev") || "80";
  } else {
    localStorage.setItem("fp-volume-prev", volume.value);
    volume.value = "0";
  }
  applyVolume();
});

volume.addEventListener("input", applyVolume);

audio.addEventListener("playing", () => {
  if (!wantLive) return;
  setStatus("live", "En vivo");
  hideMessage();
  ensureGraph();
});

audio.addEventListener("waiting", () => {
  if (wantLive) setStatus("buffer", "Conectando");
});

audio.addEventListener("error", () => {
  if (!wantLive) return;
  setStatus("idle", "Sin señal");
  showMessage("No se pudo conectar. Reintentando…");
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    if (wantLive) start();
  }, 4000);
});

document.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || event.target.closest("input, button")) return;
  event.preventDefault();
  playBtn.click();
});

if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("play", start);
  navigator.mediaSession.setActionHandler("pause", stop);
}

function start() {
  wantLive = true;
  clearTimeout(retryTimer);
  setStatus("buffer", "Conectando");
  playBtn.classList.add("is-playing");
  deck.classList.add("is-playing");
  playBtn.setAttribute("aria-pressed", "true");
  playBtn.setAttribute("aria-label", "Pausar");
  audio.src = `${STREAM}?_=${Date.now()}`;
  const pending = audio.play();
  if (pending) {
    pending.catch((error) => {
      if (error && error.name === "AbortError") return;
      wantLive = false;
      playBtn.classList.remove("is-playing");
      deck.classList.remove("is-playing");
      setStatus("idle", "En espera");
      showMessage("El navegador bloqueó la reproducción. Tocá play de nuevo.");
    });
  }
}

function stop() {
  wantLive = false;
  clearTimeout(retryTimer);
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  playBtn.classList.remove("is-playing");
  deck.classList.remove("is-playing");
  playBtn.setAttribute("aria-pressed", "false");
  playBtn.setAttribute("aria-label", "Reproducir");
  setStatus("idle", "En pausa");
  hideMessage();
  cancelAnimationFrame(raf);
  idleBars();
}

function applyVolume() {
  const value = Number(volume.value);
  audio.volume = value / 100;
  muteBtn.classList.toggle("is-muted", value === 0);
  muteBtn.setAttribute("aria-label", value === 0 ? "Activar sonido" : "Silenciar");
  localStorage.setItem("fp-volume", String(value));
}

function setStatus(mode, label) {
  liveBadge.classList.toggle("is-live", mode === "live");
  liveBadge.classList.toggle("is-buffer", mode === "buffer");
  liveLabel.textContent = label;
}

function showMessage(text) {
  message.hidden = false;
  message.textContent = text;
}

function hideMessage() {
  message.hidden = true;
  message.textContent = "";
}

function parseSong(raw) {
  const text = String(raw || "").trim();
  if (!text) return { artist: "Frecuencia Power", title: "Música en vivo" };
  const parts = text.split(" - ").map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 3 && /^\d+$/.test(parts[0])) {
    return { artist: parts[1], title: parts.slice(2).join(" - ") };
  }
  if (parts.length >= 2) {
    return { artist: parts[0], title: parts.slice(1).join(" - ") };
  }
  return { artist: "Frecuencia Power", title: text };
}

function formatUptime(seconds) {
  const total = Number(seconds);
  if (!Number.isFinite(total) || total < 0) return "—";
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours >= 48) {
    const days = Math.floor(hours / 24);
    return `${days} días al aire`;
  }
  if (hours > 0) return `${hours} h ${minutes} min al aire`;
  return `${minutes} min al aire`;
}

function remember(song) {
  const key = `${song.artist}|${song.title}`;
  if (key === currentKey) return;
  if (currentKey) {
    history.unshift(currentKey);
    if (history.length > 6) history.pop();
    renderHistory();
  }
  currentKey = key;
}

function renderHistory() {
  if (!history.length) {
    historyList.innerHTML = '<li class="empty">Todavía no hay temas en esta sesión.</li>';
    return;
  }
  historyList.replaceChildren();
  history.forEach((key) => {
    const [artist, title] = key.split("|");
    const item = document.createElement("li");
    const name = document.createElement("span");
    const who = document.createElement("span");
    name.textContent = title;
    who.className = "who";
    who.textContent = artist;
    item.append(name, who);
    historyList.append(item);
  });
}

function updateMediaSession(song, artwork) {
  if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: song.title,
    artist: song.artist,
    album: "Frecuencia Power",
    artwork: artwork ? [{ src: artwork }] : [],
  });
}

function showCover(src) {
  if (coverObjectUrl && coverObjectUrl !== src) {
    URL.revokeObjectURL(coverObjectUrl);
    coverObjectUrl = "";
  }
  if (src.startsWith("blob:")) coverObjectUrl = src;
  cover.src = src;
  cover.hidden = false;
  cover.alt = `Carátula de ${songTitle.textContent}`;
}

function hideCover() {
  if (coverObjectUrl) {
    URL.revokeObjectURL(coverObjectUrl);
    coverObjectUrl = "";
  }
  cover.removeAttribute("src");
  cover.hidden = true;
  cover.alt = "";
}

async function streamArt() {
  try {
    const response = await fetch(`${ART}&_=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) return "";
    const blob = await response.blob();
    if (!blob.type.startsWith("image/") || blob.size < 200) return "";
    return URL.createObjectURL(blob);
  } catch {
    return "";
  }
}

async function itunesArt(song) {
  const term = encodeURIComponent(`${song.artist} ${song.title}`);
  const response = await fetch(
    `https://itunes.apple.com/search?term=${term}&entity=song&limit=1`
  );
  if (!response.ok) return "";
  const data = await response.json();
  const url = data.results && data.results[0] && data.results[0].artworkUrl100;
  return url ? url.replace("100x100bb", "600x600bb") : "";
}

async function updateCover(song) {
  const key = `${song.artist}|${song.title}`;
  if (key === coverKey) return;
  coverKey = key;

  const fromStream = await streamArt();
  if (coverKey !== key) return;
  if (fromStream) {
    showCover(fromStream);
    updateMediaSession(song, fromStream);
    return;
  }

  if (song.artist === "Frecuencia Power" || /^(PROMO|SPOT|AVISO|TANDA)\b/i.test(`${song.artist} ${song.title}`)) {
    hideCover();
    updateMediaSession(song, "");
    return;
  }

  try {
    const found = await itunesArt(song);
    if (coverKey !== key) return;
    if (found) showCover(found);
    else hideCover();
    updateMediaSession(song, found);
  } catch {
    if (coverKey === key) hideCover();
  }
}

async function refreshStats() {
  try {
    const response = await fetch(`${STATS}&_=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    const song = parseSong(data.songtitle);
    songTitle.textContent = song.title;
    songArtist.textContent = song.artist;
    document.title = `${song.title} — Frecuencia Power`;
    remember(song);
    updateMediaSession(song, "logo.png");

    const listeners = Number(data.currentlisteners);
    listenersEl.textContent = Number.isFinite(listeners)
      ? `${listeners} ${listeners === 1 ? "oyente" : "oyentes"}`
      : "— oyentes";
    uptimeEl.textContent = formatUptime(data.streamuptime);

    const bitrate = data.bitrate ? `${data.bitrate} kbps` : "128 kbps";
    document.querySelector("#techLine").textContent = `${bitrate} · MP3`;
  } catch {
    /* El stream puede seguir sonando aunque falle el título. */
  }
}

function ensureGraph() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  if (!audioCtx) {
    audioCtx = new AudioContextClass();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.75;
    wave = new Uint8Array(analyser.fftSize);
    levels = bars.map(() => 0.2);
    const source = audioCtx.createMediaElementSource(audio);
    source.connect(analyser);
    analyser.connect(audioCtx.destination);
  }
  if (audioCtx.state === "suspended") audioCtx.resume();
  cancelAnimationFrame(raf);
  draw();
}

function draw() {
  raf = requestAnimationFrame(draw);
  if (!analyser || !wantLive) {
    idleBars();
    return;
  }
  analyser.getByteTimeDomainData(wave);
  const step = Math.floor(wave.length / bars.length);
  for (let i = 0; i < bars.length; i += 1) {
    let peak = 0;
    const start = i * step;
    for (let j = 0; j < step; j += 1) {
      peak = Math.max(peak, Math.abs(wave[start + j] - 128));
    }
    const target = Math.min(1, 0.16 + (peak / 90));
    levels[i] = levels[i] * 0.45 + target * 0.55;
    bars[i].style.transform = `scaleY(${levels[i]})`;
  }
}

function idleBars() {
  bars.forEach((bar, index) => {
    const wave = 0.18 + Math.abs(Math.sin(index * 0.55)) * 0.22;
    bar.style.transform = `scaleY(${wave})`;
  });
}

const splash = document.querySelector("#splash");

function closeSplash() {
  if (!splash || splash.classList.contains("is-out")) return;
  splash.classList.add("is-out");
  setTimeout(() => splash.remove(), 480);
}

splash.addEventListener("click", closeSplash);
setTimeout(closeSplash, 2400);

const installBtn = document.querySelector("#installBtn");
const installHelp = document.querySelector("#installHelp");
let deferredInstall = null;

const installed = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
if (installed) installBtn.hidden = true;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstall = event;
  installBtn.hidden = false;
});

window.addEventListener("appinstalled", () => {
  installBtn.hidden = true;
  installHelp.hidden = true;
});

installBtn.addEventListener("click", async () => {
  if (deferredInstall) {
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null;
    return;
  }
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  installHelp.hidden = false;
  installHelp.textContent = ios
    ? "En iPhone o iPad: tocá Compartir y después «Agregar a inicio»."
    : "En la computadora o Android: abrí el menú del navegador y elegí «Instalar aplicación» o «Agregar a pantalla principal».";
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

idleBars();
refreshStats();
setInterval(refreshStats, 12000);
