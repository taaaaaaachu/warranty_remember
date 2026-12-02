<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';
	import '../app.css';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { version } from '$app/env';
	import { invalidate, refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import PasswordChangeForm from '#lib/components/PasswordChangeForm.svelte';

	let { data, children } = $props();
	// 仮パスワードなら変更画面を出す。リセットリンクは別のユーザーのものかもしれないのでそのまま開く(docs/adr/0003)。
	const forced = $derived(!!data.user?.mustChangePassword && !page.url.pathname.startsWith('/reset/'));

	onMount(() => {
		// 別端末で世帯への追加・除名やロール変更があっても、タブに戻ったときに反映する。
		// オフライン時に読み直すとエラー画面になるため、オンラインのときだけ。
		const refreshUser = () => {
			if (document.visibilityState === 'visible' && navigator.onLine) invalidate('app:user');
		};
		document.addEventListener('visibilitychange', refreshUser);
		registerServiceWorker();
		return () => document.removeEventListener('visibilitychange', refreshUser);
	});

	function registerServiceWorker() {
		if (!('serviceWorker' in navigator)) return;

		// ビルドごとにURLを変え、CDNに残った旧service-worker.jsを再利用させない。
		navigator.serviceWorker
			// SvelteKit 3 は Service Worker を ES モジュールとしてバンドルする。
			.register(`/service-worker.js?v=${encodeURIComponent(version)}`, { type: 'module' })
			.catch((error: unknown) => console.error('Service Workerの登録に失敗しました', error));
	}

	const nav = [
		{ href: '/', label: '保証登録' },
		{ href: '/archive', label: 'アーカイブ' },
		{ href: '/account', label: '設定' }
	] as const;

	async function switchHousehold(e: Event) {
		const id = (e.currentTarget as HTMLSelectElement).value;
		await fetch('/api/session/household', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ householdId: id })
		});
		await refreshAll();
	}
</script>

{#if data.user && !forced}
	<header class="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
		<div class="mx-auto flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
			<a href={resolve('/')} class="font-semibold">保証リマインダー</a>
			<nav class="flex gap-3 text-sm">
				{#each nav as n (n.href)}
					<a
						href={resolve(n.href)}
						class={page.url.pathname === n.href
							? 'font-medium text-foreground'
							: 'text-muted-foreground hover:text-foreground'}
					>
						{n.label}
					</a>
				{/each}
			</nav>

			<div class="ml-auto flex items-center gap-2 text-sm">
				{#if data.households.length > 0}
					<NativeSelect size="sm" onchange={switchHousehold} value={data.activeHousehold?.id} aria-label="世帯">
						{#each data.households as h (h.id)}
							<NativeSelectOption value={h.id}>{h.name}</NativeSelectOption>
						{/each}
					</NativeSelect>
				{/if}
				<a href={resolve('/account')} class="text-muted-foreground hover:text-foreground">{data.user.username}</a>
				<form method="POST" action="/logout">
					<Button type="submit" variant="ghost" size="sm" class="text-muted-foreground">ログアウト</Button>
				</form>
			</div>
		</div>
	</header>
{/if}

<main class="mx-auto max-w-3xl p-4">
	{#if forced}
		<PasswordChangeForm forced={true} />
	{:else}
		{@render children()}
	{/if}
</main>
