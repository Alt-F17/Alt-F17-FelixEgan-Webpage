import { soc, TABLE, V_MIN, V_MAX, FORMULA_NAME } from "./soc.js";
import { Onewheel, bleSupported } from "./ble.js";

const $ = (id) => document.getElementById(id);
const NS = "http://www.w3.org/2000/svg";
const CX = 160, CY = 160, R = 120;
const A0 = 150, SWEEP = 240;
const CELLS = 15;
const KEY = { readings: "ow.readings", boards: "ow.boards", manual: "ow.manualV" };

const state = { volts: 54, source: "slider", shown: 0, target: 0, board: null, bundledBoards: [] };

// ---------- geometry ----------
const rad = (d) => (d * Math.PI) / 180;
const pt = (deg, r = R) => [CX + r * Math.cos(rad(deg)), CY + r * Math.sin(rad(deg))];
function arc(fromDeg, toDeg, r = R) {
  const [x0, y0] = pt(fromDeg, r), [x1, y1] = pt(toDeg, r);
  const large = toDeg - fromDeg > 180 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

// Battery color: red at 0, amber around 35, green from about 70 up. No purple, no blue.
function colorFor(p) {
  const stops = [[0, [236, 90, 79]], [20, [240, 120, 58]], [40, [240, 166, 58]], [60, [214, 200, 64]], [80, [120, 205, 90]], [100, [60, 207, 110]]];
  for (let i = 1; i < stops.length; i++) {
    if (p <= stops[i][0]) {
      const [p0, c0] = stops[i - 1], [p1, c1] = stops[i];
      const t = (p - p0) / (p1 - p0);
      const c = c0.map((v, k) => Math.round(v + (c1[k] - v) * t));
      return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
    }
  }
  return "rgb(60, 207, 110)";
}
const bandFor = (p) => (p >= 80 ? "Full enough for a long ride" : p >= 50 ? "Good" : p >= 25 ? "Plan your way home" : p > 8 ? "Low" : p > 0 ? "Very low" : "Empty");

function buildGauge() {
  $("track").setAttribute("d", arc(A0, A0 + SWEEP));
  const g = $("ticks");
  for (let p = 0; p <= 100; p += 5) {
    const major = p % 25 === 0;
    const deg = A0 + (SWEEP * p) / 100;
    const [x0, y0] = pt(deg, R - 18), [x1, y1] = pt(deg, R - (major ? 30 : 25));
    const l = document.createElementNS(NS, "line");
    l.setAttribute("x1", x0); l.setAttribute("y1", y0); l.setAttribute("x2", x1); l.setAttribute("y2", y1);
    l.setAttribute("class", major ? "tick major" : "tick");
    g.appendChild(l);
    if (major) {
      const [tx, ty] = pt(deg, R - 44);
      const t = document.createElementNS(NS, "text");
      t.setAttribute("x", tx); t.setAttribute("y", ty); t.setAttribute("class", "tick-label");
      t.textContent = p;
      g.appendChild(t);
    }
  }
}

function drawGauge(p) {
  const deg = A0 + (SWEEP * p) / 100;
  const fill = $("fill");
  if (p <= 0.2) fill.setAttribute("d", "");
  else fill.setAttribute("d", arc(A0, deg));
  const col = colorFor(p);
  fill.style.stroke = col;
  $("needle").setAttribute("transform", `rotate(${deg + 90} ${CX} ${CY})`);
  $("pct").textContent = Math.round(p);
  $("pct").style.color = p < 15 ? col : "";
}

// Smooth needle: critically damped spring toward the target.
let vel = 0, last = 0, raf = 0;
function animate(ts) {
  const dt = Math.min(0.05, (ts - (last || ts)) / 1000); last = ts;
  const k = 90, c = 2 * Math.sqrt(k);
  const a = k * (state.target - state.shown) - c * vel;
  vel += a * dt; state.shown += vel * dt;
  if (Math.abs(state.target - state.shown) < 0.02 && Math.abs(vel) < 0.02) { state.shown = state.target; vel = 0; drawGauge(state.shown); raf = 0; last = 0; return; }
  drawGauge(Math.max(0, Math.min(100, state.shown)));
  raf = requestAnimationFrame(animate);
}

function setVolts(v, source) {
  state.volts = v; state.source = source;
  const p = soc(v);
  state.target = p;
  $("volts").textContent = v.toFixed(2);
  $("cell").textContent = (v / CELLS).toFixed(3);
  $("band").textContent = bandFor(p);
  $("srcShort").textContent = source === "board" ? "Board" : "Slider";
  if (!raf) raf = requestAnimationFrame(animate);
}

// ---------- slider ----------
function syncSlider(v) {
  const s = $("slider");
  s.value = v;
  $("sliderVal").textContent = Number(v).toFixed(2);
  s.style.setProperty("--p", `${((v - V_MIN) / (V_MAX - V_MIN)) * 100}%`);
}
function initSlider() {
  const saved = parseFloat(localStorage.getItem(KEY.manual));
  const v = Number.isFinite(saved) ? saved : 54;
  syncSlider(v); setVolts(v, "slider");
  $("slider").addEventListener("input", (e) => {
    const x = parseFloat(e.target.value);
    syncSlider(x);
    localStorage.setItem(KEY.manual, String(x));
    if (state.source !== "board") setVolts(x, "slider");
  });
}

// ---------- readings ----------
const readings = () => JSON.parse(localStorage.getItem(KEY.readings) || "[]");
function renderHistory() {
  const list = readings();
  const ol = $("history"); ol.innerHTML = "";
  $("historyEmpty").hidden = list.length > 0;
  for (const r of list.slice(0, 8)) {
    const li = document.createElement("li");
    const when = new Date(r.t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    li.innerHTML = `<span class="when"></span><span></span><span class="pct-cell"></span>`;
    li.children[0].textContent = `${when}${r.s === "board" ? " · board" : ""}`;
    li.children[1].textContent = `${r.v.toFixed(2)} V`;
    li.children[2].textContent = `${Math.round(r.p)}%`;
    li.children[2].style.color = colorFor(r.p);
    ol.appendChild(li);
  }
}
$("saveBtn").addEventListener("click", () => {
  const list = readings();
  list.unshift({ t: Date.now(), v: state.volts, p: soc(state.volts), s: state.source });
  localStorage.setItem(KEY.readings, JSON.stringify(list.slice(0, 50)));
  renderHistory();
});

// ---------- saved boards (boards.json + localStorage), plain comparison ----------
const localBoards = () => JSON.parse(localStorage.getItem(KEY.boards) || "[]");
const knownIds = () => new Set([...state.bundledBoards, ...localBoards()].map((b) => b.id));
const isKnown = (id) => knownIds().has(id);
function renderBoards() {
  const ul = $("boards"); ul.innerHTML = "";
  const all = [...state.bundledBoards.map((b) => ({ ...b, bundled: true })), ...localBoards()];
  $("boardsEmpty").hidden = all.length > 0;
  for (const b of all) {
    const li = document.createElement("li");
    const label = document.createElement("span");
    label.innerHTML = `<span class="mono"></span> <span class="muted"></span>`;
    label.children[0].textContent = b.id;
    label.children[1].textContent = b.name ? ` ${b.name}` : "";
    li.appendChild(label);
    if (!b.bundled) {
      const rm = document.createElement("button");
      rm.className = "btn btn-ghost"; rm.type = "button"; rm.textContent = "Remove";
      rm.onclick = () => { localStorage.setItem(KEY.boards, JSON.stringify(localBoards().filter((x) => x.id !== b.id))); renderBoards(); };
      li.appendChild(rm);
    }
    ul.appendChild(li);
  }
}

// ---------- Bluetooth ----------
const ow = new Onewheel();
function setSource(stateName, text) { $("source").dataset.state = stateName; $("sourceText").textContent = text; }
function goManual(text) {
  state.board = null;
  $("slider").disabled = false;
  $("sliderHint").textContent = "A live board overrides the slider.";
  $("connectText").textContent = "Connect";
  $("unknown").hidden = true;
  setSource(text ? "error" : "manual", text || "Manual");
  setVolts(parseFloat($("slider").value), "slider");
}
function goLive(info) {
  state.board = info;
  $("slider").disabled = true;
  $("sliderHint").textContent = `Live from ${info.name}. Disconnect to use the slider.`;
  $("connectText").textContent = "Disconnect";
  $("unknown").hidden = true;
  $("boardHint").textContent = `${info.id} · firmware ${info.firmware} · hardware ${info.hardware}`;
  setSource("live", "Live");
  ow.startVoltage(info);
}
ow.addEventListener("voltage", (e) => { if (state.board) setVolts(e.detail, "board"); });
ow.addEventListener("status", (e) => {
  const { state: s, text } = e.detail;
  if (s === "searching" || s === "connecting") setSource("busy", text);
  if (s === "locked") { $("slider").disabled = false; $("sliderHint").textContent = text; setSource("error", "No voltage"); state.board = null; setVolts(parseFloat($("slider").value), "slider"); }
  if (s === "idle") goManual(text === "Disconnected" ? "" : text);
});

$("connectBtn").addEventListener("click", async () => {
  if (state.board || $("connectText").textContent === "Disconnect") { ow.disconnect(); goManual(""); return; }
  if (!bleSupported()) { setSource("error", "No Bluetooth"); $("boardHint").textContent = "This browser has no Web Bluetooth. Open the app in Chrome on your Pixel."; return; }
  try {
    const info = await ow.connect();
    if (isKnown(info.id)) goLive(info);
    else {
      setSource("busy", "Unknown board");
      $("unknownId").textContent = info.id;
      $("unknownMeta").textContent = `firmware ${Number.isFinite(info.firmware) ? info.firmware : "?"} · hardware ${Number.isFinite(info.hardware) ? info.hardware : "?"}`;
      $("unknown").hidden = false;
      $("connectText").textContent = "Disconnect";
    }
  } catch (err) {
    if (err && err.name === "NotFoundError") { goManual(""); return; }
    goManual("Not connected");
    $("boardHint").textContent = err?.message || "Could not connect.";
  }
});
$("addBoard").addEventListener("click", () => {
  const info = ow.info; if (!info) return;
  const list = localBoards().filter((b) => b.id !== info.id);
  list.push({ id: info.id, name: info.name, added: new Date().toISOString() });
  localStorage.setItem(KEY.boards, JSON.stringify(list));
  renderBoards(); goLive(info);
});
$("rejectBoard").addEventListener("click", () => { ow.disconnect(); goManual(""); });

// ---------- tabs ----------
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("is-active", x === t));
  $("view-dash").hidden = t.dataset.view !== "dash";
  $("view-about").hidden = t.dataset.view !== "about";
  window.scrollTo(0, 0);
}));

// ---------- about ----------
function renderAbout() {
  $("formulaName").textContent = FORMULA_NAME;
  const tb = $("tableBody");
  for (const [v, p] of TABLE) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${v.toFixed(2)} V</td><td>${p}%</td>`;
    tb.appendChild(tr);
  }
}

async function loadBundledBoards() {
  try { const r = await fetch("boards.json"); const j = await r.json(); state.bundledBoards = Array.isArray(j.boards) ? j.boards : []; }
  catch { state.bundledBoards = []; }
  renderBoards();
}

buildGauge(); renderAbout(); initSlider(); renderHistory(); loadBundledBoards();
if (!bleSupported()) $("boardHint").textContent = "This browser has no Web Bluetooth. Use Chrome on your Pixel to connect a board.";
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

window.__ow = { soc, setVolts, colorFor };
