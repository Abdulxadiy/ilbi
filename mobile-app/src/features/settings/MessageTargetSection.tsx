import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { request } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { ChoiceField } from '../../components/ui/ChoiceField';
import { Notice } from '../../components/ui/Page';
import { useApiAction } from '../../hooks/useApiAction';
import { useApiResource } from '../../hooks/useApiResource';
import { useTheme } from '../../theme/ThemeContext';

export type MessageTarget = 'both' | 'group' | 'personal';
type TargetField = 'sale_message_target' | 'debt_message_target';
type SwitchField = 'notify_on_sale' | 'notify_on_debt';
export type MessageSettings = {
  sale_message_target: MessageTarget; debt_message_target: MessageTarget; notify_on_sale: boolean; notify_on_debt: boolean;
  telegram_group_shared_with: string[]; can_manage: boolean; owner_telegram_linked: boolean; telegram_group_set: boolean;
};

export const messageTargets: { value: MessageTarget; label: string }[] = [
  { value: 'both', label: 'Guruh va shaxsiy chat' }, { value: 'group', label: 'Faqat guruh yoki kanal' }, { value: 'personal', label: 'Faqat shaxsiy chat' },
];
const kinds: { field: TargetField; switchField: SwitchField; label: string; off: string }[] = [
  { field: 'sale_message_target', switchField: 'notify_on_sale', label: 'Har bir savdo xabari', off: 'Savdo xabarlari hozir o‘chiq: yuqoridagi «Savdodan keyin Telegram xabari»ni yoqib saqlang.' },
  { field: 'debt_message_target', switchField: 'notify_on_debt', label: 'Nasiya ogohlantirishi', off: 'Nasiya ogohlantirishlari hozir o‘chiq: yuqoridagi «Qarz ogohlantirishlari»ni yoqib saqlang.' },
];

const target = (value: unknown) => messageTargets.find(row => row.value === value)?.value;

export function parseMessageSettings(input: unknown): MessageSettings {
  const value = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const sale = target(value.sale_message_target), debt = target(value.debt_message_target);
  if (!sale || !debt || typeof value.can_manage !== 'boolean') throw Error('Server xabar sozlamasini tasdiqlamadi.');
  const shared = Array.isArray(value.telegram_group_shared_with) ? value.telegram_group_shared_with.filter((name): name is string => typeof name === 'string' && name.length > 0) : [];
  return {
    sale_message_target: sale, debt_message_target: debt, notify_on_sale: value.notify_on_sale !== false, notify_on_debt: value.notify_on_debt !== false,
    telegram_group_shared_with: shared, can_manage: value.can_manage, owner_telegram_linked: value.owner_telegram_linked === true, telegram_group_set: value.telegram_group_set === true,
  };
}

/** Why a chosen target would not reach anyone yet; empty when it would. A switched-off message says only that. */
export function messageTargetHints(value: MessageTarget, settings: MessageSettings, kind: (typeof kinds)[number]): string[] {
  if (!settings[kind.switchField]) return [kind.off];
  const hints: string[] = [];
  if ((value === 'group' || value === 'both') && !settings.telegram_group_set) hints.push('Bu do‘konga guruh yoki kanal IDsi saqlanmagan: guruhga xabar bormaydi.');
  if ((value === 'personal' || value === 'both') && !settings.owner_telegram_linked) hints.push('Do‘kon egasi @ilbi_bot bilan bog‘lanmagan: shaxsiy chatga xabar bormaydi.');
  return hints;
}

export function sharedGroupNote(names: string[]): string {
  if (!names.length) return '';
  return `Bu guruh ${names.map(name => `«${name}»`).join(', ')} do‘konida ham ulangan: ularning xabarlari ham shu guruhga tushadi. Alohida bo‘lsin desangiz, o‘sha do‘konga o‘tib boshqa guruh IDsini kiriting.`;
}

// Where this shop's (branch's) sale and debt messages go: its own group, the owner, or both. They
// live with the till settings in the cloud, so this has its own save button. `revision` is the
// shop's saved settings revision: once the group or the switches are saved, it is read again.
export function MessageTargetSection({ revision }: { revision?: string }) {
  const { colors } = useTheme();
  const settings = useApiResource('/sales/pos-settings/', parseMessageSettings);
  const action = useApiAction('tenants.manage_settings');
  const [draft, setDraft] = useState<Partial<Record<TargetField, MessageTarget>>>({});
  const [saved, setSaved] = useState(false);
  const { reload } = settings;
  React.useEffect(() => { if (revision) void reload(); }, [revision, reload]);
  const data = settings.data;
  if (!data) return settings.error ? <Notice error>{settings.error}</Notice> : null;
  const changed = Object.keys(draft).length > 0;
  const shared = sharedGroupNote(data.telegram_group_shared_with);
  const choose = (field: TargetField, value: MessageTarget) => {
    action.clearError(); setSaved(false);
    setDraft(previous => { const next = { ...previous, [field]: value }; if (value === data[field]) delete next[field]; return next; });
  };
  const save = async () => {
    const result = await action.run(() => request('/sales/pos-settings/', { method: 'PATCH', body: draft }));
    if (result) { setDraft({}); setSaved(true); await settings.reload(); }
  };
  return (
    <View testID="message-target-settings" style={{ gap: 8, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 14 }}>
      <Text style={{ color: colors.text, fontWeight: '700' }}>Savdo va nasiya xabarlari qayerga boradi</Text>
      <Notice>Bu do‘konning (filialning) o‘z xabarlari: shu do‘kon guruhiga, do‘kon egasining shaxsiy Telegramiga yoki ikkalasiga boradi. Har bir filial o‘z guruhiga ega bo‘lishi mumkin.</Notice>
      {shared ? <Notice error>{shared}</Notice> : null}
      {kinds.map(kind => {
        const value = draft[kind.field] ?? data[kind.field];
        return <View key={kind.field} style={{ gap: 6 }}>
          <ChoiceField label={kind.label} value={value} options={messageTargets} disabled={!data.can_manage || action.busy}
            error={action.fields[kind.field]} onChange={next => choose(kind.field, next as MessageTarget)} />
          {messageTargetHints(value, data, kind).map(hint => <Notice key={hint} error>{hint}</Notice>)}
        </View>;
      })}
      {action.error ? <Notice error>{action.error}</Notice> : null}
      {saved ? <Notice>Xabarlar manzili saqlandi.</Notice> : null}
      {data.can_manage
        ? <Button title="Xabarlar manzilini saqlash" loading={action.busy} disabled={!changed} onPress={() => { void save(); }} />
        : <Notice>Bu sozlamani faqat do‘kon sozlamalarini boshqaradigan xodim o‘zgartiradi.</Notice>}
    </View>
  );
}
