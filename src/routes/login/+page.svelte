<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Card, CardContent, CardHeader } from '#lib/components/ui/card/index.js';
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { browserSupportsWebAuthnAutofill } from '@simplewebauthn/browser';
	import { loginWithPasskey, isPasskeyCancel } from '#lib/passkeyClient.js';
	let { form, data } = $props();

	let passkeyError = $state('');
	let busy = $state(false);

	async function passkeyLogin(useBrowserAutofill: boolean) {
		try {
			await loginWithPasskey(useBrowserAutofill);
			if (data.next === '/') await goto(resolve('/'), { refreshAll: true });
			else location.assign(data.next);
		} catch (err) {
			if (isPasskeyCancel(err)) return;
			passkeyError = err instanceof Error ? err.message : 'パスキーでログインできませんでした。';
		}
	}

	async function onPasskeyButton() {
		passkeyError = '';
		busy = true;
		await passkeyLogin(false);
		busy = false;
	}

	// ユーザー名欄のオートフィルにパスキーを出す(対応ブラウザのみ)。
	onMount(async () => {
		if (await browserSupportsWebAuthnAutofill()) passkeyLogin(true);
	});
</script>

<Card class="mx-auto mt-8 max-w-sm">
	<CardHeader>
		<h1 class="text-xl font-semibold">ログイン</h1>
	</CardHeader>
	<CardContent class="flex flex-col gap-3">
		{#if data.deleted}<p class="text-sm text-green-600">アカウントを削除しました。</p>{/if}

		<Button type="button" onclick={onPasskeyButton} disabled={busy}>{busy ? '確認中…' : 'パスキーでログイン'}</Button>
		{#if passkeyError}<p class="text-sm text-destructive">{passkeyError}</p>{/if}
		<p class="my-1 text-center text-sm text-muted-foreground">または パスワードでログイン</p>

		<form method="POST" use:enhance class="flex flex-col gap-3">
			<label class="grid gap-1.5 text-sm font-medium">
				ユーザー名
				<Input name="username" value={form?.username ?? ''} required autocomplete="username webauthn" />
			</label>
			<label class="grid gap-1.5 text-sm font-medium">
				パスワード
				<Input name="password" type="password" required autocomplete="current-password" />
			</label>

			{#if form?.error}<p class="text-sm text-destructive">{form.error}</p>{/if}

			<Button type="submit" variant="outline">ログイン</Button>
			<a href={resolve('/register')} class="text-sm text-muted-foreground underline underline-offset-4">アカウント登録はこちら</a>
		</form>
	</CardContent>
</Card>
