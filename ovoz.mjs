// Tadrib: Eshitish audiolari (ElevenLabs, Eleven v4, suhbat bir butun aytiladi).
// Kalit faqat GitHub Secrets orqali beriladi: ELEVENLABS_API_KEY
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const KEY = (process.env.ELEVENLABS_API_KEY || "").trim(), API = process.env.EL_URL || "https://api.elevenlabs.io";
const MODEL = process.env.MODEL || "eleven_v4", OUT = "audio/t", SR = 44100;
if (!KEY) { console.error("ELEVENLABS_API_KEY topilmadi: Settings > Secrets and variables > Actions"); process.exit(1); }
// har daraja alohida faylda: a1.json, a2.json, ... Tayyor audiolar qayta yaratilmaydi.
const FILES = ["a1", "a2", "b1", "b2", "c1", "c2", "m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "m10"].filter(x => fs.existsSync(x + ".json"));
// "m1" yoki "m2 m3 m4" yozilsa, faqat shu to'plamlar yaratiladi (chiziqchasiz)
const QT = (process.env.QAYTA || "").toLowerCase().replace(/\s*-\s*/g, "-"), ONLY = new Set(QT.split(/[\s,;]+/).filter(x => /^([abc][12]|m\d+)$/.test(x)));
const RUN = ONLY.size ? FILES.filter(x => ONLY.has(x)) : FILES, T0 = Date.now(), ZAXIRA = 300, MAXMIN = 100;
if (!RUN.length) { console.error("Bunday fayl yo'q:", [...ONLY].join(" ")); process.exit(1); }
// QAYTA: "a2-6 a2-14"; faqat raqam yozilsa, eng oxirgi daraja olinadi
const redo = new Set((QT.split(/[\s,;]+/).filter(x => !ONLY.has(x)).join(" ").match(/(?:(?:[abc][12]|m\d+)\s*-\s*)?\d+/g) || []).map(x => { x = x.replace(/\s/g, ""); return x.includes("-") ? x : FILES[FILES.length - 1] + "-" + x; }));
let J, D, FEM;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hash = t => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0; return h.toString(36); };
const ff = (a, input) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a], { input, maxBuffer: 1 << 29 });
let spent = 0, stop = "";
async function call(path, body) {
  for (let k = 0; ; k++) {
    let r; try { r = await fetch(API + path, { method: "POST", headers: { "xi-api-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
    catch (e) { if (k > 3) throw e; await sleep(4000); continue; }
    if (r.ok) return r;
    const t = (await r.text()).slice(0, 400);
    if (/quota_exceeded|insufficient_credits/.test(t) || r.status === 402) { stop = "Kredit tugadi"; throw new Error(t); }
    if (r.status === 401) { console.error("Kalit qabul qilinmadi yoki ruxsati yetmaydi (401):", t); process.exit(1); }
    if ((r.status === 429 || r.status >= 500) && k < 4) { await sleep(8000 * (k + 1)); continue; }
    throw new Error("HTTP " + r.status + " " + t);
  }
}
async function fon(prompt) { // orqa fon: bir marta yaratiladi, keyin qayta ishlatiladi
  const f = `${OUT}/fon/${hash(prompt)}.mp3`; if (fs.existsSync(f)) return f;
  fs.mkdirSync(OUT + "/fon", { recursive: true });
  try { const r = await call("/v1/sound-generation?output_format=mp3_44100_128", { text: prompt, duration_seconds: 20, prompt_influence: .5 }); fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); return f; }
  catch (e) { console.error("Fon chiqmadi, fonsiz davom etadi:", e.message); return null; }
}
async function make(d, file) {
  const inputs = d.L.map(([n, t, g, v]) => ({ text: (g ? `[${g}] ` : "") + t, voice_id: v }));
  const n = inputs.reduce((a, x) => a + x.text.length, 0); if (n > 2000) throw new Error("Matn 2000 belgidan uzun: " + n);
  let j; for (let k = 0; ; k++) {
    try { j = await (await call("/v1/text-to-dialogue/with-timestamps?output_format=mp3_44100_128", { model_id: MODEL, language_code: "ar", inputs, settings: { stability: .5 } })).json(); break; }
    catch (e) { // kutubxonadan olib tashlangan ovoz bo'lsa, o'rniga zaxira ovoz
      const yoq = [...new Set(inputs.map(x => x.voice_id))].find(v => e.message.includes(v)); if (!yoq || k > 3) throw e;
      const z = FEM.has(yoq) ? J.ayol : J.erkak; if (z === yoq) throw e; console.log(d.id, "ovoz topilmadi, zaxira ishlatildi:", yoq); inputs.forEach(x => { if (x.voice_id === yoq) x.voice_id = z; });
    }
  }
  spent += n;
  const pcm = ff(["-i", "pipe:0", "-f", "s16le", "-ac", "1", "-ar", String(SR), "pipe:1"], Buffer.from(j.audio_base64, "base64"));
  const total = pcm.length / 2 / SR, seg = d.L.map(() => null);
  for (const s of j.voice_segments || []) { const i = s.dialogue_input_index; if (!seg[i]) seg[i] = [s.start_time_seconds, s.end_time_seconds]; else { seg[i][0] = Math.min(seg[i][0], s.start_time_seconds); seg[i][1] = Math.max(seg[i][1], s.end_time_seconds); } }
  if (seg.some(x => !x)) throw new Error("Vaqt belgilari to'liq kelmadi");
  seg[seg.length - 1][1] = Math.max(seg[seg.length - 1][1], total);
  let buf = pcm, T = seg;
  if (d.gap || d.gaps) { // gaplar orasiga tinchlik
    const parts = [], sil = (g => Buffer.alloc(Math.round(g * SR) * 2)); let at = 0; T = [];
    seg.forEach(([a, b], i) => { const p = pcm.subarray(Math.round(a * SR) * 2, Math.min(pcm.length, Math.round(b * SR) * 2)); const g = (d.gaps && d.gaps[i]) || d.gap || 0; if (i && g) { parts.push(sil(g)); at += g; } parts.push(p); T.push([at, at + p.length / 2 / SR]); at += p.length / 2 / SR; });
    buf = Buffer.concat(parts);
  }
  const sp = d.sp || 1; T = T.map(x => x.map(v => v / sp));
  const L = .35, len = buf.length / 2 / SR / sp + L + .6; T = T.map(x => x.map(v => +(v + L).toFixed(2)));
  const raw = ["-f", "s16le", "-ar", String(SR), "-ac", "1", "-i", "pipe:0"], fx = [sp !== 1 && "atempo=" + sp, d.fx === "telefon" && "highpass=f=280,lowpass=f=3600,volume=1.4", d.fx === "radio" && "highpass=f=180,lowpass=f=5500", d.fx === "karnay" && "highpass=f=250,lowpass=f=5200,aecho=0.85:0.5:70|130:0.2|0.12", d.fx === "zal" && "aecho=0.9:0.5:45|80:0.14|0.08", `adelay=${L * 1000}`, "apad=pad_dur=0.6"].filter(Boolean).join(",");
  const norm = "loudnorm=I=-17:TP=-1.5:LRA=11,aresample=44100", enc = ["-t", len.toFixed(2), "-ac", "1", "-c:a", "libmp3lame", "-b:a", "80k", file];
  const bg = d.bg && await fon(d.bg);
  if (bg) {
    const a = d.from != null ? T[d.from][0] - .5 : 0, b = d.to != null ? T[d.to][1] + .6 : len, w = b - a;
    ff([...raw, "-stream_loop", "-1", "-i", bg, "-filter_complex", `[0:a]${fx},loudnorm=I=-17:TP=-2:LRA=11,aresample=44100[v];[1:a]aformat=channel_layouts=mono,aresample=44100,loudnorm=I=-20:TP=-3,aresample=44100,atrim=0:${w.toFixed(2)},afade=t=in:d=1.2,afade=t=out:st=${Math.max(0, w - 1.6).toFixed(2)}:d=1.6,volume=${d.vol || .15},adelay=${Math.max(0, Math.round(a * 1000))}[b];[v][b]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.9:level=0[o]`, "-map", "[o]", ...enc], buf);
  } else ff([...raw, "-af", fx + "," + norm, ...enc], buf);
  return T;
}
fs.mkdirSync(OUT, { recursive: true });
const mf = OUT + "/index.json"; let I = {}; try { I = JSON.parse(fs.readFileSync(mf, "utf8")); } catch (e) {}
async function qoldi() { try { const r = await fetch(API + "/v1/user/subscription", { headers: { "xi-api-key": KEY } }); if (!r.ok) return null; const j = await r.json(); return j.character_limit - j.character_count; } catch (e) { return null; } }
const q0 = await qoldi();
let made = 0, had = 0, bad = 0, kutdi = 0;
for (const lv of RUN) {
J = JSON.parse(fs.readFileSync(lv + ".json", "utf8")); D = J.D; FEM = new Set(J.ayollar);
for (const d of D) {
  const h = hash(JSON.stringify([d.L, d.sp, d.gap, d.gaps, d.bg, d.vol, d.fx, MODEL, ...(d.from != null || d.to != null ? [d.from, d.to] : [])])), old = I[d.id];
  if (old && old.h === h && fs.existsSync(`${OUT}/${old.f}`) && !redo.has(d.id)) { had++; continue; }
  if (redo.size && !ONLY.size && !redo.has(d.id)) { kutdi++; continue; } // raqam yozilsa, faqat o'sha audiolar
  if (!stop && (Date.now() - T0) / 6e4 > MAXMIN) stop = "Vaqt tugadi, yana bir marta Run workflow bosing";
  if (!stop) { const q = await qoldi(), kerak = d.L.reduce((a, x) => a + x[1].length + (x[2] ? x[2].length + 3 : 0), 0); if (q != null && q < kerak * .55 + ZAXIRA) stop = `Kredit yetmaydi: ${q} qoldi`; }
  if (stop) { kutdi++; continue; }
  const f = `${d.id}-${h}-${Date.now().toString(36)}.mp3`;
  try { const t = await make(d, `${OUT}/${f}`); if (old && old.f !== f) fs.rmSync(`${OUT}/${old.f}`, { force: true }); I[d.id] = { f, h, t }; fs.writeFileSync(mf, JSON.stringify(I)); made++; console.log(d.id, "tayyor"); }
  catch (e) { bad++; fs.rmSync(`${OUT}/${f}`, { force: true }); console.error("XATO", d.id, e.message); }
}
// tinglash sahifasi
const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const cards = D.filter(d => I[d.id]).map(d => { const x = I[d.id]; return `<section><div class="h"><b>${d.n}</b><span>${d.lv} · ${esc(d.ty)}</span></div><h2 dir="rtl" lang="ar">${esc(d.t)}</h2><audio controls preload="none" src="t/${x.f}"></audio><button class="m">Matnni ko'rish</button><div class="l" hidden>${d.L.map((l, i) => `<p dir="rtl" lang="ar" data-a="${x.t[i][0]}" data-b="${x.t[i][1]}"><i>${esc(l[0])}</i>${esc(l[1])}<small dir="ltr" lang="uz">${esc((d.tr || [])[i] || "")}</small></p>`).join("")}</div></section>`; }).join("\n");
fs.writeFileSync(`audio/${lv}.html`, `<!doctype html><html lang="uz"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Tadrib: ${lv.toUpperCase()} audiolari</title><style>*{box-sizing:border-box}body{font:17px/1.45 system-ui;max-width:680px;margin:0 auto;padding:20px 16px 60px;background:#f6f8fe;color:#0f1f45}h1{font-size:25px;margin:0 0 4px}section{background:#fff;border-radius:20px;padding:16px;margin:14px 0;box-shadow:0 0 0 1px #dfe7fa}.h{display:flex;align-items:center;gap:10px;font-weight:700;color:#5b6a92;font-size:15px}.h b{width:32px;height:32px;border-radius:50%;background:#1d4ed8;color:#fff;display:grid;place-items:center}h2{font-size:27px;line-height:1.7;margin:4px 0 8px}audio{width:100%;height:46px}.m{margin-top:10px;border:0;border-radius:14px;padding:12px 16px;font:700 16px system-ui;background:#e6eeff;color:#1d4ed8;width:100%}.l p{font-size:24px;line-height:1.9;margin:8px 0;padding:6px 12px;border-radius:14px;cursor:pointer}.l p.on{background:#fff4d6}.l small{display:block;font:16px/1.4 system-ui;color:#5b6a92;text-align:left}.l i{display:block;font-style:normal;font-size:16px;line-height:1.5;color:#1d4ed8}</style><h1>${lv.toUpperCase()} audiolari</h1><p>Avval matnsiz tinglang. Keyin matnni ochib, harakatlarni tekshiring: gapni bossangiz, audio shu joydan boshlanadi. Yoqmaganining raqamini yozib yuboring.</p>${cards}<script>document.querySelectorAll("section").forEach(s=>{const a=s.querySelector("audio"),l=s.querySelector(".l"),m=s.querySelector(".m"),P=[...l.children];m.onclick=()=>{l.hidden=!l.hidden;m.textContent=l.hidden?"Matnni ko'rish":"Matnni yopish"};P.forEach(p=>p.onclick=()=>{const go=()=>{a.currentTime=+p.dataset.a};a.readyState?go():a.addEventListener("loadedmetadata",go,{once:true});a.play()});a.ontimeupdate=()=>P.forEach(p=>p.classList.toggle("on",a.currentTime>=+p.dataset.a&&a.currentTime<+p.dataset.b));a.onplay=()=>document.querySelectorAll("audio").forEach(x=>x!==a&&x.pause())})</script></html>`);
}
console.log(`Tamom: yangi ${made}, bor edi ${had}, xato ${bad}, navbatda ${kutdi}. Matn uchun ketgan belgi: ${spent}`);
if (stop) console.log("TO'XTADI:", stop, "- tayyorlari saqlandi, qolganini keyingi ishga tushirish davom ettiradi.");
const q1 = await qoldi(); if (q0 != null && q1 != null) console.log(`Hisobda edi: ${q0} kredit, qoldi: ${q1}, ketdi: ${q0 - q1}`);
if (bad && !made && !had) process.exit(1);
