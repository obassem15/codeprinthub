// صورة الغلاف (thumbnail) — نفس القواعد اللي الموقع بيستخدمها بالظبط:
// قص 16:9 من النص، تصغير لعرض 640 كحد أقصى، JPEG، والنتيجة data URL بحد أقصى ~70 كيلوبايت.
// كده اللي بيتحفظ من هنا هو نفسه اللي بيتحفظ من الموقع في الحقل thumb.
import jpeg from "jpeg-js";
import { PNG } from "pngjs";

const MAX = 70000;
const LADDER = [[640, 72], [560, 66], [480, 60], [400, 55], [340, 50]];

function decode(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const p = PNG.sync.read(buf);
    return { w: p.width, h: p.height, data: p.data };
  }
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) {
    const j = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 1024 });
    return { w: j.width, h: j.height, data: j.data };
  }
  throw new Error("الصورة لازم تكون JPG أو PNG (اللي جاي مش واحد منهم). حوّلها الأول وجرب تاني.");
}

// قص 16:9 من نص الصورة وتصغيرها بالمتوسط (box filter) عشان تطلع ناعمة
function coverRGBA(src, tw, th) {
  const ar = tw / th;
  let sw = src.w, sh = src.h;
  if (sw / sh > ar) sw = Math.round(sh * ar); else sh = Math.round(sw / ar);
  const sx = Math.round((src.w - sw) / 2), sy = Math.round((src.h - sh) / 2);
  const out = new Uint8Array(tw * th * 4);
  const xr = sw / tw, yr = sh / th;
  for (let y = 0; y < th; y++) {
    const y0 = sy + Math.floor(y * yr), y1 = Math.max(y0 + 1, sy + Math.floor((y + 1) * yr));
    for (let x = 0; x < tw; x++) {
      const x0 = sx + Math.floor(x * xr), x1 = Math.max(x0 + 1, sx + Math.floor((x + 1) * xr));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1 && yy < src.h; yy++) {
        for (let xx = x0; xx < x1 && xx < src.w; xx++) {
          const i = (yy * src.w + xx) * 4;
          r += src.data[i]; g += src.data[i + 1]; b += src.data[i + 2]; n++;
        }
      }
      const o = (y * tw + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return out;
}

export function makeThumb(buf) {
  const src = decode(buf);
  if (!src.w || !src.h) throw new Error("مقدرتش أقرا أبعاد الصورة.");
  let dataUrl = "", W = 0, H = 0;
  for (const [w, q] of LADDER) {
    W = Math.min(w, src.w);
    H = Math.max(1, Math.round((W * 9) / 16));
    const rgba = coverRGBA(src, W, H);
    const enc = jpeg.encode({ data: rgba, width: W, height: H }, q);
    dataUrl = "data:image/jpeg;base64," + Buffer.from(enc.data).toString("base64");
    if (dataUrl.length <= MAX) break;
  }
  if (dataUrl.length > MAX) throw new Error("الصورة لسه كبيرة بعد التصغير. جرّب صورة أبسط.");
  return { dataUrl, width: W, height: H, kb: Math.round((dataUrl.length * 3) / 4 / 1024) };
}

// بيتحقق إن اللي محفوظ في الحقل thumb شكله صح ويرجّع أبعاده
export function thumbInfo(dataUrl) {
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) return null;
  const m = /^data:image\/(\w+);base64,(.+)$/.exec(dataUrl);
  if (!m) return null;
  const bytes = Math.round((m[2].length * 3) / 4);
  let w = 0, h = 0;
  try {
    const d = decode(Buffer.from(m[2], "base64"));
    w = d.w; h = d.h;
  } catch { /* بنعرض الحجم بس */ }
  return { format: m[1], width: w, height: h, kb: Math.round(bytes / 1024) };
}
