#!/usr/bin/env node
// CodePrint Hub — MCP server (stdio). بيخلّي Claude يقرا ويكتب في Firestore مباشرة.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import fs from "node:fs";
import { makeThumbs, thumbInfo } from "./thumb.js";

let _db = null;
function db() {
  if (_db) return _db;
  const p = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!p || !fs.existsSync(p)) {
    throw new Error("GOOGLE_APPLICATION_CREDENTIALS مش مظبوط. لازم يشاور على ملف serviceAccountKey.json.");
  }
  initializeApp({ credential: cert(JSON.parse(fs.readFileSync(p, "utf8"))) });
  _db = getFirestore();
  return _db;
}
const col = () => db().collection("ideas");

const STATUS = z.enum(["idea", "research", "scripted", "recorded", "editing", "scheduled", "published"]);
const FORMAT = z.enum(["Short", "Long"]);
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ لازم يبقى YYYY-MM-DD");
const cairoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
// "scheduled" بيتحول لـ "published" تلقائي لما publishDate يوصل
const isDue = (x) => x.status === "scheduled" && x.publishDate && x.publishDate <= cairoToday();
const eff = (x) => (isDue(x) ? "published" : x.status);
const logAct = (type, id, title, x = {}) =>
  db().collection("activity").add({ at: Date.now(), type, ideaId: id || "", title: title || "", by: "claude", ...x }).catch(() => {});
const newId = () => "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const ok = (o) => ({ content: [{ type: "text", text: typeof o === "string" ? o : JSON.stringify(o, null, 2) }] });
const fail = (e) => ({ isError: true, content: [{ type: "text", text: String(e?.message || e) }] });
const safe = (fn) => async (args) => { try { return ok(await fn(args)); } catch (e) { return fail(e); } };
const brief = (d, withScript, byId) => {
  const x = d.data();
  const links = Array.isArray(x.links) ? x.links : [];
  const o = { id: d.id, title: x.title, publishDate: x.publishDate || "", format: x.format, status: eff(x), hasScript: !!(x.script || "").trim(), hasThumb: !!x.thumb, hasCaptions: !!Object.values(x.captions || {}).some((v) => (typeof v === "string" ? v.trim() : v && ((v.title || "").trim() || (v.desc || "").trim()))), links, linkedTitles: byId ? links.map((l) => byId[l] || "(فيديو مش موجود)") : undefined };
  if (withScript) { o.script = x.script || ""; o.notes = x.notes || ""; }
  return o;
};
// الفيديو المنشور بس هو اللي ينفع يتربط بيه. المنشور = published، و scheduled اللي موعده عدّى بيتحسب منشور.
const linkTitles = async (selfId, ids) => {
  const uniq = [...new Set((ids || []).filter((x) => typeof x === "string" && x && x !== selfId))];
  const out = [], bad = [];
  for (const lid of uniq) {
    const d = await col().doc(lid).get();
    if (!d.exists) { bad.push(lid + " (مفيش فكرة بالـ id ده)"); continue; }
    const o = d.data();
    if (eff(o) !== "published") { bad.push((o.title || lid) + " (لسه ما اتنشرش)"); continue; }
    out.push(lid);
  }
  if (bad.length) throw new Error("مش هينفع تربط بفيديو لسه ما اتنشرش على يوتيوب: " + bad.join("، ") + ". انشره الأول وبعدين اربطه، أو اختار فيديو منشور.");
  return out;
};

const server = new McpServer({ name: "codeprint-hub", version: "1.0.0" });

server.registerTool("list_ideas", {
  description: "يعرض أفكار الفيديوهات مرتبة بتاريخ النشر. الحالة scheduled بتتحول تلقائي لـ published لما تاريخ النشر يوصل. ممكن تفلتر بالشهر (YYYY-MM) أو الحالة أو كلمة بحث. السكريبت مش بيتعرض إلا لو include_scripts=true. كل فكرة معاها links (ids الفيديوهات اللي بتذكرها) و linkedTitles.",
  inputSchema: { month: z.string().regex(/^\d{4}-\d{2}$/).optional(), status: STATUS.optional(), search: z.string().optional(), include_scripts: z.boolean().optional() },
}, safe(async ({ month, status, search, include_scripts }) => {
  const snap = await col().get();
  const due = snap.docs.filter((d) => isDue(d.data()));
  if (due.length) { const b = db().batch(); due.forEach((d) => b.update(d.ref, { status: "published", updatedAt: Date.now() })); await b.commit(); }
  let docs = snap.docs;
  if (month) docs = docs.filter((d) => (d.data().publishDate || "").startsWith(month));
  if (status) docs = docs.filter((d) => eff(d.data()) === status);
  if (search) { const q = search.toLowerCase(); docs = docs.filter((d) => ((d.data().title || "") + " " + (d.data().script || "")).toLowerCase().includes(q)); }
  docs.sort((a, b) => (a.data().publishDate || "9999").localeCompare(b.data().publishDate || "9999"));
  return { count: docs.length, ideas: docs.map((d) => brief(d, include_scripts, Object.fromEntries(snap.docs.map((x) => [x.id, x.data().title])))) };
}));

server.registerTool("get_idea", {
  description: "يرجّع فكرة كاملة بالسكريبت والملاحظات.",
  inputSchema: { id: z.string() },
}, safe(async ({ id }) => {
  const d = await col().doc(id).get();
  if (!d.exists) throw new Error("مفيش فكرة بالـ id ده: " + id);
  const links = Array.isArray(d.data().links) ? d.data().links : [];
  const linkedTitles = [];
  for (const l of links) { const t = await col().doc(l).get(); linkedTitles.push(t.exists ? t.data().title : "(فيديو مش موجود)"); }
  const { thumb, ...rest } = d.data();
  return { id: d.id, ...rest, status: eff(d.data()), hasThumb: !!thumb, linkedTitles };
}));

const CAPS = z.object({ yt: z.object({ title: z.string().optional(), desc: z.string().optional() }).optional(), fb: z.string().optional(), ig: z.string().optional(), tt: z.string().optional() });
const ideaShape = { title: z.string().min(1), publishDate: DATE.optional(), format: FORMAT.optional(), status: STATUS.optional(), script: z.string().optional(), notes: z.string().optional(), links: z.array(z.string()).optional(), captions: CAPS.optional() };
const toDoc = (i, k = 0) => {
  const t = Date.now() + k;
  return { title: i.title, publishDate: i.publishDate || "", format: i.format || "Short", status: i.status || "idea", script: i.script || "", notes: i.notes || "", links: Array.isArray(i.links) ? i.links : [], captions: i.captions || {}, createdAt: t, updatedAt: t };
};

server.registerTool("add_idea", {
  description: "يضيف فكرة فيديو جديدة. السكريبت اختياري وينفع يتضاف بعدين بـ update_idea. عشان Script Studio يقسّمه لأقسام (Hook ثم Introduction ثم Main Content ثم Outro) سيب سطرين فاضيين بين كل قسم.",
  inputSchema: ideaShape,
}, safe(async (a) => { const id = newId(); await col().doc(id).set(toDoc(a)); logAct("add", id, a.title); return { added: id }; }));

server.registerTool("add_ideas", {
  description: "يضيف مجموعة أفكار مرة واحدة (لحد 100).",
  inputSchema: { ideas: z.array(z.object(ideaShape)).min(1).max(100) },
}, safe(async ({ ideas }) => {
  const batch = db().batch(); const ids = [];
  ideas.forEach((i, k) => { const id = newId(); ids.push(id); batch.set(col().doc(id), toDoc(i, k)); });
  await batch.commit();
  logAct("bulk", "", "إضافة مجموعة", { detail: ideas.length + " فكرة" });
  return { added: ids.length, ids };
}));

server.registerTool("update_idea", {
  description: "يعدّل حقول فكرة موجودة (تعديل جزئي): العنوان، التاريخ، النوع، الحالة، السكريبت، الملاحظات، الروابط، والكابشن. الحقول اللي مش مبعوتة بتفضل زي ما هي. لو بتكتب سكريبت سيب سطرين فاضيين بين كل قسم (Hook ثم Introduction ثم Main Content ثم Outro). الحالة scheduled لازم يكون معاها publishDate. الكابشن: captions.yt.title و captions.yt.desc ليوتيوب، و captions.fb / ig / tt لفيسبوك وإنستجرام وتيك توك (اللي مبعوت بيتمرج مع القديم).",
  inputSchema: { id: z.string(), title: z.string().min(1).optional(), publishDate: DATE.or(z.literal("")).optional(), format: FORMAT.optional(), status: STATUS.optional(), script: z.string().optional(), notes: z.string().optional(), links: z.array(z.string()).optional(), captions: CAPS.optional() },
}, safe(async ({ id, ...fields }) => {
  const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  if (!Object.keys(clean).length) throw new Error("مفيش حقول للتعديل.");
  if ("links" in clean) clean.links = await linkTitles(id, clean.links);
  const ref = col().doc(id), prev = await ref.get();
  if (!prev.exists) throw new Error("مفيش فكرة بالـ id ده: " + id);
  const o = prev.data();
  if ("captions" in clean) clean.captions = { ...(o.captions || {}), ...clean.captions, yt: { ...((o.captions || {}).yt || {}), ...(clean.captions.yt || {}) } };
  await ref.update({ ...clean, updatedAt: Date.now() });
  if ("status" in clean && clean.status !== o.status) logAct("status", id, o.title, { before: o.status || "idea", after: clean.status });
  if ("publishDate" in clean && clean.publishDate !== (o.publishDate || "")) logAct("date", id, o.title, { before: o.publishDate || "", after: clean.publishDate });
  if ("script" in clean && clean.script !== (o.script || "")) logAct("script", id, o.title, { before: (o.script || "").length < 60000 ? (o.script || "") : "", detail: "تعديل من Claude" });
  if ("links" in clean && JSON.stringify(clean.links) !== JSON.stringify(o.links || [])) logAct("edit", id, o.title, { detail: clean.links.length ? "روابط الفيديو: " + clean.links.length : "شال روابط الفيديو" });
  return { updated: id, fields: Object.keys(clean) };
}));

server.registerTool("set_links", {
  description: "يحدد الفيديوهات اللي الفيديو ده بيذكرها (لينكات لفيديوهات تانية من نفس القائمة). الفيديو الهدف لازم يكون منشور published؛ أي فيديو لسه ما اتنشرش بيرجع برسالة بتقول أنهي واحد. links فاضية = الفيديو مش مربوط. بيرجع عدد الروابط وأسماؤها.",
  inputSchema: { id: z.string(), links: z.array(z.string()) },
}, safe(async ({ id, links }) => {
  const d = await col().doc(id).get();
  if (!d.exists) throw new Error("مفيش فكرة بالـ id ده: " + id);
  const clean = await linkTitles(id, links);
  const titles = [];
  for (const l of clean) { const t = await col().doc(l).get(); titles.push(t.data().title); }
  await col().doc(id).update({ links: clean, updatedAt: Date.now() });
  logAct("edit", id, d.data().title, { detail: clean.length ? "روابط الفيديو: " + clean.length : "شال روابط الفيديو" });
  return { id, count: clean.length, links: clean, titles };
}));

server.registerTool("set_thumbnail", {
  description: "يحط صورة غلاف (thumbnail) لفيديو: من ملف على جهازك (file) أو من رابط صورة (image_url)، أو clear=true عشان يشيلها. الصورة بتتقص 16:9 وبتتحول JPEG بعرض 640 كحد أقصى وبحد أقصى حوالي ٧٠ كيلوبايت، وبتتخزن في نفس الحقل اللي الموقع بيستخدمه (thumb)، فالموقع بيوريها على طول.",
  inputSchema: { id: z.string(), file: z.string().optional(), image_url: z.string().optional(), clear: z.boolean().optional() },
}, safe(async ({ id, file, image_url, clear }) => {
  const ref = col().doc(id), d = await ref.get();
  if (!d.exists) throw new Error("مفيش فكرة بالـ id ده: " + id);
  if (clear) {
    await ref.update({ thumb: "", updatedAt: Date.now() });
    await db().collection("thumbs").doc(id).delete().catch(() => {});
    logAct("edit", id, d.data().title, { detail: "شال صورة الغلاف" });
    return { id, cleared: true };
  }
  let buf;
  if (file) {
    if (!fs.existsSync(file)) throw new Error("الملف مش موجود: " + file);
    buf = fs.readFileSync(file);
  } else if (image_url) {
    const r = await fetch(image_url);
    if (!r.ok) throw new Error("مش قادر أنزّل الصورة: HTTP " + r.status);
    buf = Buffer.from(await r.arrayBuffer());
  } else throw new Error("حدد file أو image_url، أو clear=true عشان تشيل الصورة.");
  const t = makeThumbs(buf);
  // نسخة العرض بتتحفظ جوّه الفيديو (خفيفة)، والكاملة في مستند لوحده في مجموعة thumbs
  await ref.update({ thumb: t.disp.dataUrl, updatedAt: Date.now() });
  await db().collection("thumbs").doc(id).set({ data: t.full.dataUrl, w: t.full.width, h: t.full.height, at: Date.now() });
  logAct("edit", id, d.data().title, { detail: "صورة غلاف " + t.full.width + "×" + t.full.height });
  return { id, saved: true, source: t.source, full: { width: t.full.width, height: t.full.height, kb: t.full.kb }, display: { width: t.disp.width, height: t.disp.height, kb: t.disp.kb } };
}));

server.registerTool("save_thumbnail", {
  description: "بينزّل صورة الغلاف المحفوظة لفيديو على ملف JPG في المسار اللي تحدده، لو عايز تستخدمها كصورة مصغرة على يوتيوب أو أي حاجة تانية.",
  inputSchema: { id: z.string(), path: z.string() },
}, safe(async ({ id, path }) => {
  const d = await col().doc(id).get();
  if (!d.exists) throw new Error("مفيش فكرة بالـ id ده: " + id);
  const full = await db().collection("thumbs").doc(id).get();
  const t = full.exists && full.data().data ? full.data().data : d.data().thumb;
  const info = thumbInfo(t);
  if (!info) throw new Error("الفيديو ده مفيش ليه صورة غلاف محفوظة.");
  fs.writeFileSync(path, Buffer.from(t.split(",")[1], "base64"));
  return { id, path, full: !!(full.exists && full.data().data), ...info };
}));

server.registerTool("delete_idea", {
  description: "يحذف فكرة نهائيًا. لازم confirm=true، ولازم المستخدم يكون طلب الحذف صراحةً.",
  inputSchema: { id: z.string(), confirm: z.literal(true) },
}, safe(async ({ id }) => {
  const d = await col().doc(id).get();
  if (d.exists) logAct("delete", id, d.data().title, { snap: JSON.stringify({ id, ...d.data() }) });
  await col().doc(id).delete();
  return { deleted: id };
}));

const PLAT = z.enum(["youtube", "tiktok", "instagram", "facebook"]);
server.registerTool("set_stats", {
  description: "يسجل أداء فيديو على منصة (المشاهدات والإعجابات والتعليقات والرابط). الحقول اللي مش مبعوتة بتفضل زي ما هي.",
  inputSchema: { id: z.string(), platform: PLAT, views: z.number().int().min(0).optional(), likes: z.number().int().min(0).optional(), comments: z.number().int().min(0).optional(), url: z.string().optional() },
}, safe(async ({ id, platform, ...f }) => {
  const clean = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined));
  if (!Object.keys(clean).length) throw new Error("مفيش أرقام للتسجيل.");
  const ref = col().doc(id), d = await ref.get();
  if (!d.exists) throw new Error("مفيش فكرة بالـ id ده: " + id);
  const upd = { updatedAt: Date.now() };
  for (const [k, v] of Object.entries(clean)) upd[`stats.${platform}.${k}`] = v;
  await ref.update(upd);
  logAct("stats", id, d.data().title, { detail: "تحديث أرقام " + platform });
  return { updated: id, platform, fields: Object.keys(clean) };
}));

await server.connect(new StdioServerTransport());
