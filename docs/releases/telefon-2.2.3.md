# ILBI telefon ilovasi 2.2.3

Faqat telefon ilovasi yangilandi. «Filialga o‘tkazish» butunlay qayta qurildi: jo‘natishda faqat tovar va miqdor tanlanadi, kategoriyani esa qabul qiluvchi o‘zi tanlaydi. Platforma v2.1.12 (har o‘tkazma qabul bilan) bilan birga ishlaydi.

## Telefon ilovasi 2.2.3

- **Jo‘natish tez:** filial kartalardan tanlanadi (bitta bo‘lsa o‘zi tanlangan). Tovar shu oynaning o‘zida qidiriladi: bo‘sh qutida ko‘p sotiladiganlar, yozganda faqat omborda bor tovarlar, kamera bilan shtrix-kod yoki Enter bilan aniq kod. Har bosishda 1 tadan qo‘shiladi, qayta bossa yana 1 ta.
- **Miqdor − / + tugmalari bilan**, raqamni yozsa ham bo‘ladi. Har qatorda «Omborda: N dona» ko‘rinadi; ombordagidan ko‘p, donani kasr bilan yoki bir tovarni ikki marta yozsa, ilova serverga yubormasdan aytadi.
- **Kategoriya jo‘natishda so‘ralmaydi.** «Filialdagi kategoriya: avtomatik» tugmasi olib tashlandi. Oyna pastida: «Qaysi kategoriyaga qo‘yishni qabul qiluvchi o‘zi tanlaydi».
- **Har o‘tkazma qabul bilan:** ega o‘z filialiga jo‘natsa ham tovar «Yo‘lda» turadi va filialda «Qabul qilish kerak» ro‘yxatiga tushadi. Ilova endi «darhol o‘tdi» demaydi.
- **Qabul qilish yangi:** har tovarda «Keldi» (− / +); kam kelsa «Kam keldi: sababi» chiqadi. Omborda bor tovar (shtrix-kod yoki nom bo‘yicha) «Omborda bor: … — qoldig‘iga qo‘shiladi» deb ko‘rsatiladi. Yangi tovar uchun «Qaysi kategoriyaga»: ro‘yxatdan (qidiruv bilan, faqat tovar valyutasidagi kategoriyalar) yoki «+ Yangi kategoriya yaratish» va nomini yozish (jo‘natuvchidagi nomi oldindan yozilgan). Bir nechta yangi tovar bo‘lsa, «Hamma yangi tovar bitta kategoriyaga». Pastda: nima qo‘shiladi, nechta yangi karta va yangi kategoriya.
- **Ro‘yxat:** «Hammasi / Kelganlar / Jo‘natilganlar»; har qatorda qayerdan-qayerga, tovarlar, vaqt, jami miqdor va holat. Ochilganda kim jo‘natgan va kim qabul qilgani, har tovar bo‘yicha jo‘natilgan va kelgan miqdor, kam kelish sababi, izoh. Eski «O‘tkazildi» yozuvlari «Qabul qilindi» deb ko‘rinadi.
- **B2B qabul:** boshqa do‘kondan kelgan tovarni qabul qilishda ham «Yoki yangi kategoriya» maydoni bor: nom yozilsa, kategoriya shu yerda yaratiladi.

## Yangilagandan keyin

- Migratsiya yo‘q. Ilova serverning v2.1.12 dagi «qabul rejasi»dan foydalanadi: avval server PR, keyin telefon PR birlashtiriladi.
- Android ilovasi 2.2.3 (versionCode 18), iOS build 14.
