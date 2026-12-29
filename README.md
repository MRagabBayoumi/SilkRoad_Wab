# SILKROAD WEB (`vSRO 1.188`) — سجل العمل الكامل ودليل الاستكمال

هذا الملف يوثّق **كل ما تم تنفيذه ومناقشته** في جلسة العمل (`2026-12-27`) داخل `E:\SilkroadServer\SilkroadServer\web`، مع خطوات الاستكمال في البيت.

---

## 1. ملخص ما تم في المحادثة خطوة بخطوة

### أولاً: مراجعة وثائق المشروع
تمت مراجعة الوثيقتين المرفقتين:
1. **`Visual Concept Showcase — vSRO 1.188`** (4 صفحات): التصور البصري لشاشات اختيار الشخصية، القتال خارج `Jangan`، ساحة المدينة، ونافذة `Character & Equipment` و `Inventory`.
2. **`Technical Vision & Architecture Document — V1.0`** (9 صفحات): المعمارية المقترحة (`Babylon.js + TypeScript`، `WebGL 2 / WebGPU`، `Web Gateway (WSS)`، `Laravel`، `vSRO 1.188`، `Microsoft SQL Server`) وخطة المراحل `Phase 0` إلى `Phase 9`.

### ثانياً: تنفيذ `Phase 0: Technical Audit` (الفحص التقني الشامل)
تم فحص بيئة السيرفر والملفات وقواعد البيانات في `E:\SilkroadServer\SilkroadServer`:
- **تأكيد الإصدار الفعلي:** `vSRO 1.188` (`nVersion = 188`, `szVersion = 2011_08_16_1`, `nContentID = 22`, `LOCALE_VIETNAM`, والـ `Shard` باسم `Nile SRO`).
- **فحص أرشيفات `PK2`:** جميع الملفات في `03_Client\VSRO_Client\` (`Data.pk2`, `Map.pk2`, `Media.pk2`, `Music.pk2`, `Particles.pk2`) سليمة وتحمل الترويسة `JoyMax File Manager!`.
- **فحص `SQL Server` (`.\SQLEXPRESS`):** القواعد الأربع (`SRO_CERTIFICATION`, `SRO_VT_ACCOUNT`, `SRO_VT_LOG`, `SRO_VT_SHARD`) متصلة (`ONLINE`).
- **خريطة المنافذ المرصودة:**
  - `GatewayServer`: `15779` | `AgentServer`: `15884` | `SR_GameServer`: `15885`
  - `SR_ShardManager`: `15883` | `DownloadServer`: `15881` | `GlobalManager`: `15880`
  - `FarmManager`: `15882` | `MachineManager`: `25880` | `Certification`: `32000` | `Billing`: `15778`
- **ملاحظات مرصودة:** تحذير غير معطّل في `2026-12-27_FatalLog.txt` بسبب غياب الإجراء المخزن `_ExistsServiceOffRentItem`، ومجلد `01_ServerFiles\VSRO_TestIn\Data\` فارغ.
- **الملفات الناتجة:**
  - `docs/phase-0-technical-audit.md`
  - `audit/audit-summary.json`
  - `audit/run-audit.ps1`

### ثالثاً: تنفيذ `Phase 1: Asset Extraction` (استخراج وتحويل الأصول)
تم بناء أدوات استخراج وتحويل بلغة `Python` في `asset-pipeline/`:
- `pk2_reader.py`: قارئ أرشيفات `PK2` مع فك تشفير `Joymax Blowfish` (فهرسة `Data.pk2` = `49,467` ملف، و `Map.pk2` = `14,354` ملف).
- `sro_formats.py`: محلل صيغ `.bsr`, `.bms`, `.bmt`, `.ddj`, `.m` (مع تصحيح خطوة قراءة ارتفاعات `.m` إلى `7` بايت لكل رأس).
- `glb_exporter.py` و `extract_phase1.py`: توليد ملفات `glTF 2.0 Binary (.glb)` مع الأنسجة المدمجة.
- **المخرجات في `asset-pipeline/output/` و `client/public/assets/`:**
  - `chinaman_warrior.glb` (`1,004` رأس، `1,338` مثلث، `2` PNG)
  - `stoneghost.glb` (`663` رأس، `923` مثلث، `1` PNG)
  - `jangan_terrain.glb` (تضاريس `6` مناطق في `Jangan`: `X=167..169, Z=97..98`، `56,454` رأس، `110,592` مثلث)
  - `jangan_heightmap.json` (شبكة ارتفاعات `289×193` لقراءة ارتفاع الأرض لحظياً)
  - `manifest.json` وتقرير `docs/phase-1-asset-extraction.md`.

### رابعاً: تنفيذ `Phase 2: Web Renderer` وتجربة الـ HUD الكلاسيكي
- تم تجهيز مشروع **`Babylon.js + TypeScript + Vite`** في:
  - `client/package.json`، `client/tsconfig.json`، `client/vite.config.ts`، `client/src/main.ts`، `client/src/style.css`، `client/index.html`.
- أثناء التنفيذ، تعذر إكمال `npm install` وتحميل `cdn.babylonjs.com` من بيئة الجلسة بسبب أخطاء اتصال (`ECONNRESET` / `timed out`).
- كحل مؤقت للعمل `Offline`، تم بناء عارض `WebGL 2` مباشر في `client/server.mjs` و `client/public/` (`index.html`, `style.css`, `app.js`) وتم التحقق منه بصرياً في المتصفح على `http://127.0.0.1:5173/`.
- بناءً على طلبك بعدم إعادة اختراع العجلة والاعتماد على **`Babylon.js` الرسمي** ومكتبات جاهزة عند استكمال العمل من البيت، تم إيقاف التطوير اليدوي وتوثيق المشروع هنا.

---

## 2. هيكل المجلدات الحالي (`E:\SilkroadServer\SilkroadServer\web`)

- `docs/` — تقارير المراحل (`phase-0-technical-audit.md`, `phase-1-asset-extraction.md`, `phase-2-web-renderer.md`).
- `audit/` — مخرجات الفحص التقني وسكربت الفحص `run-audit.ps1`.
- `asset-pipeline/` — أدوات استخراج وتحويل `PK2` إلى `GLB` (`pk2_reader.py`, `sro_formats.py`, `glb_exporter.py`, `extract_phase1.py`, `extracted/`, `output/`).
- `client/` — عميل الويب:
  - `src/main.ts` و `package.json` — نسخة `Babylon.js + TypeScript` (تُستكمل بعد `npm install`).
  - `public/` و `server.mjs` — نسخة `WebGL 2` المحلية المؤقتة الجاهزة للتشغيل `Offline`.
- `gateway/` — (فارغ، مخصص لطبقة `WebSocket / vSRO Protocol` في `Phase 4` و `Phase 7`).
- `backend/` — (فارغ، مخصص لـ `Laravel` لاحقاً).

---

## 3. خطوات الاستكمال في البيت

### أ. الانتقال لمسار `Babylon.js + TypeScript` الرسمي (الموصى به)
افتح `PowerShell` في البيت ونفذ:
```powershell
cd E:\SilkroadServer\SilkroadServer\web\client
npm install
npm run dev
```
ثم افتح المتصفح على رابط `Vite` الظاهر (عادة `http://127.0.0.1:5173/`) للعمل مباشرة على `src/main.ts` و `Babylon.js`.

### ب. تشغيل النسخة المحلية الحالية (`Offline`) للمعاينة السريعة
```powershell
node E:\SilkroadServer\SilkroadServer\web\client\server.mjs
```
ثم افتح `http://127.0.0.1:5173/`.

### ج. إعادة تشغيل فحص `Phase 0` أو استخراج الأصول في أي وقت
```powershell
powershell -ExecutionPolicy Bypass -File E:\SilkroadServer\SilkroadServer\web\audit\run-audit.ps1
python E:\SilkroadServer\SilkroadServer\web\asset-pipeline\extract_phase1.py
```

---

## 4. خارطة الطريق المتبقية عند الاستكمال
1. **إكمال `Phase 3` على `Babylon.js`:** حركة الشخصية + الكاميرا + الأنيميشن (`.ban`) + استخراج مباني وأسوار `Jangan` (`.o2`).
2. **`Phase 4` & `Phase 7` (`gateway/`):** استخدام مكتبة بروتوكول `vSRO` جاهزة لربط `WebSocket (WSS)` مع `GatewayServer (15779)` و `AgentServer (15884)`.
3. **`Phase 5–6`:** القتال، `Inventory`، `Party`، وربط `Laravel` في `backend/`.
