<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Card, CardContent, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
	import { refreshAll } from '$app/navigation';
	import { ApiError, REAUTH_REQUIRED, addPasskey, isPasskeyCancel, reauthenticate } from '#lib/passkeyClient.js';

	let {
		forced = false,
		hasPassword = true,
		requestReauth
	}: {
		forced?: boolean;
		/** false ならパスワードの新規設定(現在のパスワード欄なし・直近の本人確認で行う)。 */
		hasPassword?: boolean;
		/** 本人確認が必要(428)と言われたときに呼ぶ。確認できたら retry で送り直す。 */
		requestReauth?: (retry: () => void) => void;
	} = $props();
	const askCurrent = $derived(!forced && hasPassword);
	let currentPassword = $state('');
	let newPassword = $state('');
	let confirmPassword = $state('');
	let busy = $state(false);
	let errorMessage = $state('');
	let successMessage = $state('');

	// 仮パスワード(forced)のときは、本人確認を自前で挟み、パスキーの登録でも解除できる(docs/adr/0003)。
	let forcedRetry = $state<(() => void) | null>(null);
	let temporaryPassword = $state('');
	let passkeyName = $state('');
	const askReauth = $derived(forced ? (retry: () => void) => (forcedRetry = retry) : requestReauth);

	async function confirmTemporaryPassword(e: SubmitEvent) {
		e.preventDefault();
		const retry = forcedRetry;
		if (!retry) return;
		errorMessage = '';
		try {
			await reauthenticate(temporaryPassword);
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : '本人確認できませんでした。';
			return;
		}
		forcedRetry = null;
		temporaryPassword = '';
		retry();
	}

	async function registerPasskey(e?: SubmitEvent) {
		e?.preventDefault();
		errorMessage = '';
		busy = true;
		try {
			await addPasskey(passkeyName);
			await refreshAll();
		} catch (err) {
			if (err instanceof ApiError && err.status === REAUTH_REQUIRED) forcedRetry = () => registerPasskey();
			else if (!isPasskeyCancel(err)) errorMessage = err instanceof Error ? err.message : 'パスキーを登録できませんでした。';
		} finally {
			busy = false;
		}
	}

	function submit(e: SubmitEvent) {
		e.preventDefault();
		send();
	}

	async function send() {
		errorMessage = '';
		successMessage = '';
		busy = true;
		try {
			const res = await fetch('/api/account/password', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ currentPassword: askCurrent ? currentPassword : undefined, newPassword, confirmPassword })
			});
			const result = await res.json().catch(() => ({}));
			if (res.status === REAUTH_REQUIRED && askReauth) {
				askReauth(send);
				return;
			}
			if (!res.ok) {
				errorMessage = result.message ?? 'パスワードの変更に失敗しました。';
				return;
			}
			currentPassword = '';
			newPassword = '';
			confirmPassword = '';
			successMessage = hasPassword ? 'パスワードを変更しました。' : 'パスワードを設定しました。';
			await refreshAll();
		} finally {
			busy = false;
		}
	}
</script>

<Card class={forced ? 'mx-auto my-12 max-w-md' : 'mb-4'}>
	<CardHeader>
		<CardTitle class={forced ? 'text-xl' : ''}>{hasPassword ? 'パスワードの変更' : 'パスワードの設定'}</CardTitle>
	</CardHeader>
	<CardContent class="flex flex-col gap-3">
		{#if forced}
			<p class="text-amber-700 dark:text-amber-500">
				管理者が発行した仮パスワードでログインしています。続けるには、新しいパスワードを設定するか、パスキーを登録してください。
			</p>
			{#if forcedRetry}
				<form onsubmit={confirmTemporaryPassword} class="flex flex-col gap-2 rounded-lg border p-3">
					<span class="text-sm text-muted-foreground">ログインから時間が経ったため、仮パスワードで本人確認をしてください。</span>
					<Input bind:value={temporaryPassword} type="password" placeholder="仮パスワード" autocomplete="current-password" required />
					<Button type="submit">確認して続ける</Button>
				</form>
			{/if}
		{:else if !hasPassword}
			<p class="text-sm text-muted-foreground">
				いまはパスキーでのみログインできます。パスワードを設定すると、パスワードでもログインできるようになります。
			</p>
		{/if}
		<form onsubmit={submit} class="flex flex-col gap-3">
			{#if askCurrent}
				<label class="grid gap-1.5 text-sm font-medium">
					現在のパスワード
					<Input bind:value={currentPassword} type="password" autocomplete="current-password" required />
				</label>
			{/if}
			<label class="grid gap-1.5 text-sm font-medium">
				新しいパスワード(8〜256文字)
				<Input bind:value={newPassword} type="password" autocomplete="new-password" minlength={8} maxlength={256} required />
			</label>
			<label class="grid gap-1.5 text-sm font-medium">
				新しいパスワード(確認)
				<Input bind:value={confirmPassword} type="password" autocomplete="new-password" minlength={8} maxlength={256} required />
			</label>
			<Button type="submit" disabled={busy} class={forced ? '' : 'self-start'}>{hasPassword ? 'パスワードを変更' : 'パスワードを設定'}</Button>
		</form>
		{#if errorMessage}<p class="text-sm text-destructive">{errorMessage}</p>{/if}
		{#if successMessage}<p class="text-sm text-green-600">{successMessage}</p>{/if}
		{#if forced}
			<h3 class="mt-3 font-medium">またはパスキーを登録</h3>
			<p class="text-sm text-muted-foreground">パスキーを登録すると仮パスワードは削除され、パスキーでログインするようになります。</p>
			<form onsubmit={registerPasskey} class="flex gap-2">
				<Input bind:value={passkeyName} placeholder="名前(例: iPhone)" maxlength={50} class="flex-1" />
				<Button type="submit" variant="outline" disabled={busy}>パスキーを登録</Button>
			</form>
			<form method="POST" action="/logout" class="text-center">
				<Button type="submit" variant="ghost" class="text-muted-foreground">ログアウト</Button>
			</form>
		{/if}
	</CardContent>
</Card>
