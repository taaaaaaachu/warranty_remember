<script lang="ts">
	import { Card, CardContent, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
	import Plus from '@lucide/svelte/icons/plus';
	import X from '@lucide/svelte/icons/x';
	import { goto, refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import WarrantyEntryForm from '#lib/components/WarrantyEntryForm.svelte';

	let { data } = $props();

	let uploadError = $state('');
	let uploading = $state(false);
	let actionError = $state('');
	let fileInput = $state<HTMLInputElement | undefined>();

	async function save(body: Record<string, unknown>): Promise<string | void> {
		const res = await fetch(`/api/entries/${data.entry.id}`, {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		const result = await res.json().catch(() => ({}));
		if (!res.ok) return result.message ?? '更新に失敗しました。';
		await refreshAll();
	}

	async function uploadFiles(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = input.files;
		if (!files || files.length === 0) return;
		uploadError = '';
		uploading = true;
		try {
			const formData = new FormData();
			for (const file of files) formData.append('files', file);
			const res = await fetch(`/api/entries/${data.entry.id}/attachments`, { method: 'POST', body: formData });
			if (!res.ok) {
				const result = await res.json().catch(() => ({}));
				uploadError = result.message ?? '画像のアップロードに失敗しました。';
				return;
			}
			input.value = '';
			await refreshAll();
		} finally {
			uploading = false;
		}
	}

	async function deleteAttachment(attachmentId: string) {
		await fetch(`/api/entries/${data.entry.id}/attachments/${attachmentId}`, { method: 'DELETE' });
		await refreshAll();
	}

	async function toggleArchive() {
		actionError = '';
		const method = data.entry.archivedAt ? 'DELETE' : 'POST';
		const res = await fetch(`/api/entries/${data.entry.id}/archive`, { method });
		if (!res.ok) {
			actionError = (await res.json().catch(() => ({}))).message ?? '操作に失敗しました。';
			return;
		}
		await refreshAll();
	}

	async function deleteEntry() {
		if (!window.confirm(`「${data.entry.name}」を削除します。この操作は取り消せません。よろしいですか?`)) return;
		const res = await fetch(`/api/entries/${data.entry.id}`, { method: 'DELETE' });
		if (!res.ok) {
			actionError = (await res.json().catch(() => ({}))).message ?? '削除に失敗しました。';
			return;
		}
		await goto(resolve('/'));
	}
</script>

<a href={resolve('/')} class="text-sm text-muted-foreground hover:text-foreground">← 一覧へ戻る</a>
<div class="mt-2 mb-4 flex items-center justify-between gap-2">
	<h1 class="text-2xl font-semibold">{data.entry.name}</h1>
	{#if data.entry.archivedAt}
		<Badge variant="secondary">アーカイブ済み</Badge>
	{/if}
</div>

<Card class="mb-4">
	<CardHeader>
		<CardTitle>添付画像</CardTitle>
	</CardHeader>
	<CardContent class="flex flex-col gap-3">
		{#if data.attachments.length > 0}
			<div class="flex flex-wrap gap-3">
				{#each data.attachments as attachment (attachment.id)}
					<div class="relative size-28">
						<img src={`/api/attachments/${attachment.id}`} alt="添付画像" class="size-full rounded-md border object-cover" />
						<Button
							type="button"
							size="icon-xs"
							onclick={() => deleteAttachment(attachment.id)}
							aria-label="この画像を削除"
							class="absolute -top-2 -right-2 rounded-full bg-destructive text-white hover:bg-destructive/90"
						>
							<X />
						</Button>
					</div>
				{/each}
			</div>
		{/if}
		<label class={buttonVariants({ variant: 'outline', class: 'cursor-pointer self-start has-disabled:opacity-50' })}>
			{#if !uploading}<Plus />{/if}{uploading ? 'アップロード中…' : '画像を追加'}
			<input bind:this={fileInput} onchange={uploadFiles} type="file" accept="image/*" multiple class="hidden" disabled={uploading} />
		</label>
		{#if uploadError}<p class="text-sm text-destructive">{uploadError}</p>{/if}
	</CardContent>
</Card>

{#key data.entry.id}
	<WarrantyEntryForm
		initial={{
			name: data.entry.name,
			category: data.entry.category,
			manufacturer: data.entry.manufacturer,
			modelNumber: data.entry.modelNumber,
			serialNumber: data.entry.serialNumber,
			purchasedAt: data.entry.purchasedAt,
			purchasedFrom: data.entry.purchasedFrom,
			price: data.entry.price,
			warrantyMonths: data.entry.warrantyMonths,
			warrantyEndAt: data.entry.warrantyEndAt,
			contactNote: data.entry.contactNote,
			memo: data.entry.memo
		}}
		submitLabel="更新する"
		onSave={save}
	/>
{/key}

<div class="mt-6 flex flex-wrap gap-2">
	<Button type="button" variant="outline" onclick={toggleArchive} class="border-amber-600/50 text-amber-700 dark:text-amber-500">
		{data.entry.archivedAt ? '一覧に戻す' : 'アーカイブする'}
	</Button>
	<Button type="button" variant="destructive" onclick={deleteEntry}>削除する</Button>
</div>
{#if actionError}<p class="mt-2 text-sm text-destructive">{actionError}</p>{/if}
