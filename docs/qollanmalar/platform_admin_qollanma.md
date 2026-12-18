# Platforma administratori: boshqaruv va yordam xizmati

Yangilangan: **2026-12-18**. Amaliy ekranlar **Platform Admin: Amaliy Vizual Qo‘llanma**da.

## 1. Rol chegarasi

`platform_admin` do‘konlar, hisoblar, sotuvchi profillari, hujjatlar, audit va yordam murojaatlarini boshqaradi. Bu rol do‘kon kassiri o‘rnida savdo qilish huquqini anglatmaydi: tenantga tegishli operatsion API’larda alohida cheklovlar mavjud.

Administrator oddiy do‘kon xodimi sifatida ishga olinmaydi. Yangi administrator hisobi loyiha xizmat ko‘rsatish tartibi orqali yaratiladi; foydalanuvchini o‘zboshimchalik bilan admin roliga aylantirmang.

## 2. Do‘kon va sotuvchi profili

**Do‘konlar**da do‘kon yaratish, egasini almashtirish, faolligini boshqarish mumkin. Egasi uchun email taklif/parol havolasi ishlatiladi. Bitta egada bir nechta do‘kon bo‘lishi mumkin; ularni eski “filial” modeliga tenglashtirmang.

**Sotuvchi tekshiruvi**da yuborilgan profilni tekshiring. Tasdiqlashda kelajakdagi amal qilish muddati, rad etishda sabab talab qilinadi. Tasdiqlash shu profil biriktirilgan do‘konlarda kassa savdosini ochadi, muddat tugaganda savdo yana yopiladi. Profil tasdig‘i fiskal provayder tasdig‘i o‘rnini bosmaydi: fiskal chekni sotuvchi o‘z onlayn kassa apparati yoki virtual kassasidan beradi, ILBI cheki savdo nusxasi.

Faollikni o‘zgartirish do‘konga kirish va amallarga ta’sir qiladi. Saqlanib qolgan tarixni o‘chirishga teng emas. Egasini almashtirishdan oldin hisob va yangi egani tekshiring.

**Do‘konni butunlay o‘chirish.** Avval do‘konni **Muzlatish** kerak: faol do‘konni o‘chirib bo‘lmaydi. So‘ng qatordagi **O‘chirish** tugmasi oynani ochadi: unda nimalar o‘chishi sanab ko‘rsatiladi (sotuvlar, tovarlar, mijozlar, xodimlar, ombor, smenalar). Do‘kon nomini aynan yozing, sababni yozing va administrator parolingizni kiriting. Boshqa do‘konlarning yozuvlari (masalan, B2B o‘tkazmalar) shu do‘konga bog‘langan bo‘lsa, o‘chirish to‘xtatiladi va qaysi yozuvlar ekani ko‘rsatiladi.

O‘chirishdan oldin barcha yozuvlarning arxiv nusxasi serverda 30 kun saqlanadi (tashqariga ochilmaydi). Amal audit jurnaliga «Do‘kon butunlay o‘chirildi» deb yoziladi va admin Telegram guruhiga xabar boradi. Do‘kon xodimlari tizimdan chiqariladi; boshqa do‘konda ishlamaydigan hisoblar paroli bekor qilinadi. Hisoblarning o‘zi (login, Telegram) saqlanadi. **O‘chirilgan do‘konlar** ro‘yxati shu sahifaning pastida: kim, qachon, nima sababdan o‘chirgani va arxiv qachongacha saqlanishi.

## 3. Hisob xavfsizligi

Login, Telegram ulanishi va bir martalik kod talablariga administrator ham bo‘ysunadi. Kirishdagi xato urinishlar bosqichma-bosqich cheklanadi: 5 xatodan so‘ng 60 soniya; keyingi bosqichda 3 xatodan so‘ng 1 soat; keyin 1 xatodan so‘ng 1 kun. Uchta kunlik blok sikli muvaffaqiyatli kirishsiz takrorlansa hisob bloklanadi. Muvaffaqiyatli kirish hisoblagichlarni tozalaydi.

**Hisoblar va kirish** sahifasida har bir hisob qatorida:

- **Foydalanuvchi nomini o‘zgartirish** («@» tugmasi): yangi nom (lotin harflari, raqamlar, nuqta, chiziqcha, pastki chiziq; kamida bitta harf), sabab va administrator parolingiz. Nom boshqa hisobda bo‘lmasligi kerak, katta-kichik harf farq qilmaydi. O‘zgargach, hisob barcha qurilmalarda tizimdan chiqadi va yangi nom bilan qayta kiradi. Eski va yangi nom audit jurnalida saqlanadi. Boshqa platforma administratorining nomini bu yerdan o‘zgartirib bo‘lmaydi.
- **Hisobni butunlay o‘chirish** (savat tugmasi): avval oyna nima bo‘lishini ko‘rsatadi. Do‘kon egasining hisobini o‘chirib bo‘lmaydi: avval do‘konni boshqa egaga o‘tkazing yoki do‘konni butunlay o‘chiring. Hech bir do‘kon yozuvida qatnashmagan hisob to‘liq o‘chiriladi. Savdo qilgan, ombor sanagan yoki pul yozgan xodimning hisobidan esa faqat ismi bilan bo‘sh, qulflangan yozuv qoladi: cheklar va hisobotlar buzilmasin. Login, telefon, email, Telegram, rasm, parol, kirishlar va a’zoliklar ikkala holatda ham o‘chadi; shu telefon raqami bilan yangi hisob ochish mumkin. Tasdiqlash uchun login raqamini aynan yozasiz, sabab va parolingizni kiritasiz. Hisob ma’lumotlarining arxiv nusxasi serverda 30 kun saqlanadi, amal audit jurnaliga yoziladi va admin Telegram guruhiga xabar boradi. **O‘chirilgan hisoblar** ro‘yxati sahifaning pastida.

**Xodimlar**da ruxsat etilgan tahrir, blokdan chiqarish, bloklash, taklifni qayta yuborish va arxiv amallari hisob holatiga qarab beriladi. Egasi, a’zolik va hisob blokini alohida tekshiring. Keraksiz to‘liq bazaga kirish o‘rniga mavjud boshqaruv amallaridan foydalaning.

## 4. Operator sifatida ishlash

1. **Yordam: murojaatlar** yoki `/support`ni oching.
2. **Operator kutilmoqda** holatidagi suhbatni tanlang. Til, mavzu va avvalgi xabarlarni o‘qing.
3. **Suhbatni qabul qilish**ni bosing. Bir suhbatni bir vaqtda bitta operator oladi.
4. Shu oynada javob yozing. Zarur bo‘lsa PNG/JPEG/WebP rasm qo‘shing; kiruvchi fayl 2 MB gacha.
5. Savol hal bo‘lgach murojaatni yoping. Foydalanuvchi uni qayta ochsa, u yana navbatga tushadi.

**Menga biriktirilgan** filtri o‘zingiz olgan suhbatlarni ajratadi. Boshqa operator olgan suhbat ko‘rinadi, ammo uning nomidan javob yozib yoki uni yopib bo‘lmaydi.

Mehmon chatlari ro‘yxatdan o‘tmagan tashrif buyuruvchilarga ham ochiq. Mehmon ismi hisob egasining tasdiqlangan shaxsi hisoblanmaydi; chat so‘rovining o‘zi parol yoki egani almashtirish uchun asos bo‘lmaydi. Foydalanuvchidan parol va OTP so‘ramang.

Telegram bildirishnomasi faqat yangi yordam xabari va admin panelidagi havolani yuboradi. Unda suhbat matni, rasm yoki mehmon kaliti bo‘lmaydi. Havolani ochish uchun admin hisobi bilan kirish zarur. Telegramdan javob berish bu versiyada yo‘q.

## 5. Hujjatlar, audit va xizmatlar

**Qo‘llanma va hujjatlar**da matnni tahrirlash admin vakolati. Fayllar serverdagi Markdown hujjatlariga yoziladi. Matnni o‘zgartirishdan oldin amaldagi interfeysni tekshiring; hali yo‘q funksiyani mavjud deb yozmang.

Rasmli qo‘llanmalar uchun faqat demo ma’lumotli, kerakli qismga yaqinlashtirilgan tasvirlardan foydalaning. Strelka va raqamlar matndagi qadamga mos kelsin. To‘liq sahifa skrinshotini bitta kichik tugmani tushuntirish uchun qo‘ymang.

**Audit** muhim amallar tarixini beradi. Yordam chatining qabul qilish/yopish/qayta ochish voqealari suhbatning o‘zida saqlanadi.

Telegram xabari uchun backend, Celery worker, Redis va bot ulanishini tekshiring. Telegram xatosi chat xabarini yo‘qotmaydi. Kunlik hisobot va filialga o‘tkazma muddatlari uchun Celery Beat ham kerak. O‘rnatish bo‘yicha loyiha README’sidan foydalaning.

## 6. Kontaktlar

Ommaviy telefon: **+998 77 021 21 49**. Telegram operator: **@abdulxadiy_0**. Login boti **@ilbi_bot** — operator akkauntidan alohida.

Ish vaqti va kafolatlangan javob muddati hozircha belgilanmagan. AI hali ulanmagan; chatdagi inson javoblarini AI javobi sifatida ko‘rsatmang.
