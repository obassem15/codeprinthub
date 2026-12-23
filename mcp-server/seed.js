// تحميل أفكار يناير الأولية في Firestore (مرة واحدة). الاستخدام: npm run seed
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import fs from "node:fs";
const p = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!p) { console.error("اضبط GOOGLE_APPLICATION_CREDENTIALS الأول."); process.exit(1); }
initializeApp({ credential: cert(JSON.parse(fs.readFileSync(p, "utf8"))) });
const db = getFirestore();
const seed = JSON.parse(fs.readFileSync(new URL("../seed.json", import.meta.url), "utf8"));
const batch = db.batch();
for (const { id, ...data } of seed) batch.set(db.collection("ideas").doc(id), data);
await batch.commit();
console.log("اتضاف", seed.length, "فكرة.");
