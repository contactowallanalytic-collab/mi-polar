// Mi Polar: resumen de hoy (sueño, pasos, kcal y pulso) con Polar AccessLink.
// No guarda nada en el servidor: el token de cada persona va cifrado en su propia cookie.
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const env = process.env;
const PORT = env.PORT || 3000;
const BASE = (env.BASE_URL || env.RENDER_EXTERNAL_URL || "http://localhost:" + PORT).replace(/\/$/, "");
const ID = env.POLAR_CLIENT_ID;
const SECRET = env.POLAR_CLIENT_SECRET;
const API = "https://www.polaraccesslink.com/v3";
const TZ = "Europe/Madrid";

const key = () => crypto.createHash("sha256").update("mi-polar:" + SECRET).digest();
function seal(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}
function open(value) {
  try {
    const b = Buffer.from(value, "base64url");
    const d = crypto.createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch { return null; }
}

const cookies = req => Object.fromEntries((req.headers.cookie || "").split(";").map(c => {
  const i = c.indexOf("=");
  return i < 0 ? ["", ""] : [c.slice(0, i).trim(), c.slice(i + 1).trim()];
}));
const cookie = (name, value, maxAge) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${BASE.startsWith("https") ? "; Secure" : ""}`;

const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
const nice = d => new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(d + "T12:00:00Z"));
const fmt = n => Number.isFinite(n) ? new Intl.NumberFormat("es-ES", { useGrouping: "always" }).format(Math.round(n)) : "–";
const hm = s => Number.isFinite(s) && s > 0 ? `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, "0")} min` : "–";

async function get(token, path) {
  const r = await fetch(API + path, { headers: { Authorization: "Bearer " + token, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  if (r.status === 204 || r.status === 404) return null;
  if (r.status === 401) throw Object.assign(new Error("sesion"), { auth: true });
  if (!r.ok) throw new Error("Polar respondió " + r.status);
  return r.json();
}

// Cada bloque falla por separado: si no hay pulso, el sueño se sigue viendo.
async function summary(token) {
  const day = today();
  const results = await Promise.allSettled([
    get(token, "/users/sleep"),
    get(token, "/users/activities"),
    get(token, "/users/continuous-heart-rate/" + day),
  ]);
  if (results.some(r => r.status === "rejected" && r.reason.auth)) throw Object.assign(new Error("sesion"), { auth: true });
  const [sleep, acts, heart] = results.map(r => r.status === "fulfilled" ? r.value : null);
  const failed = results.some(r => r.status === "rejected");

  const night = [...(sleep?.nights || [])].sort((a, b) => String(a.date).localeCompare(String(b.date))).pop() || null;
  const list = Array.isArray(acts) ? acts : acts?.activities || [];
  const dates = list.map(a => String(a.start_time || a.date || "").slice(0, 10)).filter(Boolean).sort();
  const actDay = dates.includes(day) ? day : dates.pop() || null;
  const ofDay = list.filter(a => String(a.start_time || a.date || "").startsWith(actDay));
  const total = k => ofDay.length ? ofDay.reduce((s, a) => s + (Number(a[k]) || 0), 0) : NaN;
  const samples = (heart?.heart_rate_samples || []).filter(s => s.heart_rate > 0)
    .sort((a, b) => String(a.sample_time).localeCompare(String(b.sample_time)));
  const rates = samples.map(s => s.heart_rate);

  return {
    day, failed,
    sleep: night && {
      date: night.date,
      deep: night.deep_sleep, light: night.light_sleep, rem: night.rem_sleep,
      total: (night.deep_sleep || 0) + (night.light_sleep || 0) + (night.rem_sleep || 0) + (night.unrecognized_sleep_stage || 0),
      score: night.sleep_score,
    },
    activity: actDay && { date: actDay, steps: total("steps"), calories: total("calories"), active: total("active_calories") },
    heart: rates.length ? {
      last: rates[rates.length - 1], at: String(samples[samples.length - 1].sample_time).slice(0, 5),
      min: Math.min(...rates), max: Math.max(...rates),
    } : null,
  };
}

const page = body => `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black">
<meta name="apple-mobile-web-app-title" content="Mi Polar">
<meta name="theme-color" content="#0b0d12">
<title>Mi Polar</title><style>
*{box-sizing:border-box;margin:0}
body{background:#0b0d12;color:#f2f4f8;font:16px -apple-system,system-ui,sans-serif;padding:max(20px,env(safe-area-inset-top)) 16px 32px;max-width:480px;margin:auto}
h1{font-size:28px}.date,.sub{color:#9aa3b5}.date{margin:4px 0 20px;text-transform:capitalize}
.card{background:#161a23;border-radius:20px;padding:18px;margin-bottom:12px}
.label{font-size:14px;font-weight:600;margin-bottom:6px}.big{font-size:40px;font-weight:700;line-height:1.1}
.sub{font-size:14px;margin-top:6px}.two{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.bar{display:flex;height:10px;border-radius:5px;overflow:hidden;margin-top:12px;background:#252b38}
.sleep .label{color:#9d8cff}.steps .label{color:#4fd1a5}.kcal .label{color:#ffad5c}.hr .label{color:#ff6b7d}
a.btn{display:block;text-align:center;background:#f2f4f8;color:#0b0d12;font-weight:600;text-decoration:none;padding:14px;border-radius:14px;margin-top:20px}
a.link{display:block;text-align:center;color:#9aa3b5;margin-top:18px;font-size:14px}
</style></head><body>${body}</body></html>`;

function dashboard(d) {
  const old = date => date && date !== d.day ? ` · del ${esc(nice(date))}` : "";
  const s = d.sleep, a = d.activity, h = d.heart;
  const part = (v, color) => s && s.total ? `<i style="width:${(100 * (v || 0) / s.total).toFixed(1)}%;background:${color}"></i>` : "";
  return page(`<h1>Hoy</h1><p class="date">${esc(nice(d.day))}</p>
<section class="card sleep"><p class="label">Sueño${s ? old(s.date) : ""}</p>
<p class="big">${s ? hm(s.total) : "–"}</p>
<div class="bar">${part(s?.deep, "#5b47d6")}${part(s?.rem, "#9d8cff")}${part(s?.light, "#c9bfff")}</div>
<p class="sub">${s ? `Profundo ${hm(s.deep)} · REM ${hm(s.rem)} · Ligero ${hm(s.light)}${Number.isFinite(s.score) ? ` · Puntuación ${fmt(s.score)}/100` : ""}` : "Sin datos de sueño todavía"}</p></section>
<div class="two">
<section class="card steps"><p class="label">Pasos</p><p class="big">${fmt(a?.steps)}</p><p class="sub">${a ? "Actividad" + old(a.date) : "Sin datos"}</p></section>
<section class="card kcal"><p class="label">Kcal</p><p class="big">${fmt(a?.calories)}</p><p class="sub">${a ? fmt(a.active) + " activas" + old(a.date) : "Sin datos"}</p></section>
</div>
<section class="card hr"><p class="label">Frecuencia cardiaca</p>
<p class="big">${h ? fmt(h.last) + " ppm" : "–"}</p>
<p class="sub">${h ? `A las ${esc(h.at)} · mínima ${fmt(h.min)} · máxima ${fmt(h.max)}` : "Sin datos de hoy"}</p></section>
${d.failed ? '<p class="sub">Polar no ha devuelto algún dato. Prueba a actualizar.</p>' : ""}
<a class="btn" href="/">Actualizar</a><a class="link" href="/widget">Poner widget en el iPhone</a><a class="link" href="/salir">Cerrar sesión</a>`);
}

// La clave del widget es distinta de la cookie: solo sirve para leer el resumen.
const widgetPage = token => {
  const code = fs.readFileSync(path.join(__dirname, "widget.scriptable.js"), "utf8")
    .replace("__BASE__", () => BASE).replace("__CLAVE__", () => seal("w:" + token));
  return page(`<h1>Widget</h1><p class="sub">Para iPhone, con la app Scriptable</p>
<div class="card" style="margin-top:16px"><p>1. Instala <b>Scriptable</b> desde la App Store.</p>
<p class="sub">2. Toca aquí abajo en «Copiar código».</p>
<p class="sub">3. En Scriptable toca +, pega el código y llama al script Mi Polar.</p>
<p class="sub">4. En la pantalla de inicio añade un widget de Scriptable, mantenlo pulsado, «Editar widget» y en Script elige Mi Polar.</p></div>
<textarea id="code" readonly rows="4" style="width:100%;background:#161a23;color:#9aa3b5;border:0;border-radius:12px;padding:10px;font-size:11px">${esc(code)}</textarea>
<a class="btn" href="#" id="copy">Copiar código</a>
<p class="sub">El código lleva tu clave personal. No lo compartas ni lo pegues en ningún chat.</p>
<a class="link" href="/">Volver</a>
<script>document.getElementById("copy").onclick=async e=>{e.preventDefault();const t=document.getElementById("code");try{await navigator.clipboard.writeText(t.value)}catch{t.select();document.execCommand("copy")}e.target.textContent="Copiado"}</script>`);
};

const welcome = msg => page(`<h1>Mi Polar</h1><p class="sub">Tu sueño, pasos, kcal y pulso</p>
${msg ? `<p class="card">${esc(msg)}</p>` : ""}<a class="btn" href="/entrar">Entrar con Polar</a>`);

function send(res, status, html, headers = {}) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", ...headers });
  res.end(html);
}
const redirect = (res, to, set) => send(res, 302, "", { Location: to, ...(set ? { "Set-Cookie": set } : {}) });

async function handle(req, res) {
  const url = new URL(req.url, BASE);
  if (url.pathname === "/salud") return send(res, 200, "ok");
  if (!ID || !SECRET) return send(res, 200, page('<h1>Mi Polar</h1><p class="card">Faltan las dos claves de Polar en Render (POLAR_CLIENT_ID y POLAR_CLIENT_SECRET).</p>'));
  const jar = cookies(req);

  if (url.pathname === "/datos") {
    const json = (status, body) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); };
    const plain = open((req.headers.authorization || "").replace(/^Bearer /, ""));
    if (!plain || !plain.startsWith("w:")) return json(401, { error: "clave no valida" });
    try { return json(200, await summary(plain.slice(2))); }
    catch (e) { return json(e.auth ? 401 : 502, { error: "sin datos" }); }
  }

  if (url.pathname === "/entrar") {
    const state = crypto.randomBytes(16).toString("hex");
    const q = new URLSearchParams({ response_type: "code", client_id: ID, redirect_uri: BASE + "/callback", state });
    return redirect(res, "https://flow.polar.com/oauth2/authorization?" + q, cookie("estado", state, 600));
  }

  if (url.pathname === "/callback") {
    const code = url.searchParams.get("code");
    if (!code || !jar.estado || url.searchParams.get("state") !== jar.estado) return send(res, 400, welcome("No se ha podido entrar. Inténtalo otra vez."));
    const r = await fetch("https://polarremote.com/v2/oauth2/token", {
      method: "POST",
      headers: { Authorization: "Basic " + Buffer.from(ID + ":" + SECRET).toString("base64"), "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json;charset=UTF-8" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: BASE + "/callback" }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) return send(res, 502, welcome("Polar no ha aceptado la entrada. Revisa las claves en Render."));
    const t = await r.json();
    // Alta del usuario en el client. 409 significa que ya estaba.
    const reg = await fetch(API + "/users", {
      method: "POST",
      headers: { Authorization: "Bearer " + t.access_token, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ "member-id": "mi-polar-" + t.x_user_id }),
      signal: AbortSignal.timeout(20000),
    });
    if (!reg.ok && reg.status !== 409) return send(res, 502, welcome("Polar no ha podido dar de alta la cuenta (" + reg.status + ")."));
    return redirect(res, "/", cookie("sesion", seal(t.access_token), 31536000));
  }

  if (url.pathname === "/widget") {
    const t = jar.sesion && open(jar.sesion);
    return t ? send(res, 200, widgetPage(t)) : redirect(res, "/");
  }

  if (url.pathname === "/salir") return redirect(res, "/", cookie("sesion", "", 0));
  if (url.pathname !== "/") return send(res, 404, page("<h1>No existe</h1>"));

  const token = jar.sesion && open(jar.sesion);
  if (!token) return send(res, 200, welcome());
  try {
    return send(res, 200, dashboard(await summary(token)));
  } catch (e) {
    if (e.auth) return send(res, 200, welcome("La sesión ha caducado. Vuelve a entrar."), { "Set-Cookie": cookie("sesion", "", 0) });
    throw e;
  }
}

const server = http.createServer((req, res) => handle(req, res).catch(e => {
  console.error(e.message);
  send(res, 500, page('<h1>Algo ha fallado</h1><a class="btn" href="/">Probar otra vez</a>'));
}));
if (require.main === module) server.listen(PORT, () => console.log("Mi Polar en " + BASE));
module.exports = { server, summary, dashboard, seal, open, today };
