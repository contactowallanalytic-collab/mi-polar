// Mi Polar: widget para Scriptable. La clave es personal: no la compartas.
const URL_APP = "__BASE__";
const CLAVE = "__CLAVE__";

const fm = FileManager.local();
const file = fm.joinPath(fm.documentsDirectory(), "mi-polar.json");

let data = null;
try {
  const req = new Request(URL_APP + "/datos");
  req.headers = { Authorization: "Bearer " + CLAVE };
  req.timeoutInterval = 25;
  const fresh = await req.loadJSON();
  if (fresh && fresh.day) {
    data = fresh;
    data.at = Date.now();
    fm.writeString(file, JSON.stringify(data));
  }
} catch (e) {
  // El servidor gratis puede estar dormido: se enseña lo último guardado.
}
if (!data && fm.fileExists(file)) data = JSON.parse(fm.readString(file));

const num = n => (typeof n === "number" && isFinite(n) ? String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".") : "–");
const hm = s => (s > 0 ? Math.floor(s / 3600) + " h " + String(Math.floor((s % 3600) / 60)).padStart(2, "0") : "–");

const w = new ListWidget();
w.backgroundColor = new Color("#0b0d12");
w.url = URL_APP;
w.setPadding(14, 14, 14, 14);

function text(parent, value, font, color) {
  const t = parent.addText(value);
  t.font = font;
  t.textColor = new Color(color);
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.6;
  return t;
}

if (!data) {
  text(w, "Mi Polar", Font.boldSystemFont(16), "#f2f4f8");
  text(w, "Sin datos todavía", Font.systemFont(13), "#9aa3b5");
} else {
  const a = data.activity || {};
  const items = [
    ["Sueño", hm(data.sleep && data.sleep.total), "#9d8cff"],
    ["Pasos", num(a.steps), "#4fd1a5"],
    ["Kcal", num(a.calories), "#ffad5c"],
    ["Pulso", data.heart ? num(data.heart.last) + " ppm" : "–", "#ff6b7d"],
  ];
  const columns = config.widgetFamily === "medium" ? 2 : 1;
  for (let i = 0; i < items.length; i += columns) {
    const row = w.addStack();
    row.spacing = 12;
    for (const [label, value, color] of items.slice(i, i + columns)) {
      const cell = row.addStack();
      if (columns === 2) {
        cell.layoutVertically();
        cell.size = new Size(140, 0);
        text(cell, label, Font.semiboldSystemFont(12), color);
        text(cell, value, Font.boldSystemFont(22), "#f2f4f8");
      } else {
        cell.centerAlignContent();
        text(cell, label, Font.semiboldSystemFont(12), color);
        cell.addSpacer();
        text(cell, value, Font.boldSystemFont(17), "#f2f4f8");
      }
    }
    w.addSpacer(6);
  }
  const hora = new Date(data.at);
  text(w, "Leído a las " + hora.getHours() + ":" + String(hora.getMinutes()).padStart(2, "0"), Font.systemFont(10), "#6b7385");
}

w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
if (config.runsInWidget) Script.setWidget(w);
else await w.presentSmall();
Script.complete();
