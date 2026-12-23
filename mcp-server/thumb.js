// صور الغلاف — نفس القواعد اللي الموقع بيستخدمها بالظبط، ومن غير أي قص خالص:
//  • النسخة الكاملة (اللي بتتحفظ في مستند لوحدها في مجموعة thumbs): عرضها لحد ١٢٨٠، جودة ~٠.٩، والصورة كاملة بنسبها.
//  • نسخة العرض (اللي بتتحفظ في الفيديو نفسه عشان اللوحة تفضل سريعة): لحد ٦٤٠، جودة أقل.
// مفيش قص ولا تكبير: الصورة الصغيرة بتفضل بأبعادها.
import jpeg from "jpeg-js";
import { PNG } from "pngjs";

const DISP_MAX = 70000;      // حد نسخة العرض (حروف الـ data URL)
const FULL_MAX = 700000;     // حد النسخة الكاملة (أقل من حد مستند Firestore)
const DISP_BOX = 640;
const FULL_W = 1280;
const DISP_STEPS = [[1, 72], [0.88, 66], [0.76, 60], [0.64, 55], [0.52, 50]];
const FULL_STEPS = [[1280, 90], [1280, 85], [1280, 80], [1100, 85], [960, 85], [800, 80]];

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

// تصغير الصورة كلها بنسبها (من غير قص) بالمتوسط عشان تطلع ناعمة
function resizeRGBA(src, W, H) {
  const out = new Uint8Array(W * H * 4);
  const xr = src.w / W, yr = src.h / H;
  for (let y = 0; y < H; y++) {
    const y0 = Math.floor(y * yr), y1 = Math.max(y0 + 1, Math.floor((y + 1) * yr));
    for (let x = 0; x < W; x++) {
      const x0 = Math.floor(x * xr), x1 = Math.max(x0 + 1, Math.floor((x + 1) * xr));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1 && yy < src.h; yy++) {
        for (let xx = x0; xx < x1 && xx < src.w; xx++) {
          const i = (yy * src.w + xx) * 4;
          r += src.data[i]; g += src.data[i + 1]; b += src.data[i + 2]; n++;
        }
      }
      const o = (y * W + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return out;
}

const b64 = (rgba, W, H, q) => "data:image/jpeg;base64," + Buffer.from(jpeg.encode({ data: rgba, width: W, height: H }, q).data).toString("base64");

export function makeThumbs(buf) {
  const src = decode(buf);
  if (!src.w || !src.h) throw new Error("مقدرتش أقرا أبعاد الصورة.");

  // نسخة العرض: بتدخل جوه مربع ٦٤٠، من غير قص ولا تكبير
  let disp = "", dw = 0, dh = 0;
  for (const [f, q] of DISP_STEPS) {
    const scale = Math.min(1, (DISP_BOX / src.w) * f, (DISP_BOX / src.h) * f);
    dw = Math.max(1, Math.round(src.w * scale));
    dh = Math.max(1, Math.round(src.h * scale));
    disp = b64(resizeRGBA(src, dw, dh), dw, dh, q);
    if (disp.length <= DISP_MAX) break;
  }

  // النسخة الكاملة: العرض لحد ١٢٨٠ بس، جودة ~٠.٩، والصورة كاملة
  let full = "", fw = 0, fh = 0;
  for (const [maxW, q] of FULL_STEPS) {
    const scale = Math.min(1, maxW / src.w);
    fw = Math.max(1, Math.round(src.w * scale));
    fh = Math.max(1, Math.round(src.h * scale));
    full = b64(resizeRGBA(src, fw, fh), fw, fh, q);
    if (full.length <= FULL_MAX) break;
  }
  if (full.length > FULL_MAX) throw new Error("الصورة كبيرة أوي حتى بعد التصغير. جرّب صورة أبسط.");

  return {
    full: { dataUrl: full, width: fw, height: fh, kb: Math.round((full.length * 3) / 4 / 1024) },
    disp: { dataUrl: disp, width: dw, height: dh, kb: Math.round((disp.length * 3) / 4 / 1024) },
    source: { width: src.w, height: src.h },
  };
}

// بيتحقق إن اللي محفوظ شكله صح ويرجّع أبعاده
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
