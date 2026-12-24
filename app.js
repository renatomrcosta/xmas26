"use strict";
// Everything under data/ is AES-256-GCM encrypted. The key comes from the link's
// #fragment, which browsers never send to the server.

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const fromHash = location.hash.slice(1);
if (fromHash) {
  // Keep the key for reloads in this tab, but take it out of the address bar.
  sessionStorage.setItem("xmas-key", fromHash);
  history.replaceState(null, "", location.pathname + location.search);
}
const keyText = fromHash || sessionStorage.getItem("xmas-key");
addEventListener("hashchange", () => location.reload());

let key, manifest;
const tracks = [];
let firstTrackUrl;
const loading = [];

function showScreen(title, text, button) {
  $("screen-title").textContent = title;
  $("screen-text").textContent = text || "";
  $("screen").querySelectorAll(".extra").forEach((e) => e.remove());
  $("play").hidden = !button;
  if (button) $("play").textContent = button;
  $("screen").classList.remove("hide");
}

function base64urlBytes(text) {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function decrypt(name) {
  const res = await fetch("data/" + name);
  if (!res.ok) throw new Error("missing " + name);
  const buf = new Uint8Array(await res.arrayBuffer());
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12));
}

async function decryptUrl(name, mime) {
  return URL.createObjectURL(new Blob([await decrypt(name)], { type: mime }));
}

function loadTrack(t) {
  const m = manifest.music[t];
  if (m && !tracks[t]) tracks[t] = decryptUrl(m.src, m.mime);
  return tracks[t];
}

function load(i) {
  const s = manifest.slides[i];
  if (s?.src && !loading[i]) loading[i] = decryptUrl(s.src, s.mime);
  return loading[i];
}

// A timer that stops while paused and reports how far along it is.
let paused = false, current = null;
function startTimer() {
  if (!current || paused || current.timer != null) return;
  current.start = performance.now();
  current.timer = setTimeout(() => { const done = current.done; current = null; done(); }, current.remaining);
}
function stopTimer() {
  if (!current || current.timer == null) return;
  clearTimeout(current.timer);
  current.timer = null;
  current.remaining -= performance.now() - current.start;
}
function after(ms, done) {
  if (current) clearTimeout(current.timer);
  current = { remaining: ms, total: ms, done, timer: null };
  startTimer();
}
function timerFraction() {
  if (!current) return 1;
  const left = current.remaining - (current.timer != null ? performance.now() - current.start : 0);
  return 1 - left / current.total;
}

let playing = false, audio, video = null, index = -1, gen = 0, track = -1, trackGen = 0;

function setPaused(p) {
  if (!playing || p === paused) return;
  paused = p;
  document.body.classList.toggle("paused", p);
  $("paused").hidden = !p;
  if (p) { stopTimer(); audio.pause(); video?.pause(); }
  else { startTimer(); audio.play(); video?.play().catch(() => {}); }
}

// Phones such as iPhones ignore volume, so there the song cuts over instead of fading.
function fade(a, to, ms) {
  const from = a.volume, start = performance.now(), my = (a.fadeId = (a.fadeId || 0) + 1);
  return new Promise((done) => {
    const step = () => {
      if (a.fadeId !== my) return done();
      const t = Math.min(1, (performance.now() - start) / ms);
      a.volume = from + (to - from) * t;
      t < 1 ? requestAnimationFrame(step) : done();
    };
    step();
  });
}

// Changes the song when a chapter starts a new one. One audio element is reused, because
// phones only let a page play sound on an element that started during a tap.
async function setTrack(t = 0) {
  if (t === track) return;
  track = t;
  const my = ++trackGen;
  const url = await loadTrack(t);
  if (!audio.paused) await fade(audio, 0, 1200);
  if (my !== trackGen || !playing) return;
  audio.src = url;
  audio.volume = 0;
  if (!paused) audio.play().catch(() => {});
  fade(audio, 0.8, 1500);
}

// Shows slide i. Going back always crossfades; going forward uses the slide's transition.
async function go(i, back = false) {
  const my = ++gen;
  if (current) clearTimeout(current.timer);
  current = null;
  setPaused(false);
  i = Math.max(0, i);
  if (i >= manifest.slides.length) return finish();
  index = i;
  $("screen").classList.add("hide");
  document.body.classList.add("showing");

  const s = manifest.slides[i];
  let url;
  if (s.src) {
    try { url = await load(i); } catch { if (my === gen) go(i + 1, back); return; }
    if (my !== gen) return;
  }
  for (let j = i + 1; j <= i + 3; j++) { load(j); loadTrack(manifest.slides[j]?.track ?? 0); }
  setTrack(s.track);

  video?.pause();
  video = null;
  const el = document.createElement("div");
  el.className = `slide t-${back ? "fade" : s.transition || "fade"}` + (i % 2 ? " alt" : "");
  el.style.setProperty("--dur", manifest.photoSeconds + 2 + "s");
  let seconds = manifest.photoSeconds;
  if (s.type === "chapter") {
    el.classList.add("chapter");
    const h = document.createElement("h2");
    h.textContent = s.title;
    const p = document.createElement("p");
    p.textContent = s.subtitle;
    el.append(h, p);
    seconds = manifest.chapterSeconds;
  } else {
    const bg = document.createElement("div");
    bg.className = "bg";
    el.append(bg);
    if (s.type === "video") {
      video = document.createElement("video");
      Object.assign(video, { src: url, muted: true, playsInline: true, autoplay: true, disablePictureInPicture: true });
      video.setAttribute("controlslist", "nodownload noplaybackrate");
      el.append(video);
      seconds = manifest.maxVideoSeconds;
    } else {
      bg.style.backgroundImage = `url("${url}")`;
      const img = document.createElement("img");
      img.src = url;
      img.draggable = false;
      el.append(img);
    }
  }
  const stage = $("stage");
  stage.append(el);
  el.offsetWidth; // start the transition from the hidden state
  el.classList.add("show");
  for (const old of [...stage.children]) if (old !== el) setTimeout(() => old.remove(), 1300);

  const isChapter = s.type === "chapter";
  $("year").textContent = isChapter ? "" : s.year;
  $("caption-text").textContent = isChapter ? "" : s.caption;
  $("caption").classList.toggle("show", !isChapter);

  const next = () => { if (my === gen) go(i + 1); };
  if (video) {
    video.onended = next;
    video.onerror = next;
    // Phones in battery-saver mode may refuse to play; move on instead of showing a still frame.
    video.play().catch((e) => { if (e.name === "NotAllowedError") next(); });
  }
  after(seconds * 1000, next);
}

async function finish() {
  index = manifest.slides.length;
  video?.pause();
  video = null;
  playing = false;
  $("caption").classList.remove("show");
  document.body.classList.remove("showing");
  showScreen(manifest.ending, manifest.endingSubtitle, "↺  Watch again");
  const credit = document.createElement("p");
  credit.className = "credit extra";
  credit.textContent = "Music: " + manifest.music.map((m) => m.credit).join(" · ");
  $("screen").append(credit);
  setTimeout(() => $("stage").replaceChildren(), 1300);
  const a = audio;
  await sleep(8000);
  await fade(a, 0, 4000);
  a.pause();
}

function play() {
  $("play").hidden = true;
  document.documentElement.requestFullscreen?.().catch(() => {});
  audio?.pause();
  audio = new Audio(firstTrackUrl);
  audio.loop = true;
  audio.volume = 0;
  audio.play().catch(() => {});
  fade(audio, 0.8, 2500);
  track = manifest.slides[0]?.track ?? 0;
  trackGen++;
  playing = true;
  index = -1;
  gen++;
  showScreen(manifest.title, manifest.subtitle);
  after(3500, () => go(0));
}

// Progress bar along the bottom, with a tick at each chapter.
function drawProgress() {
  if (playing) {
    const n = manifest.slides.length;
    const f = video?.duration ? video.currentTime / Math.min(video.duration, manifest.maxVideoSeconds) : timerFraction();
    const done = index < 0 ? 0 : (index + Math.min(1, Math.max(0, f))) / n;
    $("bar").style.transform = `scaleX(${done})`;
  }
  requestAnimationFrame(drawProgress);
}

async function main() {
  if (!keyText) return showScreen("A gift is waiting", "It opens only with its special link.");
  try {
    key = await crypto.subtle.importKey("raw", base64urlBytes(keyText), "AES-GCM", false, ["decrypt"]);
    manifest = JSON.parse(new TextDecoder().decode(await decrypt("m.bin")));
  } catch {
    sessionStorage.removeItem("xmas-key");
    return showScreen("A gift is waiting", "This link doesn't open it. Try the link or QR code you were given.");
  }
  if (Date.now() > Date.parse(manifest.expiresAt)) {
    return showScreen("That's a wrap", "This little gift has ended for the season. 🎁");
  }
  document.title = manifest.title + " 🎄";
  showScreen(manifest.title, manifest.subtitle);
  load(0); load(1);
  firstTrackUrl = await loadTrack(manifest.slides[0]?.track ?? 0);
  showScreen(manifest.title, manifest.subtitle, "▶  Play");
  const hint = document.createElement("p");
  hint.className = "hint extra";
  hint.textContent = "Tap right to skip ahead, left to go back, middle to pause";
  $("screen").append(hint);
  manifest.slides.forEach((s, i) => {
    if (s.type !== "chapter") return;
    const tick = document.createElement("div");
    tick.className = "tick";
    tick.style.left = (i / manifest.slides.length) * 100 + "%";
    $("progress").append(tick);
  });
  drawProgress();
}

$("play").addEventListener("click", (e) => { e.stopPropagation(); play(); });
document.addEventListener("click", (e) => {
  if (!playing) return;
  const x = e.clientX / innerWidth;
  if (x < 1 / 3) go(index - 1, true);
  else if (x > 2 / 3) go(index + 1);
  else setPaused(!paused);
});
document.addEventListener("keydown", (e) => {
  if (!playing) return;
  if (e.key === " ") { e.preventDefault(); setPaused(!paused); }
  if (e.key === "ArrowRight") go(index + 1);
  if (e.key === "ArrowLeft") go(index - 1, true);
});
// Discourage saving: no long-press or right-click menu, no dragging media out.
for (const type of ["contextmenu", "dragstart"]) document.addEventListener(type, (e) => e.preventDefault());
// Gentle snow.
(function snow() {
  const c = $("snow"), ctx = c.getContext("2d");
  const flakes = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), r: 1 + Math.random() * 2.5, s: 0.3 + Math.random() * 0.7 }));
  function frame() {
    c.width = innerWidth; c.height = innerHeight;
    ctx.fillStyle = document.body.classList.contains("showing") ? "#ffffff55" : "#ffffffcc";
    for (const f of flakes) {
      f.y += f.s / innerHeight * 1.2;
      f.x += Math.sin(f.y * 20) * 0.0004;
      if (f.y > 1) { f.y = -0.02; f.x = Math.random(); }
      ctx.beginPath();
      ctx.arc(f.x * c.width, f.y * c.height, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    requestAnimationFrame(frame);
  }
  frame();
})();

main();
