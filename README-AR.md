# CodePrint Hub — Wasmer + Firebase + MCP

الموقع (HTML ثابت) على **Wasmer**، والداتا في **Firebase Firestore**، وClaude بيتحكم فيها عن طريق **MCP server** بيشتغل على جهازك.

```
public/            ← الموقع (يترفع على Wasmer)
firestore.rules    ← قواعد الأمان (حسابك إنت بس)
seed.json          ← أفكار يناير الـ 12
mcp-server/        ← سيرفر MCP لـ Claude
```

## 1) إعداد Firebase (مرة واحدة)
1. من console.firebase.google.com اعمل Project جديد.
2. **Build → Firestore Database → Create database** (اختار Production mode وأقرب Location).
3. **Build → Authentication → Get started → Sign-in method → Google → Enable.**
4. **Project settings → General → Your apps → Web (`</>`)** سجّل تطبيق، وانسخ الـ `firebaseConfig` وحطه في `public/firebase-config.js`.
5. افتح `firestore.rules`، وبدّل `YOUR_EMAIL@gmail.com` بإيميل حسابك على Google. بعدين الصق الملف في **Firestore → Rules → Publish**.

## 2) رفع الموقع على Wasmer
```bash
mkdir codeprint-site && cd codeprint-site
wasmer app create --template static-website     # بيعمل app.yaml و Staticfile و public/
# امسح محتوى public/ اللي اتعمل، وانسخ مكانه index.html و firebase-config.js من هنا
wasmer deploy
```
بعد ما تاخد الدومين (مثلًا `your-app.wasmer.app`) روح **Firebase → Authentication → Settings → Authorized domains → Add domain** وضيفه. من غير الخطوة دي تسجيل الدخول مش هيشتغل.

## 3) مفتاح الـ Admin (للـ MCP)
**Project settings → Service accounts → Generate new private key.** احفظ الملف باسم `serviceAccountKey.json` في مكان آمن **بره** فولدر `public/`، ومتشاركوش مع حد ولا ترفعه على GitHub. المفتاح ده بيتخطى قواعد الأمان، يعني بيدي صلاحية كاملة على الداتا.

## 4) تحميل الأفكار الأولية (اختياري)
```bash
cd mcp-server
npm install
GOOGLE_APPLICATION_CREDENTIALS=/المسار/الكامل/serviceAccountKey.json npm run seed
```

## 5) ربط Claude بالـ MCP
**Claude Desktop:** افتح Settings → Developer → Edit Config وضيف:
```json
{
  "mcpServers": {
    "codeprint-hub": {
      "command": "node",
      "args": ["/المسار/الكامل/mcp-server/server.js"],
      "env": { "GOOGLE_APPLICATION_CREDENTIALS": "/المسار/الكامل/serviceAccountKey.json" }
    }
  }
}
```
**Claude Code:**
```bash
claude mcp add codeprint-hub -e GOOGLE_APPLICATION_CREDENTIALS=/المسار/الكامل/serviceAccountKey.json -- node /المسار/الكامل/mcp-server/server.js
```
ارجع شغّل Claude من جديد. الأدوات: `list_ideas` · `get_idea` · `add_idea` · `add_ideas` · `update_idea` · `set_links` · `set_thumbnail` · `save_thumbnail` · `delete_idea`.

مثال: "ضيف السكريبت ده على فكرة Cookies vs Cache وخلّي حالتها سكريبت جاهز".

> السيرفر ده محلي (stdio)، فبيشتغل مع Claude Desktop و Claude Code. تطبيق الموبايل و claude.ai على الويب محتاجين سيرفر MCP مستضاف على الإنترنت، وده تجهيز تاني.

## 6) ربط الفيديوهات ببعضها
لو في فيديو قلت فيه "زي ما قلت في الفيديو الفلاني"، اربطه بالفيديو التاني من نفس شاشة التعديل: خانة **الفيديوهات اللي الفيديو ده بيذكرها**.

الحالات على الكارت:
- **لسه مش مربوط**: شيب منقّط هادي، حالة عادية مش خطأ.
- **مربوط بفيديو**: شيب أزرق باسم الفيديو التاني، والضغط عليه يفتحه.
- **مربوط بأكتر من فيديو**: عنوان "مربوط بأكتر من فيديو (N)" + شيب لكل فيديو.
- **اتنشر ولسه مش مربوط**: الفيديو اللي موعد نشره عدّى (وبقى منشور) ولسه مفيش حاجة مربوطة بيه. دي الحالة الوحيدة اللي بتاخد شكل تنبيه، لأن الفيديو نزل من غير ربط. بتظهر كمان في تنبيهات لوحة التحكم، وبتختفي أول ما تربط.

**قايمة الاختيار:** كل فيديو جانب اسمه بادج **اتنشر** أو **لسه ما اتنشرش**. الاتنين ينفع تختارهم، ولو اخترت اللي لسه ما اتنشرش بيظهرلك تنبيه تحت القايمة بأسمائهم إنهم مش منشورين لسه — الربط بيتحفظ عادي.

الفيديو بيتحسب منشور لما حالته تبقى `published` (وكمان `scheduled` اللي موعد نشره عدّى، ودي بتتحول لوحدها). الحقل في Firestore اسمه `links` وجواه ids الفيديوهات. من Claude: `set_links` بياخد الفيديو وليستة الـ ids.

## 7) كابشن لكل منصة
في شاشة تعديل أي فيديو، تحت الملاحظات، قسم **كابشن لكل منصة**:
- **YouTube**: اسم الفيديو + الوصف.
- **Facebook** و **Instagram** و **TikTok**: كابشن لكل واحدة.

كل خانة جانبها زر **نسخ** عشان تنقل النص للمنصة على طول. الكابشن بيتحفظ مع الفيديو في Firestore في الحقل `captions` (`captions.yt.title` و `captions.yt.desc`، و `captions.fb` / `ig` / `tt`)، وبيطلع مع التصدير وبيترجع مع الاستيراد. الكارت بيوريك علامة **✎ كابشن** لو الفيديو معاه كابشن مكتوب.

## 8) صورة الغلاف (Thumbnail)
في شاشة تعديل أي فيديو، فوق خانة السكريبت، قسم **صورة الغلاف**: بتختار صورة من الجاليري، بتظهر في مربع 16:9، وتقدر تغيّرها أو تشيلها أو **تنزّلها** في أي وقت (زرار «تنزيل الصورة» بينزّل نفس الصورة المحفوظة كملف JPG باسم الفيديو)، وبتتحفظ مع الفيديو لما تدوس حفظ. الكارت بيستخدم الصورة بدل البلاطة اللي فيها اليوم والتاريخ (والتاريخ بيفضل ظاهر في شريط صغير تحت)، ولو مفيش صورة الكارت بيفضل زي ما هو بالظبط.

**فين بتتخزن وليه:** الصورة بتتصغر الأول (بتتقص 16:9 وبتتحول JPEG بعرض 640 وأصغر لو لسه كبيرة، بحد أقصى حوالي ٧٠ كيلوبايت) وبتتحفظ جوه مستند الفيديو نفسه في Firestore في الحقل `thumb` على شكل `data:image/jpeg;base64,...`. اخترنا كده بدل Firebase Storage لأن Storage محتاج خطة Blaze (بطاقة بنكية) ومحتاج كمان قواعد Storage تتنشر لوحدها، أما Firestore فهو شغال على الخطة المجانية وقواعده موجودة أصلًا. المقابل إن الصور بتنزل مع تحميل اللوحة، عشان كده الحجم محدود.

**من Claude (MCP):** نفس الصورة بالظبط — `set_thumbnail` بياخد الفيديو ومعاه `file` (مسار صورة على جهازك) أو `image_url` (رابط)، وبيرجع عرض وارتفاع وحجم الصورة بعد التصغير؛ و `clear=true` بيشيلها. `save_thumbnail` بينزّل الصورة المحفوظة على ملف JPG في المسار اللي تحدده. السيرفر بيستخدم `jpeg-js` و `pngjs` (بيتجيبوا مع `npm install`)، فلو لسه ما عملتش `npm install` بعد التحديث اعمله مرة.

## ملاحظات
- فيه تحديث لحظي: أي حاجة Claude يكتبها بتظهر في الموقع من غير Refresh.
- الموقع فيه `noindex`، بس الحماية الحقيقية هي تسجيل الدخول وقواعد Firestore.
- الخطة المجانية في Firebase (Spark) كافية لاستخدام زي ده.
