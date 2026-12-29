import type { InvestmentAccount } from '../components/Dialogs';
import {LOCAL_DASHBOARD_PREVIEW, localPreviewResponse} from './local-dashboard-preview';
// Customer accounts always use server authentication. Legacy local mode is not routable.
export const SERVER_ACCOUNTS = true;
export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
 if (LOCAL_DASHBOARD_PREVIEW) return localPreviewResponse<T>(path, method);
 const response = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: data === undefined ? {} : { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
 const result = await response.json().catch(() => ({ error: 'Account service unavailable. Check the server configuration.' }));
 if (!response.ok || result.error) throw new Error(result.error || 'Request failed. Try again.');
 return result as T;
}
export const accountAction = (action: string, data: Record<string, unknown> = {}) => api<{account?: InvestmentAccount; mfaRequired?: boolean; emailOtpRequired?: boolean; requiresVerification?: boolean; id?: string; emailStatus?: string}>('account', 'POST', { ...data, action });
export function downloadJson(filename: string, value: unknown) {
 const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
 const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
}
