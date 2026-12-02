<script lang="ts">
	import { resolve } from '$app/paths';
	import { formatDate } from '#lib/format.js';

	let { data } = $props();
</script>

<h1 class="text-2xl font-semibold">アーカイブ</h1>
<p class="mt-1 mb-4 text-sm text-muted-foreground">保証切れ・手放したガジェットの履歴です。削除はされていません。</p>

{#if data.entries.length === 0}
	<p class="text-muted-foreground">アーカイブされた保証登録はありません。</p>
{:else}
	<ul class="flex flex-col gap-2">
		{#each data.entries as entry (entry.id)}
			<li>
				<a
					href={resolve('/entries/[id]', { id: entry.id })}
					class="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 transition-colors hover:bg-muted/50"
				>
					<div class="min-w-0 flex-1">
						<div class="font-medium">{entry.name}</div>
						<div class="text-sm text-muted-foreground">
							{#if entry.category}{entry.category} ・ {/if}保証終了 {formatDate(entry.warrantyEndAt)}
						</div>
					</div>
					<span class="text-sm text-muted-foreground">{formatDate(entry.archivedAt)} にアーカイブ</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}
