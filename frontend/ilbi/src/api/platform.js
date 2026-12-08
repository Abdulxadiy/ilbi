import { request } from './client';
const call = (path, options = {}) => request(path, { ...options, skipTenant: true });
export const platformApi = {
  overview: () => call('/platform/overview/'),
  centre: () => call('/platform/centre/'),
  supportUnread: signal => call('/platform/support-unread/', { signal }),
  accounts: (params = {}) => call('/platform/accounts/?' + new URLSearchParams(params)),
  identity: id => call(`/platform/accounts/${id}/identity/`),
  recoverIdentity: (id, data) => call(`/platform/accounts/${id}/identity/`, { method: 'POST', body: data }),
  setAccountStatus: (id, data) => call(`/platform/accounts/${id}/status/`, { method: 'POST', body: data }),
  accountSessions: id => call(`/platform/accounts/${id}/sessions/`),
  endAccountSessions: (id, data) => call(`/platform/accounts/${id}/sessions/end/`, { method: 'POST', body: data }),
  changeUsername: (id, data) => call(`/platform/accounts/${id}/username/`, { method: 'POST', body: data }),
  accountDeletePreview: id => call(`/platform/accounts/${id}/delete/`),
  deleteAccount: (id, data) => call(`/platform/accounts/${id}/delete/`, { method: 'POST', body: data }),
  deletedAccounts: () => call('/platform/accounts/deleted/'),
  supportSettings: () => call('/support/settings/telegram/'),
  saveSupportSettings: data => call('/support/settings/telegram/', { method: 'PUT', body: data }),
  testSupportTelegram: () => call('/support/settings/telegram/test/', { method: 'POST' }),
  alertSettings: () => call('/platform/alerts/settings/'),
  saveAlertSettings: data => call('/platform/alerts/settings/', { method: 'PUT', body: data }),
  testAlerts: () => call('/platform/alerts/test/', { method: 'POST' }),
};
