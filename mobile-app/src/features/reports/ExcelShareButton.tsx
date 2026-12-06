import React, { useState } from 'react';
import { View } from 'react-native';
import { FileSpreadsheet } from 'lucide-react-native';
import { useAuth } from '../auth/AuthContext';
import { useTheme } from '../../theme/ThemeContext';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Page';
import { failureDetails } from '../../api/errors';
import { shareServerExcel } from './excelShare';
import type { ExcelFile } from './excelFile';

/** Shares the server's Excel file made from the screen's filters; its message belongs to that file. */
export function ExcelShareButton({ title, file, disabled = false, testID }: { title: string; file: ExcelFile; disabled?: boolean; testID?: string }) {
  const { user, activeTenant } = useAuth(), { colors } = useTheme();
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  // A different file (other days or filters) starts without the last file's message.
  const [shownFor, setShownFor] = useState(file.path);
  if (shownFor !== file.path) { setShownFor(file.path); setMessage(''); setError(''); }
  const share = async () => {
    if (!user || !activeTenant || busy) return;
    setBusy(true); setMessage(''); setError('');
    try { setMessage(await shareServerExcel(user.id, activeTenant.id, file)); }
    catch (failure) { setError(failureDetails(failure).message || 'Excel faylini ulashib bo‘lmadi.'); }
    finally { setBusy(false); }
  };
  return <View style={{ gap: 8 }} testID={testID}>
    {error ? <Notice error>{error}</Notice> : null}
    {message ? <Notice>{message}</Notice> : null}
    <Button title={title} variant="secondary" loading={busy} disabled={disabled} onPress={share} icon={<FileSpreadsheet size={18} color={disabled ? colors.textMuted : colors.text} />} />
  </View>;
}
