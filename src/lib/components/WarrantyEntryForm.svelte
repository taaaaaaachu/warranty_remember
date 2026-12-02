<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Textarea } from '#lib/components/ui/textarea/index.js';
	import { RadioGroup, RadioGroupItem } from '#lib/components/ui/radio-group/index.js';
	import { untrack } from 'svelte';
	import { localDateInput } from '#lib/format.js';

	interface InitialValues {
		name?: string;
		category?: string | null;
		manufacturer?: string | null;
		modelNumber?: string | null;
		serialNumber?: string | null;
		purchasedAt?: number;
		purchasedFrom?: string | null;
		price?: number | null;
		warrantyMonths?: number | null;
		warrantyEndAt?: number;
		contactNote?: string | null;
		memo?: string | null;
	}

	let {
		initial = {},
		submitLabel = '登録する',
		onSave
	}: {
		initial?: InitialValues;
		submitLabel?: string;
		onSave: (body: Record<string, unknown>) => Promise<string | void>;
	} = $props();

	// 入力欄の初期値として最初の値だけを使う(編集中に親のデータが更新されても入力を上書きしない)。
	// 別の保証登録を開くときは呼び出し側が {#key} で作り直す。
	const init = untrack(() => initial);

	let name = $state(init.name ?? '');
	let category = $state(init.category ?? '');
	let manufacturer = $state(init.manufacturer ?? '');
	let modelNumber = $state(init.modelNumber ?? '');
	let serialNumber = $state(init.serialNumber ?? '');
	let purchasedAt = $state(init.purchasedAt ? localDateInput(new Date(init.purchasedAt)) : localDateInput());
	let purchasedFrom = $state(init.purchasedFrom ?? '');
	let price = $state(init.price != null ? String(init.price) : '');
	// 既存データに手動上書き(warrantyMonths が null)があればそのモードで開く。
	let endDateMode = $state<'months' | 'manual'>(init.warrantyMonths != null || init.warrantyEndAt === undefined ? 'months' : 'manual');
	let warrantyMonths = $state(init.warrantyMonths != null ? String(init.warrantyMonths) : '12');
	let warrantyEndAt = $state(init.warrantyEndAt ? localDateInput(new Date(init.warrantyEndAt)) : '');
	let contactNote = $state(init.contactNote ?? '');
	let memo = $state(init.memo ?? '');

	// iPhone の Safari で日付欄がはみ出さないようにする。
	const dateInput = 'appearance-none [&::-webkit-date-and-time-value]:text-left';

	let saving = $state(false);
	let error = $state('');

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		if (!name.trim()) {
			error = 'ガジェット名を入力してください。';
			return;
		}
		if (endDateMode === 'manual' && !warrantyEndAt) {
			error = '保証終了日を入力してください。';
			return;
		}

		saving = true;
		try {
			const body: Record<string, unknown> = {
				name: name.trim(),
				category: category.trim() || null,
				manufacturer: manufacturer.trim() || null,
				modelNumber: modelNumber.trim() || null,
				serialNumber: serialNumber.trim() || null,
				purchasedAt,
				purchasedFrom: purchasedFrom.trim() || null,
				price: price.trim() === '' ? null : price,
				contactNote: contactNote.trim() || null,
				memo: memo.trim() || null
			};
			if (endDateMode === 'months') {
				body.warrantyMonths = warrantyMonths;
			} else {
				body.warrantyMonths = null;
				body.warrantyEndAt = warrantyEndAt;
			}
			const result = await onSave(body);
			if (typeof result === 'string') error = result;
		} finally {
			saving = false;
		}
	}
</script>

<form onsubmit={submit} class="flex flex-col gap-4">
	<label class="grid gap-1.5 text-sm font-medium">
		ガジェット名
		<Input bind:value={name} placeholder="ワイヤレスイヤホン" required />
	</label>

	<div class="grid gap-4 sm:grid-cols-3">
		<label class="grid gap-1.5 text-sm font-medium">
			カテゴリー(任意)
			<Input bind:value={category} placeholder="家電" />
		</label>
		<label class="grid gap-1.5 text-sm font-medium">
			メーカー(任意)
			<Input bind:value={manufacturer} />
		</label>
		<label class="grid gap-1.5 text-sm font-medium">
			型番(任意)
			<Input bind:value={modelNumber} />
		</label>
	</div>

	<label class="grid gap-1.5 text-sm font-medium">
		シリアル番号(任意)
		<Input bind:value={serialNumber} />
	</label>

	<fieldset class="rounded-lg border p-3">
		<legend class="px-1 text-sm text-muted-foreground">購入情報</legend>
		<div class="grid gap-4 sm:grid-cols-3">
			<label class="grid gap-1.5 text-sm font-medium">
				購入日
				<Input bind:value={purchasedAt} type="date" required class={dateInput} />
			</label>
			<label class="grid gap-1.5 text-sm font-medium">
				購入店舗・場所(任意)
				<Input bind:value={purchasedFrom} placeholder="Amazon" />
			</label>
			<label class="grid gap-1.5 text-sm font-medium">
				金額(任意・円)
				<Input bind:value={price} type="text" inputmode="numeric" />
			</label>
		</div>
	</fieldset>

	<fieldset class="flex flex-col gap-3 rounded-lg border p-3">
		<legend class="px-1 text-sm text-muted-foreground">保証</legend>
		<RadioGroup bind:value={endDateMode} class="flex flex-wrap gap-x-4 gap-y-2" aria-label="保証終了日の決め方">
			<label class="flex items-center gap-2 text-sm">
				<RadioGroupItem value="months" />
				購入日+期間(月数)から自動計算
			</label>
			<label class="flex items-center gap-2 text-sm">
				<RadioGroupItem value="manual" />
				保証終了日を直接指定
			</label>
		</RadioGroup>
		{#if endDateMode === 'months'}
			<label class="grid max-w-48 gap-1.5 text-sm font-medium">
				保証期間(月数)
				<Input bind:value={warrantyMonths} type="text" inputmode="numeric" required />
			</label>
		{:else}
			<label class="grid max-w-48 gap-1.5 text-sm font-medium">
				保証終了日
				<Input bind:value={warrantyEndAt} type="date" required class={dateInput} />
			</label>
		{/if}
	</fieldset>

	<label class="grid gap-1.5 text-sm font-medium">
		保証を使うときの問い合わせ先(任意)
		<Input bind:value={contactNote} placeholder="メーカーサポート 0120-xxx-xxx" />
	</label>

	<label class="grid gap-1.5 text-sm font-medium">
		メモ(任意)
		<Textarea bind:value={memo} rows={3} />
	</label>

	{#if error}<p class="text-sm text-destructive">{error}</p>{/if}

	<Button type="submit" disabled={saving}>{saving ? '保存中…' : submitLabel}</Button>
</form>
