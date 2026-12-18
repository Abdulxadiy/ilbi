# Administrator: boshqaruv va operatorning rasmli yo‘riqnomasi

Yangilangan: **2026-12-18** (ILBI v2.1.14). Rasmlar hozirgi interfeysdan, faqat sun’iy demo ma’lumotlar bilan olingan. Rasmdagi raqam shu rasm ostidagi qadamga mos keladi; kattalashtirish uchun rasmni bosing.

## 1. Kirish

![Login — identifikator va parol](../rasmlar/focused/login_fields.webp)

1. Shaxsiy username, telefon yoki emailni kiriting.
2. Parolni kiriting.
3. **Meni eslab qol**ni faqat shaxsiy qurilmada belgilang.
4. Parol esdan chiqsa, tiklash havolasidan foydalaning.
5. **Davom etish**ni bosing va Telegramdan kelgan kodni kiriting. Admin ham umumiy kirish himoyalariga bo‘ysunadi.
6. **Kirmasdan yordam** — mehmonlar operatorga shu yerdan yozadi.

## 2. Do‘kon va sotuvchi

![Do‘konlar sahifasi](../rasmlar/focused/admin_tenants.webp)

1. **Yangi do‘kon va ega** — do‘kon va uning egasini yarating. Emailni tekshiring; taklif havolasi shu manzilga yuboriladi.
2. Do‘konni nomi yoki egasi bo‘yicha qidiring.
3. **Havolani yuborish** — egaga taklif havolasini qayta yuborish.
4. **Muzlatish** — do‘konni vaqtincha to‘xtatish. Egani almashtirish yoki to‘xtatishdan oldin aynan to‘g‘ri do‘konni tanlaganingizni tekshiring.

**Sotuvchi tekshiruvi**dan yuborilgan profillarni ko‘ring. Tasdiqlashda kelajakdagi muddatni, rad etishda aniq sababni kiriting.

Bitta egada bir nechta do‘kon bo‘lishi mumkin. Tasdiqlangan sotuvchi profili shu profil biriktirilgan do‘konlarda kassa savdosini ochadi, lekin fiskal integratsiya o‘rnini bosmaydi: fiskal chekni sotuvchi o‘z onlayn kassa apparati yoki virtual kassasidan beradi, ILBI cheki savdo nusxasi.

## 3. Yordam navbatidan suhbatni olish

**Yordam: murojaatlar**ni oching.

![Operator paneli — murojaatlar navbati](../rasmlar/focused/support_operator.webp)

1. Holat filtri bilan kutilayotgan murojaatlarni tanlang.
2. **Menga biriktirilgan** — o‘zingiz olgan suhbatlar.
3. Mavzu, til va yozishmalarni o‘qib **Suhbatni qabul qilish**ni bosing. Boshqa operator avvalroq olgan bo‘lsa, tizim buni bildiradi.

![Operator javobi — yuborish va skrinshot biriktirish](../rasmlar/focused/support_reply.webp)

1. Javobni yozing. Suhbat tili foydalanuvchi tanlovida ko‘rsatiladi.
2. Tushuntirish uchun rasm kerak bo‘lsa **Rasm qo‘shish**ni tanlang. PNG/JPEG/WebP, 2 MB gacha.
3. **Yuborish**ni bosing.
4. **Mijoz profili** — kim yozgani: mehmon, do‘kon egasi yoki xodim va qaysi do‘kondan. Mehmon yozgan ism tasdiqlangan ma’lumot emas.
5. Masala tugagach **Murojaatni yopish**ni bosing. Qayta ochilgan suhbat yana kutilayotgan navbatga tushadi.

Telegramdagi havola faqat panelga olib keladi; javob shu yerda yoziladi. Operatorga keladigan bildirishnomada suhbat matni va rasmlar bo‘lmaydi. Chat foydalanuvchisidan parol yoki OTP so‘ramang.

## 4. Xodimni boshqarish

![Xodimlar paneli — qo‘shish va taklif havolasi](../rasmlar/focused/employees_actions.webp)

1. **Yangi xodim**ni tegishli do‘kon va vakolat doirasida ishlating.
2. Hisob emaili to‘g‘ri bo‘lsa **taklif** havolasini yuboring.
3. **Ruxsatlar** — xodim nima qila olishi.
4. Bloklash, arxivlash, tiklash va bo‘shatish turli amallar; tarixni saqlagan holda keraklisini tanlang.

Bloklangan hisobni ochishdan oldin shaxs va murojaatni tekshiring. Mehmon chatidagi ism tasdiqlangan hisob ma’lumoti emas.

## 5. Qo‘llanmani yangilash

1. **Qo‘llanma va hujjatlar**dan kerakli rol qo‘llanmasini oching.
2. **Qo‘llanmani Tahrirlash**ni bosing; faqat amaldagi jarayonni yozing.
3. Matnni saqlang va oddiy o‘quvchi ko‘rinishida tekshiring. Rasmga bosilganda kattalashtirish ochilishini tekshiring.

Bitta rasm bitta vazifani tushuntirsin. Kichik tugma uchun butun ekran tasvirini ishlatmang. Raqam va strelkalar matndagi qadamga mos bo‘lsin. Rasmga haqiqiy mijoz, telefon, token yoki maxfiy hisobot tushmasin.

## 6. Boshqaruv paneli va barcha hisoblar

**Boshqaruv paneli** platformaning umumiy holatini bitta sahifada ko‘rsatadi.

![Boshqaruv paneli](../rasmlar/focused/admin_dashboard.webp)

1. **E’tibor talab qiladi** — avval shu ro‘yxatni ko‘ring.
2. Kartani bosib tegishli bo‘limga o‘ting.
3. **Server holati**.
4. **Zaxira nusxa**.
5. **Kirishlar va xavfsizlik**.

Batafsil:

- **E’tibor talab qiladi**: o‘tmagan server tekshiruvi, olinmagan zaxira, so‘nggi 24 soatdagi xatolar, javob kutayotgan murojaatlar va tekshiruvdagi sotuvchi profillari. Hech narsa bo‘lmasa “Hammasi joyida” yoziladi.
- **Kartalar**: do‘konlar, hisoblar, 24 soatdagi cheklar soni, kutayotgan murojaatlar, sotuvchi tekshiruvi. Kartaga bosib tegishli bo‘limga o‘ting.
- **Server holati**: baza, Redis, fon vazifalari navbati, sayt, SSL, disk va zaxira tekshiruvlari (har 5 daqiqada yangilanadi).
- **Zaxira nusxa**: oxirgi zaxira, serverdan tashqari nusxa va tiklash sinovi.
- **Kirishlar va xavfsizlik**: hozir ochiq kirishlar (brauzer, mobil ilova, kompyuter ilovasi), 24 soatda harakatsizlik sababli yoki administrator tomonidan yopilganlari.
- **Boshqaruv bo‘limlari**: administrator boshqaradigan barcha joylar ro‘yxati.

Sahifada do‘konlarning puli, tovari yoki mijozlari ko‘rsatilmaydi: faqat sonlar va holatlar. So‘nggi ma’muriy amallar auditdan olinadi.

Administrator sahifasida do‘kon bo‘limlari (kassa, katalog, ombor, hisobotlar) yo‘q; ularning manzili yozilsa, boshqaruv paneli ochiladi. Administrator yordam xizmatiga o‘zi murojaat yubormaydi: “Yordam: murojaatlar” faqat kelgan murojaatlar navbati.

### Kirishlarni ko‘rish va yopish

Brauzerdagi kirish harakatsiz qolsa o‘zi yopiladi: foydalanuvchida 120 daqiqa, administratorda 30 daqiqadan keyin (bir daqiqa oldin ogohlantiradi). Har kim o‘z kirishlarini **Mening profilim → Faol kirishlar**da ko‘radi va boshqa qurilmalarni chiqara oladi. Administrator istalgan hisobni hamma qurilmadan chiqarishi mumkin: **Hisoblar va kirish → Kirishlar** tugmasi, sabab va o‘z parolingiz bilan. Amal audit jurnaliga yoziladi.

![Hisoblar va kirish](../rasmlar/focused/admin_accounts.webp)

1. Hisobni ism, username, telefon yoki email orqali toping.
2. Kalit belgisi — login raqami va Telegramni qo‘lda yangilash (7-bo‘lim).
3. **Kirishlar** — hisobni hamma qurilmadan chiqarish.
4. **Bloklash** — sabab va o‘z parolingiz bilan.

**Hisoblar va kirish**da qidirib bo‘lgach rol va faollik filtrini qo‘llang. Hisobning do‘konlari tugmasidan tegishli jamoaga o‘ting. Yangi do‘kon egasi **Do‘konlar**, xodim esa **Xodimlar** orqali yaratiladi; mavjud hisobni takroran yaratish shart emas.

Hisobni bloklash barcha do‘konlardagi kirishga ta’sir qiladi. Sabab va o‘z admin parolingiz talab qilinadi; tarix o‘chmaydi. Administrator hisobini bu oynadan bloklash mumkin emas. Jamoaning a’zoligi, ruxsatlari, arxivlash va ishdan bo‘shatish o‘z amallari bilan boshqariladi.

## 7. Login raqami va Telegramni qo‘lda yangilash

Bu amalni faqat **platforma admini** bajaradi. Xodimni odatdagi tahrirlash oynasidagi **aloqa raqami** login va Telegramni o‘zgartirmaydi.

1. Avval murojaatchining hisob egasi ekanini va yangi raqamga egaligini tekshiring. Mehmonning ism/telefon yozgani buning isboti emas; undan parol yoki OTP so‘ramang.
2. **Hisoblar va kirish**da to‘g‘ri hisobni topib kalit belgisini bosing. Shu tugma admin uchun xodimlar ro‘yxatida ham bor.
3. Yangi login telefon raqamini va shaxsiy Telegram chat ID sini kiriting. Chat IDni botdagi `/status`dan oling. Guruh ID si login uchun yaramaydi.
4. Telegramni butunlay uzib, keyin botdan qayta ulash kerak bo‘lsa, tegishli katakni belgilang.
5. Sababni yozing, egalik tekshirilganini belgilang va **o‘zingizning administrator parolingizni** kiriting. **Tekshirib yangilash**ni bosing.

Hisob IDsi, do‘konlardagi a’zolik va savdo tarixi qoladi. Eski sessiyalar/parol havolalari bekor bo‘ladi; foydalanuvchi qayta kiradi. Boshqa hisob egallagan telefon yoki Telegram avtomatik tortib olinmaydi. Hisob boshqa oynada yangilangan bo‘lsa, uni qayta ochib tekshiring. O‘z admin hisobingizni o‘zgartirsangiz, siz ham tizimdan chiqasiz; yangi ma’lumot bilan qayta kiring.

Tiklash amali sabab va admin bilan platforma auditida qayd etiladi. O‘zgartirish tugmasini bosishdan oldin hisobni ikki marta tekshiring.

## 8. Yordam xabarlarini Telegramda olish

**Xizmatlar va sozlamalar → Platforma bildirishnomalari**ni oching. Do‘kon tanlash talab qilinmaydi.

![Platforma bildirishnomalari](../rasmlar/focused/platform_notifications.webp)

1. **Telegram orqali xabardor qilish**ni yoqing.
2. Shaxsiy chat, guruh yoki ikkalasini tanlang. Shaxsiy chat uchun adminning login raqami botga ulangan bo‘lishi kerak. Guruh uchun botni qo‘shib, yozish ruxsatini bering va manfiy raqamli guruh chat ID sini kiriting.
3. **Sinov xabari**ni bosib, Telegramdan kelganini tekshiring. “Navbatga qo‘yildi” tasdiq xabarni yetkazib bo‘ldi degani emas.
4. Sozlamalarni **saqlang**.
5. **Platforma xabarlari** — faqat administratorga boradigan ogohlantirishlar: platforma holati, xatoliklar va admin ishlari. Ular alohida manzilga yuborilishi mumkin.

Yangi yordam murojaati yoki mijozning keyingi xabari uchun xabarnoma va murojaat havolasi keladi. Suhbat matni, rasm va maxfiy ma’lumotlar Telegramga ko‘chirilmaydi; javobni yordam markazida yozing. Admin qo‘ng‘iroqchasi o‘qilmagan yordam xabarlarini ko‘rsatadi va murojaatlar oynasini ochadi.

Bildirishnomani o‘chirib saqlasangiz, ushbu tanlov qo‘llanadi. Interfeysda Telegram sozlamasi saqlangach serverdagi eski qabul qiluvchilar ro‘yxati zaxira manzil sifatida ishlatilmaydi. Telegram kelmasa bot ulanishi, guruh huquqi va serverdagi fon vazifalari ishlayotganini tekshiring.

## 9. Platforma ichidan qidirish

Yon menyudagi qidiruv oynasi (yoki **Ctrl + K**) faqat bo‘lim nomini emas, bo‘limlar ichidagi kartalar, sozlamalar va amallarni ham topadi. Masalan, **zaxira** deb yozsangiz **Zaxira nusxa holati** (Xizmatlar va sozlamalar → Platforma bildirishnomalari) va boshqaruv panelidagi **Zaxira nusxa** kartasi chiqadi. Natijani bosganda sahifa ochiladi, kerakli tab tanlanadi va karta bir lahza yoritiladi. **Enter** birinchi natijani ochadi.

Kirill yozuvi, o‘/o, x/h va q/k farqi qidiruvga xalaqit bermaydi: «захира», «zahira» va «zaxira» bir xil topiladi. Ro‘yxatda faqat administrator ocha oladigan joylar chiqadi; do‘kon xodimlarining tovar, mijoz va cheklari administrator qidiruvida ko‘rinmaydi.
