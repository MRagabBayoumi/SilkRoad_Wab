# تقرير التدقيق التقني — المرحلة الأولى (`Phase 0: Technical Audit`)

- **تاريخ الفحص:** `2026-12-27`
- **مسار السيرفر والملفات:** `D:\SilkroadServer`
- **مسار مشروع الويب:** `D:\SilkroadServer\web`
- **النتيجة العامة:** **ناجح (PASS)** — الملفات الأساسية والأرشيفات وقواعد البيانات سليمة ومتطابقة مع الإصدار المستهدف `vSRO 1.188`.

---

## 1. التحقق من الإصدار الفعلي (`Version & Locale Verification`)

تم التحقق من الإصدار مباشرة من جدول `SRO_VT_ACCOUNT.dbo._ModuleVersion` ومن ملف إعدادات السيرفر `server.cfg`:

| المعامل | القيمة الفعلية المرصودة | المصدر |
| :--- | :--- | :--- |
| `nID` | `305` (`nValid = 1`) | `SRO_VT_ACCOUNT._ModuleVersion` |
| `nVersion` | `188` (`vSRO 1.188`) | `SRO_VT_ACCOUNT._ModuleVersion` |
| `szVersion` | `2011_08_16_1` | `SRO_VT_ACCOUNT._ModuleVersion` |
| `nContentID` | `22` | `SRO_VT_ACCOUNT._ModuleVersion` & `SRO_CERTIFICATION.Shard` |
| `LOCALE` | `LOCALE_VIETNAM` | `01_ServerFiles\VSRO_TestIn\server.cfg` |
| اسم الـ `Shard` | `Nile SRO` (`MaxUser = 1000`) | `SRO_CERTIFICATION.Shard` |

---

## 2. جرد وفحص سلامة ملفات العميل (`Client & PK2 Archives`)

المسار: `D:\SilkroadServer\03_Client\VSRO_Client\`

تم فحص الترويسة الثنائية (`Header Signature`) لجميع ملفات `PK2` للتأكد من عدم تلفها، وجميعها تحمل التوقيع الصحيح `JoyMax File Manager!`:

| اسم الملف | الحجم (Bytes) | الحجم التقريبي | توقيع الترويسة (`Header`) | الحالة |
| :--- | ---: | :--- | :--- | :--- |
| `Data.pk2` | `2,136,580,096` | `1.99 GB` | `JoyMax File Manager!` | سليم |
| `Map.pk2` | `929,021,952` | `886.0 MB` | `JoyMax File Manager!` | سليم |
| `Media.pk2` | `732,672,000` | `698.7 MB` | `JoyMax File Manager!` | سليم |
| `Music.pk2` | `62,140,416` | `59.3 MB` | `JoyMax File Manager!` | سليم |
| `Particles.pk2` | `81,129,472` | `77.4 MB` | `JoyMax File Manager!` | سليم |

**ملفات إضافية مرصودة:**
- `sro_client.exe` (`11,485,184` bytes)، `SilkroadLauncher.exe` (`1,969,152` bytes)، `silkroad.exe` (`778,240` bytes)، `GFXFileManager.dll` (`458,752` bytes)، `Pk2Writer.dll` (`15,872` bytes).
- **النسخ الاحتياطية (`05_Backups/`):** تحتوي على `Media.pk2` (`732,082,176` bytes) ومجلد `Original_ServerExes/` يضم النسخ الأصلية للـ EXEs.
- **الأدوات (`04_Tools/`):** تحتوي على `Pk2Extractor Lite.exe` (`776,192` bytes) و `Pk2Editor Lite.exe` (`154,624` bytes).

---

## 3. فحص قواعد البيانات (`Microsoft SQL Server Express`)

- **الخادم:** `.\SQLEXPRESS` (الخدمة `MSSQL$SQLEXPRESS` و `SQLBrowser` في حالة `Running`).
- **النسخ الاحتياطية (`.bak`) في `02_Database\VSRO_Database\`:** `SRO_CERTIFICATION.bak`, `SRO_VT_ACCOUNT.bak`, `SRO_VT_LOG.bak`, `SRO_VT_SHARD.bak`.
- **الحالة الحالية:** القواعد الأربع مستعادة ومتصلة (`ONLINE`) في `.\SQLEXPRESS`:

| قاعدة البيانات | الحالة | عدد الجداول | عدد الـ Stored Procedures | بيانات مرجعية مرصودة |
| :--- | :--- | ---: | ---: | :--- |
| `SRO_CERTIFICATION` | `ONLINE` | `9` | `0` | `Shard`: `Nile SRO` (`ID=3`, `ContentID=22`) |
| `SRO_VT_ACCOUNT` | `ONLINE` | `50` | `97` | `TB_User`: `1`، `_ModuleVersion`: `188` |
| `SRO_VT_LOG` | `ONLINE` | `7` | `46` | — |
| `SRO_VT_SHARD` | `ONLINE` | `210` | `383` | `_Char`: `2`، `_Items`: `10`، `_RefObjCommon`: `35,818`، `_RefSkill`: `33,787`، `_RefRegion`: `2,462`، `_Guild`: `1` |

---

## 4. خريطة المنافذ وبنية السيرفر (`Server Topology & Ports`)

المسار: `D:\SilkroadServer\01_ServerFiles\VSRO_TestIn\` (تم استخراج المنافذ من `SRO_CERTIFICATION.dbo.ServerBody` و `Certification.xml` و `server.cfg`):

| الوحدة (`Module`) | المنفذ (`BindPort`) | الدور في المعمارية |
| :--- | :--- | :--- |
| `Certification` | `32000` | المصادقة الداخلية بين وحدات السيرفر |
| `Billing` (`Replace.Certification.exe`) | `15778` | خدمة الفوترة المحلية (`http://127.0.0.1:15778/`) |
| `GlobalManager` | `15880` | إدارة العنقود وتنسيق الخوادم |
| `MachineManager` | `25880` | إدارة الآلة والموارد |
| `GatewayServer` | `15779` | **نقطة اتصال الدخول الأولى للعميل** (مطلوب للـ `Web Gateway`) |
| `DownloadServer` | `15881` | توزيع التحديثات |
| `FarmManager` | `15882` | إدارة المزرعة (`FarmID=20`) |
| `SR_ShardManager` | `15883` | إدارة بيانات الـ Shard و SQL |
| `AgentServer` | `15884` | **نقطة اتصال اللعب والجلسات للعميل** (مطلوب للـ `Web Gateway`) |
| `SR_GameServer` | `15885` | محرك العالم والقتال والخرائط (`Map1.CS3`, `Map2.CS3`) |

---

## 5. فحص بيئة التطوير والأدوات (`Runtime & Tooling`)

| الأداة / البيئة | الحالة | الإصدار / المسار | الاستخدام المخطط |
| :--- | :--- | :--- | :--- |
| `Node.js` / `npm` | متوفر | `v24.20.0` / `npm 11.19.0` | `Babylon.js + TypeScript` و `WebSocket Gateway` |
| `Python` | متوفر | `Python 3.14.7` | سكربتات معالجة وتحويل الأصول (`Phase 1`) |
| `PHP` / `Composer` | متوفر | `PHP 8.5.0` | `Laravel Backend` |
| `Git` | متوفر | مثبت | إدارة الإصدارات |
| `sqlcmd` / `dotnet` | غير موجود في `PATH` | — | تم الاتصال بـ SQL عبر `.NET SqlClient` بنجاح |

---

## 6. الملاحظات والمخاطر المرصودة أثناء التدقيق (`Findings & Risks`)

1. **خطأ SQL غير معطّل في `SR_ShardManager`:** سجل `2026-12-27_FatalLog.txt` يظهر `Could not find stored procedure '_ExistsServiceOffRentItem'`، ورغم ذلك أكمل `SR_ShardManager` و `SR_GameServer` التشغيل بنجاح. يُنصح بإضافة الإجراء المخزن لاحقاً لتجنب الأخطاء في السجل.
2. **تحذير `Schedule Manager`:** ظهر `g_pServerBodyOfMyself is NULL !!` في `SR_ShardManager` أثناء الإقلاع قبل استلام التعريف من `GlobalManager` (تحذير متكرر في حزم `vSRO` عند التشغيل المتوازي).
3. **مجلد `Data/` داخل السيرفر فارغ:** يحتوي `01_ServerFiles\VSRO_TestIn\Data\` على `0` ملفات بينما `Script\` يحتوي على عنصر واحد. يجب التحقق في `Phase 1` مما إذا كان `SR_GameServer` يعتمد على `Map1.CS3` / `Map2.CS3` فقط أم يحتاج لاستخراج `Data` (مثل `navmesh`) عند تشغيل الـ World الكامل.
4. **انقطاع `Keep-Alive` عند إغلاق `SR_GameServer`:** وجود ملفات `.dmp` وسجل `cannot establish keep alive session : 127.0.0.1 15885` يعكس إغلاقاً غير نظيف للخادم أثناء التجارب السابقة.
5. **عدم وجود `Blender` في `PATH`:** المرحلة القادمة (`Phase 1: Asset Extraction`) تتطلب أداة تحويل نماذج `Silkroad` (`.bsr` / `.bms` / `.bmt` / `.ddj`) إلى `glTF / GLB` (عبر `Blender` أو محول `Python/Node` مخصص).

---

## 7. اختبار القبول للمرحلة (`Phase 0 Acceptance Criteria`)

- [x] فحص أرشيفات `PK2` والتأكد من سلامة الترويسة (`JoyMax File Manager!`).
- [x] تحديد الإصدار الفعلي (`vSRO 1.188` — `ContentID 22` — `2011_08_16_1`).
- [x] التحقق من قواعد بيانات `SQL Server` والجداول والـ `Stored Procedures`.
- [x] توثيق المنافذ وبنية السيرفر (`GatewayServer: 15779`, `AgentServer: 15884`).
- [x] حفظ مخرجات الفحص في `D:\SilkroadServer\web\audit\`.

**الخطوة التالية:** الانتقال إلى **`Phase 1: Asset Extraction`** (استخراج خريطة `Jangan` وشخصية ووحش من `Data.pk2` / `Map.pk2` / `Media.pk2` وتحويلها إلى `glTF / GLB`).
