// Where a shop's (branch's) sale and debt messages go. Whether they are sent at all is the shop's
// own switch (notify_on_sale / notify_on_debt), so there is no "off" choice here.
export const MESSAGE_TARGETS = [
  { value: 'both', title: 'Ikkalasiga ham (Tavsiya)', desc: 'Shu do‘kon guruhiga va do‘kon egasining shaxsiy Telegramiga' },
  { value: 'group', title: 'Faqat Guruh / Kanalga', desc: 'Faqat shu do‘konning Telegram guruhi yoki kanaliga' },
  { value: 'personal', title: 'Faqat Shaxsiy Chatga', desc: 'Faqat do‘kon egasining shaxsiy Telegramiga' },
];

const SWITCH_OFF = {
  notify_on_sale: 'Savdo xabarlari hozir o‘chiq: yuqoridagi «Savdolar haqida Telegramda xabardor qilish» belgisini yoqib saqlang.',
  notify_on_debt: 'Nasiya ogohlantirishlari hozir o‘chiq: yuqoridagi «Nasiya ogohlantirishlari» belgisini yoqib saqlang.',
};

/** Why a chosen target would not reach anyone yet; empty when it would. */
export function messageTargetHints(target, settings, switchField) {
  if (switchField && settings?.[switchField] === false) return [SWITCH_OFF[switchField]];
  const hints = [];
  if (['group', 'both'].includes(target) && !settings?.telegram_group_set) {
    hints.push('Bu do‘konga Telegram guruh yoki kanal IDsi saqlanmagan: guruhga xabar bormaydi. Uni yuqoridagi maydonga kiritib saqlang.');
  }
  if (['personal', 'both'].includes(target) && !settings?.owner_telegram_linked) {
    hints.push('Do‘kon egasi @ilbi_bot bilan bog‘lanmagan: shaxsiy chatga xabar bormaydi. Botga kirib telefon raqamingizni yuboring.');
  }
  return hints;
}

/** A warning when the owner's other shops send to this same group; empty when none do. */
export function sharedGroupNote(names) {
  const list = Array.isArray(names) ? names.filter((name) => typeof name === 'string' && name) : [];
  if (!list.length) return '';
  const shops = list.map((name) => `«${name}»`).join(', ');
  return `Bu guruh ${shops} do‘konida ham ulangan: ularning xabarlari ham shu guruhga tushadi. Har bir filial xabarlari alohida bo‘lsin desangiz, o‘sha do‘konga o‘tib unga boshqa guruh IDsini kiriting.`;
}
