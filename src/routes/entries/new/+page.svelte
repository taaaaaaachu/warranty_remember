<script lang="ts">
	import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
	import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
	import Plus from '@lucide/svelte/icons/plus';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import WarrantyEntryForm from '#lib/components/WarrantyEntryForm.svelte';

	let selectedFiles = $state<File[]>([]);
	let uploadError = $state('');

	function onFilesSelected(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		selectedFiles = [...selectedFiles, ...Array.from(input.files ?? [])];
		input.value = '';
	}

	function removeFile(index: number) {
		selectedFiles = selectedFiles.filter((_, i) => i !== index);
	}

	async function save(body: Record<string, unknown>): Promise<string | void> {
		uploadError = '';
		const res = await fetch('/api/entries', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		const result = await res.json().catch(() => ({}));
		if (!res.ok) return result.message ?? '登録に失敗しました。';

		if (selectedFiles.length > 0) {
			const formData = new FormData();
			for (const file of selectedFiles) formData.append('files', file);
			const uploadRes = await fetch(`/api/entries/${result.id}/attachments`, { method: 'POST', body: formData });
			if (!uploadRes.ok) {
				// 登録自体は成功しているので、画像だけ後で追加できるよう詳細画面へ進む。
				uploadError = '登録は完了しましたが、画像のアップロードに失敗しました。詳細画面から再度お試しください。';
				await goto(resolve('/entries/[id]', { id: result.id }));
				return;
			}
		}
		await goto(resolve('/'), { state: { highlightedEntryId: result.id } });
	}
</script>

<a href={resolve('/')} class="text-sm text-muted-foreground hover:text-foreground">← 一覧へ戻る</a>
<h1 class="mt-2 mb-4 text-2xl font-semibold">保証登録を追加</h1>

<Card class="mb-4">
	<CardHeader>
		<CardTitle>添付画像(任意)</CardTitle>
		<CardDescription>ここで選んだ画像は、下のフォームで「登録する」を押した直後にアップロードされます。</CardDescription>
	</CardHeader>
	<CardContent class="flex flex-col gap-3">
		{#if selectedFiles.length > 0}
			<ul class="flex flex-col divide-y">
				{#each selectedFiles as file, index (index)}
					<li class="flex items-center gap-2 py-1 text-sm">
						<span class="min-w-0 flex-1 truncate">{file.name}</span>
						<Button type="button" variant="ghost" size="sm" class="text-destructive" onclick={() => removeFile(index)}>削除</Button>
					</li>
				{/each}
			</ul>
		{/if}
		<label class={buttonVariants({ variant: 'outline', class: 'cursor-pointer self-start' })}>
			<Plus />画像を選択
			<input onchange={onFilesSelected} type="file" accept="image/*" multiple class="hidden" />
		</label>
	</CardContent>
</Card>

{#if uploadError}<p class="mb-4 text-sm text-destructive">{uploadError}</p>{/if}

<WarrantyEntryForm onSave={save} />
