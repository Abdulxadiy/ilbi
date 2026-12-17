# Do‘kon egasi: rasmli ish yo‘riqnomasi

Yangilangan: **2026-10-14**. Rasmlar amaldagi interfeysdan, sun’iy demo ma’lumotlar bilan olingan. Strelka yonidagi raqam shu rasm ostidagi qadamni ko‘rsatadi. Rasmni bosib kattalashtirish mumkin.

## 1. Ishni to‘g‘ri do‘kondan boshlang

![Faol do‘kon tanlagichi — boshqa do‘konga o‘tish](../rasmlar/focused/tenant_switch.webp)

1. Yuqoridagi do‘kon nomini bosing va ishlayotgan do‘koningizni tanlang.
2. Katalog, ombor, qarz va kassadagi ma’lumotlar shu tanlovga bog‘liq. Amal qilishdan oldin nomni tekshiring.

Yangi sotuvchi profilini **Mening do‘konlarim**dan yuboring. Profil tasdiqlanishi, amal qilish muddati va do‘konga bog‘langanini tekshiring.

## 2. Mahsulot yaratish

![Katalogdagi import va yangi mahsulot tugmalari](../rasmlar/focused/catalog_tools.webp)

1. Ko‘p tovarni birga kiritish uchun **Fayldan yuklash**ni tanlang.
2. Bitta yangi tovar uchun **Yangi Tovar**ni bosing.

![Yangi mahsulot oynasi — nom va kategoriya maydonlari](../rasmlar/focused/catalog_create.webp)

1. Mahsulot nomini yozing.
2. Kategoriyani tanlang. Birlik, hamkor, minimal va sotuv narxlarini tekshiring. Boshlang‘ich qoldiq kerak bo‘lsa, kirim tanlovini yoqib miqdor va tannarx kiriting; aks holda tovar omborsiz yaratiladi.
3. **Mahsulotni Yaratish**ni bosing va katalogdan natijani tekshiring.

**Fiskal rekvizitlar (ixtiyoriy)** qismida mahsulotga mos MXIK (IKPU) va qadoq kodini kiriting.
Kodlarni [Soliq katalogi](https://tasnif.soliq.uz/)dan tekshiring; shtrix-kod alohida maydon hisoblanadi.
Keyin ularni mahsulotning **Tahrirlash** oynasidan to‘ldirish yoki tozalash mumkin.
Yangi savdoda mahsulot nomi, varianti, birligi va kodlari chek uchun alohida saqlanadi;
katalogdagi keyingi tahrir ushbu chekni o‘zgartirmaydi. Kiritilgan MXIK/qadoq kodi chek nusxasida ham ko‘rsatiladi.
Eski cheklarga hozirgi katalogdan yangi fiskal rekvizitlar yozilmaydi.

## 3. Excel/CSV import

![Import oynasi — shablon, fayl va tekshirish](../rasmlar/focused/catalog_import.webp)

1. **Shablonni yuklash**ni bosing va aynan shu ustunlardan foydalaning.
2. To‘ldirilgan faylni tanlang. Limit: 1 000 qator, 8 MB. Sana `YYYY-MM-DD`, shtrix-kod matn ko‘rinishida bo‘lsin.
3. **Qatorlarni tekshirish**ni bosing. Xatolarni faylda tuzatib qayta yuklang. Tekshiruv muvaffaqiyatli bo‘lgach **Tasdiqlash va saqlash**ni bosing. Tekshirishning o‘zi katalogga yozmaydi.

## 4. Shtrix-kod yorlig‘i

Mahsulot kartasidagi **Yorliq chop etish**ni bosing.

![Yorliq oynasi — qog‘oz, o‘lcham va chop etish](../rasmlar/focused/catalog_labels.webp)

1. A4 yoki yorliq printerini tanlang.
2. Eni, bo‘yi va nusxalar sonini kiriting. Faqat shtrix-kod kerak bo‘lsa nom va narx belgilashlarini o‘chiring.
3. Namunani tekshirib **Chop etish**ni bosing. Brauzerda 100% masshtabni qo‘llang.

## 5. Tovar kirimi va partiyalar

**Ombor → + Tovar Kirimi**ni oching.

![Kirim oynasi — qidiruv, qatorlar va tasdiqlash](../rasmlar/focused/inventory_intake.webp)

1. Tovarni skanerlang yoki nomini yozib **Enter** bosing. Qatordagi miqdor va tannarxni fakturaga mos kiriting. Kerak bo‘lsa partiya va yaroqlilik sanasini yozing.
2. Qatorlar va jami summani tekshirib **Partiyani Tasdiqlash**ni bosing. “Qoralama saqlandi” yozuvi kirim omborga o‘tdi degani emas.

![Omborning partiyalar va yaroqlilik bo‘limi](../rasmlar/focused/inventory_batches.webp)

1. **Partiyalar va yaroqlilik**ni ochib, kerakli mahsulot va muddat filtrini tanlang. Muddati o‘tgan yoki yaqinlashayotgan partiyalarni tekshiring.

O‘zingizning do‘konlaringiz (filiallar) orasidagi ko‘chirish **Filialga o‘tkazish** orqali (chap menyu → Ombor); boshqa sotuvchiga savdo **B2B** orqali yuritiladi. Qabul/rad etish va jismoniy qaytarish alohida amallar: rad etish tovar jismonan qaytdi degani emas.

Filialga jo‘natish: qaysi filialga ekanini tanlang, tovarni nomi yoki shtrix-kodi bilan qidirib qo‘shing, miqdorini yozing va **Jo‘natish**ni bosing. Tovar filial **Qabul qilish**ni bosguncha «Yo‘lda» turadi. Qabul qiluvchi har bir qatorda kelgan miqdorni tekshiradi; filialda yo‘q tovar uchun mavjud kategoriyani tanlaydi yoki yangisini yozadi. Ortga qaytarilgan tovar ham xuddi shunday qabul qilinadi.

## 6. POS’da to‘lovga o‘tish

Bu misol demo muhitidan. Kassa savdosi do‘konga tasdiqlangan sotuvchi profili biriktirilgach ochiladi. ILBI cheki savdo nusxasi, fiskal chek emas: fiskal chekni sotuvchi o‘z onlayn kassa apparati yoki virtual kassasidan beradi.

![POS savati — to‘lovga o‘tish tugmasi](../rasmlar/focused/pos_cart.webp)

1. Skaner yoki qidiruv bilan tovar qo‘shing. Savatdagi mahsulot, miqdor va narxlarni tekshirib **To‘lovga O‘tish**ni bosing.

![To‘lov oynasi — usul va qabul qilingan summa](../rasmlar/focused/pos_payment.webp)

1. Haqiqiy to‘lov usulini tanlang: naqd, karta yoki nasiya. Nasiya bo‘lsa mijozni tanlang.
2. Naqd to‘lovda olingan summani kiriting, qaytimni tekshiring va tasdiqlang. USD kalkulyatori alohida hisoblash vositasi.

**Savdolar**dan chek tafsilotini ochish, chiqarish va tegishli vakolat bilan 7 kun ichida sababli to‘liq/qisman qaytarish mumkin. Xatoda yangi savdo kiritishdan oldin tarixni tekshiring.

Kassa, **Savdolar**, **Tarix** va A4 fakturada **Ulashish** tugmasi mavjud. Webda chek havolasini nusxalang yoki brauzer qo‘llasa ilova orqali ulashing. **PDF faylini yuklab olish** hujjatni bevosita brauzerdan yuklab beradi. Ochiq elektron chek sahifasida ham **PDF yuklab olish** tugmasi mavjud. Windows/Linux ilovasida **PDF faylini saqlash** orqali fayl tanlangan joyga saqlanadi; tayyor faylni boshqa ilovaga biriktirib ulashing. Fakturadagi qo‘yilgan imzolar PDF nusxasiga ham kiradi.

Offline chek havolasi serverga sinxronlangandan keyin ishlaydi. Hali yuborilmagan chek yoki internet bo‘lmaganda PDF nusxasini saqlash mumkin.

## 7. Qarz to‘lovi

**Qarzlar**dan mijozni topib **Qarz To‘lash**ni bosing.

![Qarz to‘lovi oynasi — summa va saqlash](../rasmlar/focused/debt_payment.webp)

1. Haqiqiy olingan summani kiriting; valyuta, naqd/karta va pul tushgan do‘konni tekshiring.
2. **To‘lovni Saqlash**ni bosing va tarixga yozilganini tekshiring. Bu amal ruxsatli xodimga ham berilishi mumkin; tuzatish egaga tegishli.

Fayldan yoki oldingi dasturdan kelgan qarz **Boshlang‘ich qarz** deb yoziladi; boshqa tuzatishlar qarz qo‘shilganini yoki kamaytirilganini aytadi. Qarz chegarasi haqidagi bildirishnomaning **Ochish** tugmasi shu mijozni ochadi.

## 8. Smenani yopish

**Kassa va smena → Smenani Yopish (Z-Report)**ni oching.

![Smenani yopish — sanalgan naqd va hisobot](../rasmlar/focused/shift_close.webp)

1. Kassadagi haqiqiy naqdni sanab kiriting. Tafovut chiqsa sababini yozing.
2. **Smenani Yopish & Z-Chek**ni bosing va hisobotni tekshiring. Telegramga yuborish do‘kon sozlamalariga bog‘liq.

Ochilgan Z-hisobotdagi **Ulashish** orqali uning PDF nusxasini ham saqlash mumkin.

## 9. Xodim va yordam

**Xizmatlar va sozlamalar → Chek va soliqlar** bo‘limida do‘konning soliq rejimi, QQS maqomi va stavkasi,
narxga QQS kiritilganligi yoki ustiga qo‘shilishi, AOS hamda foyda solig‘i sozlanadi. AOS va foyda solig‘i
sotuvchining sozlamalari sifatida saqlanadi; xaridor to‘loviga qo‘shilmaydi va bitta chekdan hisoblanmaydi.
Chekning manzili, telefon va matnlari, 58/80 mm qog‘ozi, kassir/mijoz nomi va mahsulot bo‘yicha QQS ko‘rinishi
ham shu yerda boshqariladi. STIR va rasmiy nom biriktirilgan sotuvchi profilidan olinadi.

Saqlashdan oldin jonli namunani tekshiring. O‘zgarishlar yangi savdolarga qo‘llanadi; eski savdoning summalari
va saqlangan chek sozlamalari o‘zgarmaydi. Soliq ma’lumoti saqlanmagan eski cheklar qayta hisoblanmaydi.
Bu sozlamalar fiskal provayderga ulanishni almashtirmaydi.

Xodimga boshqarishni topshirish uchun ruxsatlar ichidagi **Do‘kon sozlamalarini boshqarish**
(`tenants.manage_settings`)ni bering. Bu ruxsat chek/soliq, kurs va bildirishnoma sozlamalariga,
shu jumladan sozlangan hisobotlarni qo‘lda jo‘natishga ham amal qiladi; boshqa do‘konga kirish bermaydi.

![Xodimlar — qo‘shish va email taklifi](../rasmlar/focused/employees_actions.webp)

1. **Xodim qo‘shish** orqali shaxsiy telefon, lavozim va zarur ruxsatlarni belgilang.
2. Email mavjud bo‘lsa **Emailga yuborish** orqali xavfsiz taklifni yuboring. Ruxsat tahriri, bloklash, arxivlash va ishdan bo‘shatish tugmalarini vazifasiga mos ishlating.

**Yordam markazi** orqali o‘zbekcha, ruscha yoki inglizcha murojaat yozishingiz va zarur skrinshotni yuborishingiz mumkin. Operator: **+998 77 021 21 49**, **@abdulxadiy_0**. AI hozircha ulanmagan.

## 10. Yon menyu va platforma ichidan qidirish

Yon menyu tepasidagi belgilar bo‘limlar guruhini tanlaydi: **Savdo** (kassa, savdolar, nasiyalar, smena), **Ombor va katalog**, **Hisobot va nazorat**, **Boshqaruv**. Ochiq sahifa qaysi guruhda bo‘lsa, o‘sha belgi o‘zi tanlanadi; tanlov shu kompyuterda eslab qolinadi. **Ish stoli** belgilar ustida, yordam va profil pastda doim ko‘rinadi.

Yon menyudagi qidiruv oynasi (yoki **Ctrl + K**) bo‘limlar bilan birga ularning ichidagi kartalar, tablar, sozlamalar va amallarni topadi. Masalan, **chegirma** deb yozsangiz **Kassadagi chegirma chegarasi** (Xizmatlar va sozlamalar → Chek va soliqlar) chiqadi; **kurs**, **telegram**, **z-hisobot**, **kirim** kabi so‘zlar ham ishlaydi. Natijani bosganda sahifa ochiladi, kerakli tab tanlanadi va karta bir lahza yoritiladi.

Ikki harfdan keyin **Yozuvlar** ostida do‘koningizning tovarlari, mijozlari va cheklari ham chiqadi. Har bir xodim faqat o‘z ruxsatlari ochadigan joylarni ko‘radi. Telefon ilovasida menyudagi qidiruv do‘kon sozlamalarining bo‘limlarini (kurs, chek, Telegram, hisobot jadvali) va ichki ekranlarni ham topadi.
