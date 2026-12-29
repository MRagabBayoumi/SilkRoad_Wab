# تقرير المرحلة الثانية — استخراج وتحويل الأصول (`Phase 1: Asset Extraction`)

- **تاريخ التنفيذ:** `2026-12-27`
- **المسار:** `D:\SilkroadServer\web\asset-pipeline\`
- **الحالة:** **مكتمل (PASS)**

---

## 1. الأدوات المبنية (`Asset Pipeline Tools`)

تم بناء خط تحويل مؤتمت بالكامل بلغة `Python` بدون الحاجة لأي خطوات يدوية:

- [pk2_reader.py](file:///D:/SilkroadServer/web/asset-pipeline/pk2_reader.py) — قارئ أرشيفات `PK2` مع فك تشفير `Joymax Blowfish` وفهرسة الملفات (`Media.pk2`, `Data.pk2`, `Map.pk2`).
- [sro_formats.py](file:///D:/SilkroadServer/web/asset-pipeline/sro_formats.py) — محلل صيغ `Silkroad` الثنائية (`JMXVRES 0109` `.bsr`, `JMXVBMS 0110` `.bms`, `JMXVBMT 0102` `.bmt`, `JMXVDDJ 1000` `.ddj`, `JMXVMAPM1000` `.m`).
- [glb_exporter.py](file:///D:/SilkroadServer/web/asset-pipeline/glb_exporter.py) — مصدّر مباشر إلى صيغة `glTF 2.0 Binary (.glb)` مع تضمين الأنسجة (`PNG`) والمواد (`PBR`).
- [extract_phase1.py](file:///D:/SilkroadServer/web/asset-pipeline/extract_phase1.py) — السكربت الرئيسي لاستخراج وتحويل أصول المرحلة وتوليد `manifest.json`.

---

## 2. مخرجات المرحلة (`Output GLB Assets`)

تم الاستخراج من `Data.pk2` (`49,467` ملف) و `Map.pk2` (`14,354` ملف) إلى المجلد `asset-pipeline/output/`:

| الأصل (`Asset`) | المصدر | عدد الرؤوس (`Vertices`) | عدد المثلثات (`Triangles`) | الـ `Meshes` / الصور | حجم ملف `.glb` |
| :--- | :--- | ---: | ---: | :---: | ---: |
| `chinaman_warrior.glb` | `res/char/china/chinaman_warrior.bsr` | `1,004` | `1,338` | `9` meshes / `2` PNG | `206,796` bytes |
| `stoneghost.glb` | `res/mob/china/stoneghost.bsr` | `663` | `923` | `2` meshes / `1` PNG | `254,648` bytes |
| `jangan_terrain.glb` | `Map.pk2` (`X=167..169, Z=97..98`) | `56,454` | `110,592` | `6` regions (`97x97` grid each) | `2,475,184` bytes |

---

## 3. اختبار القبول للمرحلة (`Phase 1 Acceptance Criteria`)

- [x] فك تشفير وقراءة `Data.pk2` و `Map.pk2` بنجاح.
- [x] استخراج وتحويل شخصية (`chinaman_warrior.glb`) ووحش (`stoneghost.glb`) مع الأنسجة المضمنة.
- [x] استخراج وتحويل خريطة تضاريس مدينة `Jangan` (`6` مناطق: `97/167.m` إلى `98/169.m`).
- [x] التحقق من سلامة بنية `glTF 2.0 Binary (.glb)` وتوليد [manifest.json](file:///D:/SilkroadServer/web/asset-pipeline/output/manifest.json).

**الخطوة التالية:** **`Phase 2: Web Renderer`** — بناء عارض `Babylon.js + TypeScript` داخل `client/` لتحميل وعرض `jangan_terrain.glb` و `chinaman_warrior.glb` و `stoneghost.glb` في المتصفح.
