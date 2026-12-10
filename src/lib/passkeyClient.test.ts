import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, isPasskeyCancel, REAUTH_REQUIRED, reauthErrorMessage } from './passkeyClient';

afterEach(() => vi.unstubAllGlobals());

describe('api', () => {
	it('成功なら JSON を返し、失敗ならサーバーのメッセージとステータスで ApiError を投げる', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 })));
		expect(await api('/x')).toEqual({ ok: true });

		vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('{"message":"本人確認が必要です。"}', { status: 428 })));
		const err = await api('/x').catch((e: unknown) => e);
		expect(err).toBeInstanceOf(ApiError);
		expect(err).toMatchObject({ message: '本人確認が必要です。', status: REAUTH_REQUIRED });
	});
});

describe('reauthErrorMessage', () => {
	const named = (name: string, message = 'x') => Object.assign(new Error(message), { name });
	it('NotAllowedError は黙らずブラウザの説明を添え、AbortError だけ黙る', () => {
		expect(reauthErrorMessage(named('NotAllowedError', 'The operation either timed out or was not allowed.'))).toContain('timed out');
		expect(reauthErrorMessage(named('AbortError'))).toBeNull();
		expect(reauthErrorMessage(new ApiError('本人確認できませんでした。', 400))).toBe('本人確認できませんでした。');
		expect(reauthErrorMessage('x')).toBe('本人確認できませんでした。');
	});
});

describe('isPasskeyCancel', () => {
	it('ユーザーの取り消し(NotAllowedError / AbortError)だけ true', () => {
		const named = (name: string) => Object.assign(new Error('x'), { name });
		expect(isPasskeyCancel(named('NotAllowedError'))).toBe(true);
		expect(isPasskeyCancel(named('AbortError'))).toBe(true);
		expect(isPasskeyCancel(new ApiError('x', 400))).toBe(false);
	});
});
