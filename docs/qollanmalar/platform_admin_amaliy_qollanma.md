# Administrator: boshqaruv va operatorning rasmli yo‘riqnomasi

Yangilangan: **2026-10-16**. Rasmlar avvalgi asosiy oqimlardan, faqat sun’iy demo ma’lumotlar bilan olingan. Yangi admin amallari 6–8-bo‘limlarda. Kattalashtirish uchun rasmni bosing.

## 1. Kirish

![Login — identifikator va parol](../rasmlar/focused/login_fields.webp)

1. Shaxsiy username, telefon yoki emailni kiriting.
2. Parol va Telegramdan kelgan OTP’ni kiriting. Admin ham umumiy kirish himoyalariga bo‘ysunadi.

## 2. Do‘kon va sotuvchi

1. **Do‘konlar (Tenants)**dan do‘kon va egani yarating. Emailni tekshiring; taklif havolasi shu manzilga yuboriladi.
2. Mavjud do‘konning egasini almashtirish yoki faolligini o‘zgartirishdan oldin aynan to‘g‘ri do‘konni tanlaganingizni tekshiring.
3. **Sotuvchi Tekshiruvi**dan yuborilgan profillarni ko‘ring. Tasdiqlashda kelajakdagi muddatni, rad etishda aniq sababni kiriting.

Bitta egada bir nechta do‘kon bo‘lishi mumkin. Tasdiqlangan sotuvchi profili shu profil biriktirilgan do‘konlarda kassa savdosini ochadi, lekin fiskal integratsiya o‘rnini bosmaydi: fiskal chekni sotuvchi o‘z onlayn kassa apparati yoki virtual kassasidan beradi, ILBI cheki savdo nusxasi.

## 3. Yordam navbatidan suhbatni olish

**Yordam: Murojaatlar**ni oching. Holat filtri bilan kutilayotgan murojaatlarni tanlang; **Menga biriktirilgan** orqali o‘zingiz olganlarini ko‘ring.

![Operator paneli — suhbatni qabul qilish](../rasmlar/focused/support_operator.webp)

1. Mavzu, til va yozishmalarni o‘qib **Suhbatni qabul qilish**ni bosing. Boshqa operator avvalroq olgan bo‘lsa, tizim buni bildiradi.

![Operator javobi — yuborish va skrinshot biriktirish](../rasmlar/focused/support_reply.webp)

1. Javobni yozib **Yuborish**ni bosing. Suhbat tili foydalanuvchi tanlovida ko‘rsatiladi.
2. Tushuntirish uchun rasm kerak bo‘lsa **Rasm qo‘shish**ni tanlang. PNG/JPEG/WebP, 2 MB gacha.
3. Masala tugagach **Murojaatni yopish**ni bosing. Qayta ochilgan suhbat yana kutilayotgan navbatga tushadi.

Telegramdagi havola faqat panelga olib keladi; javob shu yerda yoziladi. Operatorga keladigan bildirishnomada suhbat matni va rasmlar bo‘lmaydi. Chat foydalanuvchisidan parol yoki OTP so‘ramang.

## 4. Xodimni boshqarish

![Xodimlar paneli — qo‘shish va taklif havolasi](../rasmlar/focused/employees_actions.webp)

1. **Xodim qo‘shish**ni tegishli do‘kon va vakolat doirasida ishlating.
2. Hisob emaili to‘g‘ri bo‘lsa taklif havolasini yuboring. Bloklash, arxivlash, tiklash va bo‘shatish turli amallar; tarixni saqlagan holda keraklisini tanlang.

Bloklangan hisobni ochishdan oldin shaxs va murojaatni tekshiring. Mehmon chatidagi ism tasdiqlangan hisob ma’lumoti emas.

## 5. Qo‘llanmani yangilash

1. **Qo‘llanma va hujjatlar**dan kerakli rol qo‘llanmasini oching.
2. **Qo‘llanmani Tahrirlash**ni bosing; faqat amaldagi jarayonni yozing.
3. Matnni saqlang va oddiy o‘quvchi ko‘rinishida tekshiring. Rasmga bosilganda kattalashtirish ochilishini tekshiring.

Bitta rasm bitta vazifani tushuntirsin. Kichik tugma uchun butun ekran tasvirini ishlatmang. Raqam va strelkalar matndagi qadamga mos bo‘lsin. Rasmga haqiqiy mijoz, telefon, token yoki maxfiy hisobot tushmasin.

## 6. Boshqaruv paneli va barcha hisoblar

**Boshqaruv paneli** platformaning umumiy holatini bitta sahifada ko‘rsatadi:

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

**Hisoblar & Kirish**da ism, username, telefon yoki email orqali qidiring. Rol va faollik filtrini qo‘llang. Hisobning do‘konlari tugmasidan tegishli jamoaga o‘ting. Yangi do‘kon egasi **Do‘konlar**, xodim esa **Xodimlar** orqali yaratiladi; mavjud hisobni takroran yaratish shart emas.

Hisobni bloklash barcha do‘konlardagi kirishga ta’sir qiladi. Sabab va o‘z admin parolingiz talab qilinadi; tarix o‘chmaydi. Administrator hisobini bu oynadan bloklash mumkin emas. Jamoaning a’zoligi, ruxsatlari, arxivlash va ishdan bo‘shatish o‘z amallari bilan boshqariladi.

## 7. Login raqami va Telegramni qo‘lda yangilash

Bu amalni faqat **platforma admini** bajaradi. Xodimni odatdagi tahrirlash oynasidagi **aloqa raqami** login va Telegramni o‘zgartirmaydi.

1. Avval murojaatchining hisob egasi ekanini va yangi raqamga egaligini tekshiring. Mehmonning ism/telefon yozgani buning isboti emas; undan parol yoki OTP so‘ramang.
2. **Hisoblar & Kirish**da to‘g‘ri hisobni topib kalit belgisini bosing. Shu tugma admin uchun xodimlar ro‘yxatida ham bor.
3. Yangi login telefon raqamini va shaxsiy Telegram chat ID sini kiriting. Chat IDni botdagi `/status`dan oling. Guruh ID si login uchun yaramaydi.
4. Telegramni butunlay uzib, keyin botdan qayta ulash kerak bo‘lsa, tegishli katakni belgilang.
5. Sababni yozing, egalik tekshirilganini belgilang va **o‘zingizning administrator parolingizni** kiriting. **Tekshirib yangilash**ni bosing.

Hisob IDsi, do‘konlardagi a’zolik va savdo tarixi qoladi. Eski sessiyalar/parol havolalari bekor bo‘ladi; foydalanuvchi qayta kiradi. Boshqa hisob egallagan telefon yoki Telegram avtomatik tortib olinmaydi. Hisob boshqa oynada yangilangan bo‘lsa, uni qayta ochib tekshiring. O‘z admin hisobingizni o‘zgartirsangiz, siz ham tizimdan chiqasiz; yangi ma’lumot bilan qayta kiring.

Tiklash amali sabab va admin bilan platforma auditida qayd etiladi. O‘zgartirish tugmasini bosishdan oldin hisobni ikki marta tekshiring.

## 8. Yordam xabarlarini Telegramda olish

1. **Xizmatlar va sozlamalar → Platforma bildirishnomalari**ni oching. Do‘kon tanlash talab qilinmaydi.
2. **Telegram orqali xabardor qilish**ni yoqing.
3. Shaxsiy chat, guruh yoki ikkalasini tanlang. Shaxsiy chat uchun adminning login raqami botga ulangan bo‘lishi kerak. Guruh uchun botni qo‘shib, yozish ruxsatini bering va manfiy raqamli guruh chat ID sini kiriting.
4. Sozlamalarni saqlang. **Sinov xabari**ni bosib, Telegramdan kelganini tekshiring. “Navbatga qo‘yildi” tasdiq xabarni yetkazib bo‘ldi degani emas.

Yangi yordam murojaati yoki mijozning keyingi xabari uchun xabarnoma va murojaat havolasi keladi. Suhbat matni, rasm va maxfiy ma’lumotlar Telegramga ko‘chirilmaydi; javobni yordam markazida yozing. Admin qo‘ng‘iroqchasi o‘qilmagan yordam xabarlarini ko‘rsatadi va murojaatlar oynasini ochadi.

Bildirishnomani o‘chirib saqlasangiz, ushbu tanlov qo‘llanadi. Interfeysda Telegram sozlamasi saqlangach serverdagi eski qabul qiluvchilar ro‘yxati zaxira manzil sifatida ishlatilmaydi. Telegram kelmasa bot ulanishi, guruh huquqi va serverdagi fon vazifalari ishlayotganini tekshiring.

## 9. Platforma ichidan qidirish

Yon menyudagi qidiruv oynasi (yoki **Ctrl + K**) faqat bo‘lim nomini emas, bo‘limlar ichidagi kartalar, sozlamalar va amallarni ham topadi. Masalan, **zaxira** deb yozsangiz **Zaxira nusxa holati** (Xizmatlar va sozlamalar → Platforma bildirishnomalari) va boshqaruv panelidagi **Zaxira nusxa** kartasi chiqadi. Natijani bosganda sahifa ochiladi, kerakli tab tanlanadi va karta bir lahza yoritiladi. **Enter** birinchi natijani ochadi.

Kirill yozuvi, o‘/o, x/h va q/k farqi qidiruvga xalaqit bermaydi: «захира», «zahira» va «zaxira» bir xil topiladi. Ro‘yxatda faqat administrator ocha oladigan joylar chiqadi; do‘kon xodimlarining tovar, mijoz va cheklari administrator qidiruvida ko‘rinmaydi.
