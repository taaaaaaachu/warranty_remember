<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import Plus from '@lucide/svelte/icons/plus';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { formatDate, formatDaysUntil } from '#lib/format.js';
	import { daysUntil } from '#lib/domain/warrantyEntry.js';

	let { data } = $props();

	let highlightedEntryId = $derived(page.state.highlightedEntryId);

	// 期限切れは赤、30 日以内は注意の黄、それ以外は緑。
	function badgeClass(days: number): string {
		if (days < 0) return 'bg-destructive text-white';
		if (days <= 30) return 'bg-amber-600 text-white';
		return 'bg-green-600 text-white';
	}
</script>

<div class="mb-4 flex items-center justify-between gap-2">
	<h1 class="text-2xl font-semibold">保証登録</h1>
	<Button href={resolve('/entries/new')}><Plus />新しく登録</Button>
</div>

<form method="get" class="mb-4 flex flex-wrap gap-2">
	<Input name="q" value={data.query} placeholder="名前・メーカー・型番・シリアル番号で検索" class="min-w-48 flex-[2]" aria-label="検索" />
	<NativeSelect name="category" value={data.category} aria-label="カテゴリー">
		<NativeSelectOption value="">すべてのカテゴリー</NativeSelectOption>
		{#each data.categories as c (c)}
			<NativeSelectOption value={c}>{c}</NativeSelectOption>
		{/each}
	</NativeSelect>
	<Button type="submit" variant="outline">絞り込む</Button>
</form>

{#if !data.entries}
	<p class="text-muted-foreground">世帯を選択してください。</p>
{:else if data.entries.length === 0}
	<p class="text-muted-foreground">登録がありません。「新しく登録」から追加してください。</p>
{:else}
	<ul class="flex flex-col gap-2">
		{#each data.entries as entry (entry.id)}
			{@const days = daysUntil(Date.now(), entry.warrantyEndAt)}
			<li>
				<a
					href={resolve('/entries/[id]', { id: entry.id })}
					class={[
						'flex items-center gap-3 rounded-xl border bg-card px-4 py-3 transition-colors hover:bg-muted/50',
						entry.id === highlightedEntryId && 'animate-highlight'
					]}
				>
					<div class="min-w-0 flex-1">
						<div class="font-medium">{entry.name}</div>
						<div class="text-sm text-muted-foreground">
							{#if entry.category}{entry.category} ・ {/if}保証終了 {formatDate(entry.warrantyEndAt)}
						</div>
					</div>
					<Badge class={badgeClass(days)}>{formatDaysUntil(days)}</Badge>
				</a>
			</li>
		{/each}
	</ul>
{/if}
