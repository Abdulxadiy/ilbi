# Do‘kon egasi: rasmli ish yo‘riqnomasi

Yangilangan: **2026-12-18** (ILBI v2.1.14). Rasmlar hozirgi interfeysdan, sun’iy demo do‘kon ma’lumotlari bilan olingan. Rasmdagi raqam shu rasm ostidagi qadam raqamiga mos keladi. Rasmni bosib kattalashtirish mumkin. Telefon ilovasi uchun alohida **Telefon ilovasi: rasmli qo‘llanma** bor.

## 1. Menyu, do‘kon tanlash va qidiruv

![Yon menyu — bo‘lim guruhlari, qidiruv, faol do‘kon va tez amallar](../rasmlar/focused/menu_tabs.webp)

1. Yon menyu tepasidagi belgilar bo‘limlar guruhini tanlaydi: **Savdo** (kassa, savdolar tarixi, eski savdolar, mijoz nasiyalari, kassa va smena, aksiyalar, bonuslar, B2B), **Ombor va katalog** (katalog, narxlar, to‘plamlar, ombor, filialga o‘tkazish, ombor hujjatlari, inventarizatsiya, ombor tahlili, ta’minotchilar), **Hisobot va nazorat** (hisobotlar, tarix, audit jurnali), **Boshqaruv** (do‘konlarim, xodimlar, sozlamalar). Ochiq sahifaning guruhi o‘zi tanlanadi.
2. Qidiruv oynasi (yoki **Ctrl + K**) bo‘limlarni, ularning ichidagi tab va sozlamalarni, ikki harfdan keyin esa do‘koningizning tovarlari, mijozlari va cheklarini ham topadi.
3. Tepadagi do‘kon nomi — hozir ishlayotgan do‘kon. Katalog, ombor, kassa, qarz va hisobotlar shu do‘konga tegishli.
4. **Yangi** tugmasi: yangi sotuv (kassa) yoki xodimga topshiriq / eslatma biriktirish.

![Do‘kon tanlagichi](../rasmlar/focused/tenant_switch.webp)

1. Do‘kon nomini bosing va ishlayotgan do‘koningizni tanlang. Amal qilishdan oldin nomni tekshiring.

![Qidiruv natijalari](../rasmlar/focused/search.webp)

1. So‘z yozing: masalan **chegirma**, **kurs**, **telegram**, **z-hisobot**, **kirim**.
2. Natijani bosing: sahifa ochiladi, kerakli tab tanlanadi va karta bir lahza yoritiladi. Kirill yozuvi va o‘/o, x/h farqi xalaqit bermaydi. Har bir xodim faqat o‘z ruxsati ochadigan joylarni ko‘radi.

Yangi do‘konda savdo boshlash uchun: **Mening do‘konlarim** → sotuvchi profilini yuboring (YTT yoki MChJ, STIR) → platforma administratori tasdiqlaydi → profilni do‘konga biriktiring → kassada smenani oching.

## 2. Katalog: tovar qo‘shish, import va yorliq

![Katalog asboblari](../rasmlar/focused/catalog_tools.webp)

1. **Excel / CSV** — ko‘p tovarni fayldan kiritish.
2. **Yorliqlar** — ko‘p tovarga birdan shtrix-kod yorlig‘i.
3. **Yangi mahsulot** — bitta yangi tovar.
4. **Narxni tez o‘zgartirish** — tovar qatoridagi narxni shu yerning o‘zida tahrirlash.

![Yangi mahsulot oynasi](../rasmlar/focused/catalog_create.webp)

1. Tovar nomini yozing.
2. Kategoriyani tanlang. Tovar narxi kategoriyaning valyutasida (so‘m yoki dollar) yuritiladi.
3. Sotuv, minimal va hamkor narxlarini kiriting. Boshlang‘ich qoldiq kerak bo‘lsa, kirimni yoqib miqdor va tannarxni yozing; aks holda tovar omborsiz yaratiladi.
4. **Saqlash**ni bosing va katalogdan natijani tekshiring.

Tovar qatoridagi **Karta** tugmasida: 20 tagacha qo‘shimcha shtrix-kod, artikul, qadoq (masalan, «quti» = 12 dona), o‘tkazma narxi, tarozi tovari va PLU, **Fiskal rekvizitlar** (MXIK/IKPU va qadoq kodi; kodlarni [Soliq katalogi](https://tasnif.soliq.uz/)dan tekshiring). Savdoda tovar nomi va kodlari chek uchun alohida saqlanadi: katalogdagi keyingi tahrir eski chekni o‘zgartirmaydi.

![Excel/CSV import oynasi](../rasmlar/focused/catalog_import.webp)

1. **Shablon**ni yuklab oling va aynan shu ustunlardan foydalaning.
2. To‘ldirilgan faylni tanlang. Limit: 1 000 qator, 8 MB. Sana `YYYY-MM-DD`, shtrix-kod matn ko‘rinishida bo‘lsin.
3. Avval **tekshiring**: tekshiruvning o‘zi katalogga yozmaydi. Xatolarni faylda tuzatib qayta yuklang, keyin tasdiqlab saqlang.

![Yorliq chop etish oynasi](../rasmlar/focused/catalog_labels.webp)

1. A4 yoki yorliq printerini tanlang.
2. Tayyor o‘lchamlardan birini (60×40, 58×40, 40×30 mm va boshqalar) tanlang yoki o‘zingiz kiriting.
3. Tovarlarni nomi yoki shtrix-kodi bilan qidirib (skaner ham bo‘ladi) qo‘shing va nusxalar sonini yozing. Narx tushgan bo‘lsa, eski narx ustidan chizilib chiqadi.
4. Namunani tekshirib **Chop etish**ni bosing. Brauzerda 100% masshtabni qo‘llang.

**Kategoriyaga eng kam qoldiq qo‘yish:** kategoriya yaratish yoki tahrirlash oynasidagi **Eng kam qoldiq (ixtiyoriy)** maydoniga son yozing, masalan 10. Shu kategoriyadagi tovarning qoldig‘i 10 ga yetganda u Savdo, Katalog va Omborda qizil bo‘lib ajralib turadi hamda kam qolgan tovarlar xabariga tushadi. Bu faqat ogohlantirish: tovar tugaguncha sotilaveradi. Maydon bo‘sh bo‘lsa, chegara yo‘q.

**Dollardagi kategoriyani so‘mga o‘tkazish:** **Katalog → Kategoriyalar → Tahrirlash** (asosiy kategoriya) → **Valyutani almashtirish** panelida kursni yozib **Hisoblab ko‘rish**ni bosing, natijani tekshirib tasdiqlang. Faqat egasi yoki o‘rinbosar qiladi.

## 3. Narxlar: ommaviy qayta baholash

**Ombor va katalog → Narxlar → Qayta baholash**.

![Narxlarni qayta baholash](../rasmlar/focused/prices_revalue.webp)

1. O‘zgartiriladigan tovarlarni belgilang (bir martada 500 tagacha).
2. Usulni tanlang: foizga yoki summaga oshirish/kamaytirish.
3. Foiz yoki summani yozing.
4. **Jadvalga qo‘llash**ni bosing: eski va yangi narx yonma-yon chiqadi.
5. Tekshirib **Saqlash**ni bosing. Siz ko‘rgan narx shu orada boshqa joyda o‘zgargan bo‘lsa, saqlash to‘xtaydi va yangi narx ko‘rsatiladi.

**Narx tarixi** tabida har bir o‘zgarish kim, qachon, eski va yangi narx hamda sababi (qo‘lda, qayta baholash, kirim, import) bilan yoziladi.

## 4. To‘plamlar

**Ombor va katalog → To‘plamlar**. To‘plam — tarkibi yozilgan oddiy tovar (masalan, «Sovg‘a to‘plami» = 2 choy + 1 shokolad).

![To‘plamlar sahifasi](../rasmlar/focused/bundles.webp)

1. **Yangi to‘plam** — to‘plam tovarini tanlab, tarkibini yozing. Sahifa nechta to‘plam yig‘ish mumkinligini va tannarxini o‘zi hisoblaydi.
2. **Omborda yig‘ish** — tarkibdagi tovarlar ombordan chiqib, to‘plam qoldig‘i ortadi (ombor hujjati bilan).
3. **Qayta ajratish** — to‘plam tarkibiga qaytadi.
4. **Tarkib** — qaysi tovardan nechta ketishi.

## 5. Ombor hujjatlari: kirim, qaytarish, hisobdan chiqarish

**Ombor va katalog → Ombor hujjatlari**. Hujjat avval qoralama bo‘ladi va yakunlangandagina qoldiqqa o‘tadi. Yakunlangan hujjat o‘zgartirilmaydi, faqat bekor qilinadi (qoldiq qaytadi).

![Ombor hujjatlari ro‘yxati](../rasmlar/focused/documents_list.webp)

1. **Yangi kirim** (KR-) — ta’minotchidan kelgan tovar.
2. **Ta’minotchiga qaytarish** (QT-).
3. **Hisobdan chiqarish** (HC-) — buzilgan, yo‘qolgan tovar.
4. **Excel** — ro‘yxatni faylga olish. Hujjatni A4 da chop etish ham mumkin.

![Kirim hujjati](../rasmlar/focused/inventory_intake.webp)

1. Ta’minotchini tanlang.
2. Faktura raqami va sanasini yozing.
3. Tovar qanday olinganini belgilang: **Nasiyaga**, **Naqdga** yoki **Qisman to‘lab** (pastda, «Nasiyaga yoki naqdga»).
4. Tovarni skanerlang yoki nomini yozib qo‘shing.
5. Har qatorda miqdor va asl narxni (kirim narxi) yozing; kerak bo‘lsa yangi sotuv narxi, partiya va yaroqlilik sanasini ham. Qadoqli tovarga necha qadoq kelganini yozsangiz, miqdor o‘zi hisoblanadi (3 quti × 12 = 36 dona).
6. Qatorlar va jami summani fakturaga solishtirib **Yakunlash**ni bosing: kirim shundagina omborga o‘tadi. «Qoralama saqlandi» — kirim omborga o‘tdi degani emas.

### Tovar qabul qilish: tezkor jadval

**Ombor → Tovar qabul qilish** — yetkazib berilgan tovarni bitta jadvalda tez qabul qilish. Bu ham o‘sha kirim hujjati (KR-): ta’minotchi qarzi, Ombor hujjatlari ro‘yxati, Excel va chop etish o‘zgarmaydi.

1. **Yangi qabul** — yuqorida do‘kon, ta’minotchi, faktura raqami va sanasi, izoh. Ta’minotchi tanlangach, tovar nasiyaga yoki naqdga olinganini belgilang.
2. Pastdagi qidiruvda tovarni skanerlang yoki nomini yozing: tovar jadvalga oxirgi kirim narxi bilan tushadi, kursor «Soni» katagiga o‘tadi. Qayta skanerlansa, soni bittaga oshadi. **Enter** qatordagi keyingi katakka o‘tkazadi.
3. Har qatorda: soni, asl narx, Ulgurji 2, Ulgurji 1, sotuv narxi, ustama % va marja %. Bo‘sh narx katagida hozirgi narx kulrang ko‘rinadi; yozilgan narx tovarning yangi narxi bo‘ladi.
4. Yuqoridagi **Ustama ulgurji 2 / ulgurji 1 / sotuv** foizlari yozilmagan narxlarni asl narxdan o‘zi hisoblaydi; **Yaxlitlash** narxni yuqoriga yaxlitlaydi (masalan, 1 000 so‘mgacha). Qo‘lda yozilgan narx o‘zgarmaydi.
5. Ro‘yxatda yo‘q tovar uchun **+** (Yangi mahsulot): nom, kategoriya, o‘lchov birligi va bir nechta shtrix-kod; kerak bo‘lsa ichki shtrix-kod yaratiladi. Qatordagi **✎** xuddi shu oynada tovarning nomi, kategoriyasi va shtrix-kodlarini o‘zgartiradi (qadoq, mavsum kabilar **Tovar kartasi**da); **✕** adashib qo‘shilgan qatorni olib tashlaydi.
6. **⚙** — ustunlarni yoqish va o‘chirish (SKU, Artikul, MXIK, Qadoq soni, Partiya kodi, Yaroqlilik muddati, Izoh). Tanlov har xodim va do‘kon uchun eslab qolinadi.
7. **Amallar → Fayldan yuklash** — Excel yoki CSV fayldan qatorlar (avval **Excel shablonni yuklab oling**). Faylda bitta xato bo‘lsa ham hech narsa qo‘shilmaydi, xato qatorlar ro‘yxati chiqadi.
8. **Saqlash** — tovarlar omborga kirim qilinadi va yozilgan yangi narxlar tovarga o‘tadi, qarz yoki to‘lov ham shu zahoti yoziladi. Nasiyaga olingan qabulni keyin **To‘lov kiritish** bilan to‘laysiz. Tugatmagan ishni **Amallar → Qoralama sifatida saqlash** bilan qoldirib, ro‘yxatdan **Davom ettirish** mumkin.

### Nasiyaga yoki naqdga

![Tovar nasiyaga yoki naqdga olinganini belgilash](../rasmlar/focused/receiving_terms.webp)

1. **Tovar qanday olindi:**
   - **Nasiyaga** — hech narsa to‘lanmadi: qabul summasi ta’minotchiga qarzimiz bo‘lib yoziladi. **To‘lov muddati**ni qo‘ysangiz, muddat o‘tganda qabul «muddati o‘tgan» bo‘lib ko‘rinadi.
   - **Naqdga** — pul darhol to‘landi: qarz yozilmaydi.
   - **Qisman to‘lab** — hozir to‘langan summani yozasiz, qolgani nasiyaga o‘tadi.
2. **Pul qayerdan** — Kassadan naqd, Karta, Bank o‘tkazmasi yoki Boshqa. «Kassadan naqd» tanlansa, pul ochiq smenadan «Ta’minotchiga to‘lov» chiqimi bo‘lib o‘zi yoziladi; smena yopiq bo‘lsa, qabul saqlanmaydi va sababi chiqadi.
3. **Hozir → Saqlangach** — shu ta’minotchi bilan hisob qabuldan oldin va keyin qancha bo‘lishi.

Naqdga yoki qisman to‘lab belgilash uchun xodimga «Ta’minotchiga to‘lov» ruxsati kerak; ruxsati bo‘lmasa, qabul nasiyaga yoziladi. Ta’minotchisiz qabul qarz hisobiga tushmaydi. Qabullar va Ombor hujjatlari ro‘yxatini «Nasiyaga olingan», «Naqdga olingan», «to‘lanmagan» va «muddati o‘tgan» bo‘yicha saralash mumkin.

**Ustama va marja.** Ustama — asl narx ustiga qo‘shilgan foiz: (sotuv narxi − asl narx) ÷ asl narx × 100. Marja — sotuv narxining qancha qismi foyda: (sotuv narxi − asl narx) ÷ sotuv narxi × 100. Masalan, asl narx 8 000, sotuv narxi 25 000: ustama 212,5 %, marja 68 %. Ustama foizini yozsangiz, sotuv narxi o‘zi hisoblanadi.

**Kim nimani ko‘radi.** Bo‘lim uchun «Kirim qilish» ruxsati kerak. Asl narx, ustama, marja va summalarni faqat «Asl narxni ko‘rish» ruxsati borlar ko‘radi; narxni o‘zgartirish uchun «Mahsulotni tahrirlash» ruxsati kerak. Ulgurji 2 ustuni faqat uni ko‘rish ruxsati borlarda chiqadi: boshqalarning jadvalida, ⚙ oynasida, shablonida va faylida u umuman yo‘q.

## 6. Ombor: qoldiqlar, kam qolganlar va partiyalar

![Ombor sahifasi tablari](../rasmlar/focused/inventory_tabs.webp)

1. **Qoldiqlar** — har tovarning hozirgi miqdori va qiymati.
2. **Kamchiliklar** — kam qolgan tovarlar: tovar yoki kategoriyaga qo‘yilgan chegaraga yetganlar, chegarasi yo‘qlaridan esa oxirgi 30 kunda 5 ta va undan ko‘p sotilib, qoldig‘i 5 dan kam qolganlar.
3. **Harakatlar** — kirim, savdo, qaytarish, tuzatish va ko‘chirishlar.
4. **Yaroqlilik muddati** — partiyalar va muddatlar.
5. **Excel** — joriy filtr bo‘yicha faylga olish (20 000 qatorgacha).

![Partiyalar va yaroqlilik](../rasmlar/focused/inventory_batches.webp)

1. Tovar yoki partiyani qidiring.
2. Muddat filtrini tanlang: muddati o‘tgan yoki yaqinlashayotganlar.
3. Yaroqlilik sanasini tekshiring va muddati o‘tgan tovarni hisobdan chiqaring.

## 7. Inventarizatsiya

**Ombor va katalog → Inventarizatsiya → Yangi**. Sanoq barcha tovarlar, bitta kategoriya yoki bitta ta’minotchi bo‘yicha bo‘ladi; bir necha xodim bir vaqtda sanaydi.

![Inventarizatsiya sanog‘i](../rasmlar/focused/stocktake.webp)

1. Tovarni skanerlang yoki nomini yozing.
2. Sanalgan miqdorni kiriting. Farq soni va summasi o‘zi hisoblanadi.
3. **Sanalmaganlar** — hali sanalmagan tovarlar ro‘yxati.
4. **Yakunlash** — faqat farqi bor tovarlar qoldig‘i tuzatiladi; sanoqdan keyingi savdolar yo‘qolmaydi. Dalolatnomani chop etish mumkin.

«Inventarizatsiyada sanash» ruxsati bor xodim tizimdagi qoldiqni ko‘rmay sanaydi (ko‘r sanash).

## 8. Filialga o‘tkazish

**Ombor va katalog → Filialga o‘tkazish** — o‘z do‘konlaringiz o‘rtasida tovar jo‘natish. Bu savdo yoki qarz emas. Boshqa sotuvchiga tovar **B2B** orqali sotiladi.

![Tovar jo‘natish](../rasmlar/focused/transfer_send.webp)

1. Qaysi filialga jo‘natishni tanlang (bitta bo‘lsa, o‘zi tanlanadi).
2. Tovarlarni nomi yoki shtrix-kodi bilan qidirib qo‘shing (faqat omborda bori chiqadi) va miqdorini yozing.
3. Kerak bo‘lsa izoh yozing (masalan, kim olib boradi).
4. **Jo‘natish**ni bosing. Tovar sizning omboringizdan darhol chiqadi va filial qabul qilguncha «Yo‘lda» turadi. Filialga xabar boradi.

![O‘tkazmalar ro‘yxati](../rasmlar/focused/transfer_list.webp)

1. **Qabul qilish kerak** — sizga kelib, yo‘lda turgan o‘tkazmalar sahifaning tepasida.
2. O‘tkazmani ochib nima kelganini ko‘ring. Pastda **Hammasi / Kelganlar / Jo‘natilganlar** tarixi.
3. **Qabul qilish**ni bosing.

![Qabul qilish oynasi](../rasmlar/focused/transfer_receive.webp)

1. Har qatorda kelgan miqdorni tekshiring. Kam kelgan bo‘lsa, sababini yozing.
2. Tovar qayerga tushishini tekshiring: omborda bor tovar qoldig‘iga qo‘shiladi; yangi tovar uchun kategoriya tanlang yoki **+ Yangi kategoriya** yarating.
3. **Qabul qilish**ni bosing. Shundan keyingina tovar sizning omboringizga qo‘shiladi.

«Ortga qaytarish» faqat tovarni qabul qilgan do‘konda chiqadi; qaytgan tovar ham xuddi shunday qabul qilinadi.

## 9. Ombor tahlili

![Ombor tahlili](../rasmlar/focused/analysis.webp)

1. Tahlil turini tanlang: **Buyurtma tavsiyasi**, **Qoldiq va harakat** (istalgan sanadagi qoldiq), **ABC tahlil**, **Tugab qolgan kunlar**, **Muzlagan mablag‘**, **Sotilmayotgan**.
2. **Excel** — har bir tahlilni faylga olish. Buyurtma tavsiyasida har ta’minotchi uchun **Kirim qoralamasi** tugmasi bor: qoralamani tekshirib o‘zingiz yakunlaysiz.
3. **Sozlash** — necha kunlik savdoga qarab hisoblash, yetkazib berish va buyurtma kunlari. Har tovarga minimal qoldiqni ham shu yerda qo‘yish mumkin.

Tavsiya sotuv tarixidan hisoblanadi: yangi do‘konda bir-ikki hafta savdo bo‘lgach aniqlashadi.

## 10. Ta’minotchilar

![Ta’minotchilar](../rasmlar/focused/suppliers.webp)

1. **Qarzimiz, haqqimiz, muddati o‘tgan** — hamma ta’minotchilar bo‘yicha jami. Ustiga bossangiz, ro‘yxatda faqat shular qoladi; yana bossangiz, hammasi qaytadi.
2. **Hisob** — har ta’minotchi bo‘yicha: qizil «qarzimiz» — biz to‘lashimiz kerak, yashil «haqqimiz» — ta’minotchi bizga qarz.
3. **To‘lov** — ta’minotchiga to‘langan pul yoki ta’minotchi qaytargan pul. Kassadan naqd bo‘lsa, ochiq smenaga chiqim yoki kirim bo‘lib yoziladi.
4. **Tarix** — hamma qabul, qaytarish va to‘lovlar (akt-sverka), Excel va A4 chop etish bilan. ILBIdan oldingi hisobni egasi shu yerda **Eski qarz / tuzatish** bilan yozadi.
5. **Yangi ta’minotchi** — nomi va telefoni; ILBIdan oldingi qarzimiz yoki haqqimiz bo‘lsa, shu oynaning o‘zida kiritiladi.

Nasiyaga qabul qarzimizni oshiradi; to‘lov va ta’minotchiga qaytarish kamaytiradi. Puli to‘langan tovar qaytarilsa, uning summasi haqqimizga aylanadi.

## 11. Kassa (POS): sotish va to‘lov

Savdo uchun ikki narsa kerak: do‘konga tasdiqlangan sotuvchi profili biriktirilgan bo‘lishi va ochiq smena. Profil yo‘q yoki muddati tugagan bo‘lsa, kassa tepasida sababi yoziladi. ILBI cheki savdo nusxasi, fiskal chek emas: fiskal chekni sotuvchi o‘z onlayn kassa apparati yoki virtual kassasidan beradi.

![Kassa savati](../rasmlar/focused/pos_cart.webp)

1. Tovarni skaner yoki qidiruv bilan qo‘shing. Tarozi kodi skanerlansa, og‘irlik o‘zi yoziladi.
2. Yoki kategoriyani tanlab, tovar kartasidagi **+** tugmasini bosing.
3. Qatordagi narxni istalgan summaga o‘zgartirish mumkin, buning uchun chegirma ruxsati kerak emas. Do‘kon narxidan past yozilsa, kassa faqat ogohlantiradi. **Chegirma** tugmasi esa foiz yoki summa chegirma beradi: xodim uni do‘kon belgilagan chegaragacha beradi.
4. Aksiya qoidasi bo‘lsa, kassa uni o‘zi qo‘llaydi va qatorda ko‘rsatadi.
5. **Chek chegirmasi** — butun chekka foiz yoki summa.
6. **To‘lovga o‘tish**ni bosing.

![To‘lov oynasi](../rasmlar/focused/pos_payment.webp)

1. To‘lov turini tanlang: naqd, karta yoki nasiya.
2. **Aralash** — bitta chekni naqd, karta va nasiyaga bo‘lish.
3. Mijozni tanlang. Nasiya uchun mijoz shart; uning qarz limiti tekshiriladi. Bonus ball ham mijoz tanlanganda ishlaydi.
4. Mijozdan olingan pulni yozing va qaytimni tekshiring.
5. **Tasdiqlash**ni bosing.

**Mijozni bazaga saqlash.** Mijoz tanlanmagan bo‘lsa, to‘lov oynasi «Mijozni bazaga saqlaysizmi?» deb so‘raydi. **Ha, saqlash**ni bosib, ism, familiya va ikkita telefon raqamni yozing: faqat ism shart, telefonlar ixtiyoriy. Mijoz chek bilan birga saqlanadi va chek uning nomiga yoziladi, naqd va karta savdosida ham. Raqam bazada bor bo‘lsa, kassa o‘sha mijozni ko‘rsatadi. Savolga javob bermasangiz, savdo odatdagidek o‘tadi.

![Mijozni bazaga saqlash](../rasmlar/focused/pos_save_customer.webp)

1. **Ism** — faqat shu maydon shart.
2. **Familiya** — bo‘sh qoldirish mumkin.
3. **Ikkita telefon** — ixtiyoriy.
4. **Saqlamaslik** — fikringizdan qaytsangiz.
5. **Tasdiqlash** — chek va mijoz birga saqlanadi.

![Aralash to‘lov](../rasmlar/focused/pos_mixed.webp)

1. **Aralash** turini tanlang.
2. Naqd qismini yozing.
3. Qolgan summani bir bosishda karta yoki nasiyaga to‘ldiring.
4. Qolgan summa 0 bo‘lgach **Tasdiqlash**ni bosing.

**Dollar savdo.** Mijoz dollarda to‘lasa, kassadagi **USD savdo** tugmasini yoqing: narxlar do‘kon kursida dollarga aylanadi, chek, to‘lov va qarz dollarda yoziladi (faqat shu chek uchun). Dollar kategoriyadagi tovarlar har doim dollarda sotiladi; savatda dollar va so‘mdagi tovar birga bo‘lsa, ikkita chek chiqadi. Kurs **Xizmatlar va sozlamalar → Valyuta va kurs**da.

**Ulgurji 1** tugmasi savatdagi narxlarni Ulgurji 1 narxiga o‘tkazadi. Ruxsati bor xodimda uning yonida **Ulgurji 2** tugmasi chiqadi: eng arzon ulgurji narx (tovarda Ulgurji 2 yozilmagan bo‘lsa, Ulgurji 1 qoladi). Telefonda: **Ombor** sahifasining o‘ng yuqori burchagidagi katakchani bosing — Ulgurji 1; katakchani **bosib turing** — Ulgurji 2, katakcha ichida «2» chiqadi (yana bosib tursangiz, Ulgurji 1 ga qaytadi). Ruxsati yo‘q xodimda bosib turish hech narsa qilmaydi va Ulgurji 2 hech qayerda chiqmaydi. **O‘tkazma narxi** bank o‘tkazmasi narxiga o‘tkazadi; bunday narxi yozilmagan tovar oddiy narxda qoladi.

## 12. Savdolar tarixi va qaytarish

![Savdolar tarixi](../rasmlar/focused/sales_history.webp)

1. Chek raqami, mijoz yoki kassir bo‘yicha qidiring.
2. Davrni tanlang (bugun, kecha, 7 kun, oy yoki istalgan oraliq).
3. **Excel** — tanlangan davrdagi savdolar.
4. Chekni oching: 58/80 mm chek, A4 faktura, **Ulashish** va **PDF** shu yerda.
5. **Qaytarish** — 7 kun ichida, sabab bilan, to‘liq yoki qisman. Pul chegirma va aksiyadan keyingi narxda qaytadi.

## 13. Eski savdolar

**Savdo → Eski savdolar** — oldingi dasturingizdan ko‘chirilgan cheklar (faqat ko‘rish uchun: ombor, kassa, nasiya va hisobotlarga qo‘shilmaydi).

![Eski savdolar](../rasmlar/focused/legacy_sales.webp)

1. Chek raqami, tovar, shtrix-kod, mijoz yoki kassir bo‘yicha qidiring.
2. **Eski dasturdan yuklash** — .json fayl (faqat egasi yoki o‘rinbosar). Bir fayl qayta yuklansa, cheklar takrorlanmaydi.
3. **Excel** — ro‘yxatni faylga olish.

## 14. Mijoz nasiyalari: mijozlar va qarz

![Mijoz nasiyalari](../rasmlar/focused/customers.webp)

1. Filtr — masalan, faqat qarzdorlar yoki arxiv.
2. **Mijoz qo‘shish** — yangi mijoz.
3. **Qarz to‘lovi** — mijozdan pul olish.
4. Qatordagi amallar: tahrirlash, arxivlash, butunlay o‘chirish (o‘chirish faqat egasi yoki o‘rinbosarda).

![Mijoz qo‘shish](../rasmlar/focused/customer_add.webp)

1. Ism yoki firma nomi.
2. Telefon va ikkinchi telefon — ikkalasi ham ixtiyoriy (bir do‘konda bir raqam bitta mijozda bo‘ladi).
3. **Boshlang‘ich qarz** (ixtiyoriy) — eski daftardan qolgan qarz: savdosiz yoziladi, kassaga tushum bo‘lmaydi.
4. **Saqlash**.

![Qarz to‘lovi](../rasmlar/focused/debt_payment.webp)

1. Haqiqiy olingan summani yozing (so‘m yoki dollar qarz uchun alohida).
2. Naqd yoki karta.
3. Pul qaysi do‘konga tushganini tanlang.
4. **Saqlash** va to‘lov tarixini tekshiring. Tuzatish — alohida amal, egaga tegishli.

Qarz yoki ortiqcha to‘lovi bor mijoz arxivlanmaydi va o‘chirilmaydi. Arxivdagi mijoz **Arxiv** filtrida **Qaytarish** bilan qaytariladi.

## 15. Kassa va smena

![Kassa va smena](../rasmlar/focused/shift_page.webp)

1. **Kassaga kirim** — savdodan tashqari qo‘shilgan naqd.
2. **Xarajat / chiqim** — kassadan olingan pul, sababi bilan.
3. **Smenani yopish**.
4. **Z-hisobotlar** — yopilgan smenalar hisobotlari (PDF bilan ulashish mumkin).

![Smenani yopish](../rasmlar/focused/shift_close.webp)

1. Kassadagi naqd pulni sanab yozing. Kutilgan summa bilan farqi darhol ko‘rinadi.
2. Farq bo‘lsa, sababini yozing.
3. **Yopish va Z-chek**ni bosing. Telegramga yuborish sozlamaga bog‘liq.

## 16. Aksiyalar va bonus ballar

![Yangi aksiya](../rasmlar/focused/promotion_new.webp)

1. Aksiya nomi.
2. Turi: tovar sovg‘a qilish («2 + 1 sovg‘a») yoki foiz chegirma.
3. Qaysi tovar yoki kategoriyaga.
4. Muddat, kunlar va minimal savdo summasi.
5. **Saqlash**. Kassa aksiyani o‘zi qo‘llaydi; chekda ishlatilgan aksiya o‘chirilmaydi, to‘xtatiladi.

![Bonus ballar](../rasmlar/focused/bonus.webp)

1. **Bonus qoidalari** — chek summasiga qarab foiz ball (bir necha pog‘ona bo‘ladi) va bitta chekda ball bilan to‘lash mumkin bo‘lgan ulush.
2. Mijozlar tabida kimda qancha ball borligi.
3. **Yangi qoida**.

Ball pul emas: kassa hisobotlarida alohida ustunda turadi. Ball bilan to‘langan qism yangi ball keltirmaydi.

## 17. Hisobotlar

![Hisobotlar](../rasmlar/focused/reports.webp)

1. **Kunma-kun** — har kun uchun savdo, cheklar, qaytarish, naqd, karta, nasiya, chegirma, foyda, xarajat va kirim.
2. **Davr hisoboti** — tanlangan davr bo‘yicha jami.
3. Istalgan oraliqni kalendardan tanlang (bir so‘rovda 366 kungacha). UZS va USD alohida.
4. **Excel** — hisobotni faylga olish.

**Tarix** — barcha amallar bitta lentada; **Audit jurnali** — muhim o‘zgarishlar kim tomonidan qilinganini ko‘rsatadi.

## 18. Xodimlar

![Xodimlar](../rasmlar/focused/employees_actions.webp)

1. **Yangi xodim** — shaxsiy telefon, lavozim shabloni (Kassir, Omborchi, Menejer…) va ruxsatlar.
2. **Taklif yuborish** — emailga xavfsiz taklif havolasi.
3. **Ruxsatlar** — xodim nima qila olishini aniq belgilang.
4. Bloklash, arxivlash, ishdan bo‘shatish — turli amallar; tarix saqlanadi.

Ishonchli xodimni **o‘rinbosar** qilish mumkin (qatordagi «…» → **O‘rinbosar qilish**, o‘z parolingiz bilan): u shu do‘konda siz qila oladigan deyarli hamma ishni qiladi, har bir amali «Sizning ismingiz nomidan …» deb yoziladi.

### Xodimlar oyligi

![Oylik sharti](../rasmlar/focused/payroll_term.webp)

**Xodimlar oyligi → Oylik shartlari** (yoki **Xodimlar** sahifasida xodim qatoridagi hamyon belgisi) → **Shart qo‘yish**:

1. **Qaysi sanadan** — shart shu kundan ishlaydi.
2. **Belgilangan oylik**, **kunbay**, **foiz** — keraklisini to‘ldiring; foiz bo‘lsa, savdodan yoki yalpi foydadan ekanini tanlang.
3. Pastda shart qanday yozilishi ko‘rinadi. **Shartni saqlash**.

![Oylik varaqasi](../rasmlar/focused/payroll_sheet.webp)

1. **Oy** — joriy oy hisob joriy holatda ko‘rinadi; yopilgan oy qulflangan.
2. **Oyni yopish** — oy tugagach bosing: oylik yoziladi, qolgan pul keyingi oyga o‘tadi. Oylar tartib bilan yopiladi.
3. Qatordagi tugmalar, chapdan: **pul berish** (avans yoki oylik, kassadan yoki kartadan), **bonus yoki jarima**, **ishlagan kunlar**, **boshlang‘ich qoldiq yoki tuzatish**, **hisob-kitob tarixi**.

**Yozuvlar jurnali**da barcha avans, oylik, bonus va jarimalar sana, xodim va tur bo‘yicha saralanadi va Excelga yuklanadi. Kassadan berilgan pul smenada va Z-hisobotda «Ish haqi» chiqimi bo‘lib, xodimning ismi bilan ko‘rinadi. Pul berishni boshqa xodimga topshirish uchun unga **Xodimlarga ish haqi berish** ruxsatini bering.

## 19. Sozlamalar: chek va soliqlar

![Chek va soliqlar sozlamasi](../rasmlar/focused/settings_receipt.webp)

1. Sozlama bo‘limlari: **Valyuta va kurs**, **Telegram va bildirishnomalar**, **Chek va soliqlar** (tarozi sozlamasi ham shu yerda), **Avtomatlashtirish va xizmatlar**.
2. Soliq rejimi, QQS maqomi va stavkasi, narxga QQS kiritilganmi; AOS va foyda solig‘i (sotuvchining sozlamasi, xaridor to‘loviga qo‘shilmaydi). Kassadagi chegirma chegarasi ham shu yerda.
3. Jonli namuna — chek qanday chiqishini saqlashdan oldin ko‘ring (manzil, telefon, matnlar, 58/80 mm qog‘oz).

O‘zgarishlar faqat yangi savdolarga qo‘llanadi; eski cheklar o‘zgarmaydi. Bu sozlamalar fiskal provayderga ulanishni almashtirmaydi. Xodimga bu bo‘limni topshirish uchun **Do‘kon sozlamalarini boshqarish** ruxsatini bering.

## 20. Yordam

**Yordam markazi**da o‘zbekcha, ruscha yoki inglizcha yozing va kerak bo‘lsa skrinshot qo‘shing. Operator: **+998 77 021 21 49**, Telegram **@abdulxadiy_0**. Parol va OTP kodini hech kimga yubormang.
