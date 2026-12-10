<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#lib/components/ui/card/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '#lib/components/ui/dialog/index.js';
	import { onMount } from 'svelte';
	import { invalidate, refreshAll } from '$app/navigation';
	import { formatDate, formatDateTime } from '#lib/format.js';
	import PasswordChangeForm from '#lib/components/PasswordChangeForm.svelte';
	import InviteLinkShare from '#lib/components/InviteLinkShare.svelte';
	import AgentConnectionsSection from '#lib/components/AgentConnectionsSection.svelte';
	import {
		ApiError,
		REAUTH_REQUIRED,
		addPasskey,
		deletePasskey,
		isPasskeyCancel,
		reauthenticate,
		removeOwnPassword,
		renamePasskey
	} from '#lib/passkeyClient.js';

	let { data } = $props();
	const creds = $derived(data.credentials);
	/** パスワードなしで最後の1つなら、そのパスキーは消せない。 */
	const lastPasskeyLocked = $derived(!creds.hasPassword && creds.passkeys.length <= 1);

	let inviteCode = $state('');
	let joinError = $state('');
	let inviteExpiry = $state('');
	let lastCode = $state<string | null>(null);
	let copiedCode = $state<string | null>(null);
	let busy = $state(false);
	type AdminUser = { id: string; username: string; resetLinkExpiresAt: number | null };
	type HouseholdSummary = { id: string; name: string; memberCount: number; ownerCount: number; entryCount: number; createdAt: number; activeInviteCount: number };
	type HouseholdMember = { userId: string; username: string; role: 'owner' | 'manager' | 'member' };
	let adminUsers = $state<AdminUser[]>([]);
	let householdMembers = $derived(data.members ?? []);
	let resetResult = $state<{ username: string; password: string } | null>(null);
	/** 発行直後のリセットリンク。URL はこのときしか見られない。 */
	let issuedLink = $state<{ username: string; url: string } | null>(null);
	let adminError = $state('');
	let deleteUsername = $state('');
	let deletePassword = $state('');
	let deleteError = $state('');
	let showDeleteAccount = $state(false);
	let memberError = $state('');
	let adminHouseholds = $state<HouseholdSummary[]>([]);
	let adminHouseholdName = $state('');
	let adminHouseholdError = $state('');
	let adminInviteCodes = $state<Record<string, string>>({});
	/** 一覧でリンク・QR を開いている招待。 */
	let openLinkId = $state<string | null>(null);

	// --- 本人確認(認証情報の変更・削除で 428 と言われたら、確認してから操作を再実行する) ---
	let reauthRetry = $state<(() => void) | null>(null);
	let reauthPassword = $state('');
	let reauthError = $state('');

	function requestReauth(retry: () => void) {
		reauthError = '';
		reauthRetry = retry;
	}

	async function confirmIdentity(password?: string) {
		const retry = reauthRetry;
		if (!retry) return;
		reauthError = '';
		busy = true;
		try {
			await reauthenticate(password);
		} catch (err) {
			if (!isPasskeyCancel(err)) reauthError = err instanceof Error ? err.message : '本人確認できませんでした。';
			return;
		} finally {
			busy = false;
		}
		reauthRetry = null;
		reauthPassword = '';
		retry();
	}

	// --- ログイン方法(パスキー・パスワード削除) ---
	let credError = $state('');
	let credNotice = $state('');
	let newPasskeyName = $state('');

	/** 認証情報の操作を実行して画面を更新する。428 なら本人確認を挟んで再実行する。 */
	async function runCredential(action: () => Promise<unknown>, done: string): Promise<boolean> {
		credError = '';
		credNotice = '';
		busy = true;
		try {
			await action();
			await refreshAll();
			credNotice = done;
			return true;
		} catch (err) {
			if (err instanceof ApiError && err.status === REAUTH_REQUIRED) {
				requestReauth(() => runCredential(action, done));
			} else if (!isPasskeyCancel(err)) {
				credError = err instanceof Error ? err.message : '操作に失敗しました。';
			}
			return false;
		} finally {
			busy = false;
		}
	}

	async function onAddPasskey(e: SubmitEvent) {
		e.preventDefault();
		const name = newPasskeyName;
		if (await runCredential(() => addPasskey(name), 'パスキーを追加しました。')) newPasskeyName = '';
	}

	function onRenamePasskey(id: string, current: string) {
		const name = window.prompt('パスキーの名前', current);
		if (name === null || name.trim() === current) return;
		runCredential(() => renamePasskey(id, name), 'パスキーの名前を変更しました。');
	}

	function onDeletePasskey(id: string, name: string) {
		if (!window.confirm(`パスキー「${name}」を削除しますか?\nこの端末以外のログインはすべてログアウトされます。`)) return;
		runCredential(() => deletePasskey(id), 'パスキーを削除しました。');
	}

	function onRemovePassword() {
		if (!window.confirm('パスワードを削除して、パスキーでしかログインできないようにしますか?\nこの端末以外のログインはすべてログアウトされます。')) return;
		runCredential(removeOwnPassword, 'パスワードを削除しました。');
	}

	async function copyInviteCode(code: string) {
		try {
			await navigator.clipboard.writeText(code);
			copiedCode = code;
			setTimeout(() => {
				if (copiedCode === code) copiedCode = null;
			}, 2000);
		} catch {
			// クリップボードが使えない環境でも、画面上のコードは利用できる。
		}
	}

	onMount(async () => {
		if (data.user?.instanceRole === 'super_admin') {
			await loadAdminUsers();
			adminHouseholds = data.adminHouseholds ?? [];
		}
	});

	function buildInviteRequestBody(expiry: string): Record<string, unknown> {
		const trimmed = expiry.trim();
		if (trimmed === '') return {};
		const days = Number(trimmed);
		return { expiresInDays: Number.isFinite(days) ? days : trimmed };
	}

	async function joinHousehold(e: SubmitEvent) {
		e.preventDefault();
		joinError = '';
		const res = await fetch('/api/households/join', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ code: inviteCode })
		});
		if (!res.ok) {
			joinError = (await res.json().catch(() => ({}))).message ?? '世帯への参加に失敗しました。';
			return;
		}
		inviteCode = '';
		await refreshAll();
	}

	async function resetUser(user: AdminUser) {
		adminError = '';
		resetResult = null;
		busy = true;
		try {
			const res = await fetch(`/api/admin/users/${user.id}/reset`, { method: 'POST' });
			const result = await res.json().catch(() => ({}));
			if (!res.ok) {
				adminError = result.message ?? 'パスワードのリセットに失敗しました。';
				return;
			}
			resetResult = { username: user.username, password: result.temporaryPassword };
			if (issuedLink?.username === user.username) issuedLink = null;
			await loadAdminUsers();
		} finally {
			busy = false;
		}
	}

	async function loadAdminUsers() {
		const res = await fetch('/api/admin/users');
		if (res.ok) adminUsers = await res.json();
	}

	async function issueResetLink(user: AdminUser) {
		const message = user.resetLinkExpiresAt
			? `${user.username} のリセットリンクを再発行しますか?
未使用の古いリンクは使えなくなります。`
			: `${user.username} のリセットリンクを発行しますか?
本人がリンクを使うと、パスワードとパスキーがすべて置き換わります。`;
		if (!window.confirm(message)) return;
		adminError = '';
		busy = true;
		try {
			const res = await fetch(`/api/admin/users/${user.id}/reset-link`, { method: 'POST' });
			const result = await res.json().catch(() => ({}));
			if (!res.ok) {
				adminError = result.message ?? 'リセットリンクの発行に失敗しました。';
				return;
			}
			issuedLink = { username: user.username, url: result.url };
			await loadAdminUsers();
		} finally {
			busy = false;
		}
	}

	async function revokeResetLink(user: AdminUser) {
		if (!window.confirm(`${user.username} のリセットリンクを取り消しますか?`)) return;
		adminError = '';
		busy = true;
		try {
			const res = await fetch(`/api/admin/users/${user.id}/reset-link`, { method: 'DELETE' });
			if (!res.ok) {
				adminError = (await res.json().catch(() => ({}))).message ?? 'リセットリンクの取り消しに失敗しました。';
				return;
			}
			if (issuedLink?.username === user.username) issuedLink = null;
			await loadAdminUsers();
		} finally {
			busy = false;
		}
	}

	async function deleteAdminUser(user: AdminUser) {
		const username = window.prompt(`削除するユーザー名「${user.username}」を入力してください。`);
		if (username === null) return;
		// パスワードのない super_admin は、パスワードの代わりに本人確認(428 → 確認 → 再実行)で行う。
		let password: string | undefined;
		if (creds.hasPassword) {
			const input = window.prompt('操作するsuper_adminの現在のパスワードを入力してください。');
			if (input === null) return;
			password = input;
		}
		await sendAdminDelete(user, username, password);
	}

	async function sendAdminDelete(user: AdminUser, username: string, password?: string) {
		adminError = '';
		const res = await fetch(`/api/admin/users/${user.id}`, {
			method: 'DELETE',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ username, password })
		});
		const result = await res.json().catch(() => ({}));
		if (res.status === REAUTH_REQUIRED) {
			requestReauth(() => sendAdminDelete(user, username));
			return;
		}
		if (!res.ok) {
			adminError = result.message ?? 'ユーザーの削除に失敗しました。';
			return;
		}
		adminUsers = adminUsers.filter((candidate) => candidate.id !== user.id);
	}

	function deleteAccount(e: SubmitEvent) {
		e.preventDefault();
		sendDeleteAccount();
	}

	async function sendDeleteAccount() {
		deleteError = '';
		const res = await fetch('/api/account/delete', {
			method: 'DELETE',
			headers: { 'content-type': 'application/json' },
			// パスワードのないユーザーはパスワードを送らず、本人確認(428 → 確認 → 再実行)で行う。
			body: JSON.stringify({ username: deleteUsername, password: creds.hasPassword ? deletePassword : undefined })
		});
		const result = await res.json().catch(() => ({}));
		if (res.status === REAUTH_REQUIRED) {
			requestReauth(sendDeleteAccount);
			return;
		}
		if (!res.ok) {
			deleteError = result.message ?? 'アカウントの削除に失敗しました。';
			return;
		}
		window.location.href = '/login?deleted=1';
	}

	async function promoteMember(member: HouseholdMember) {
		memberError = '';
		busy = true;
		try {
			const res = await fetch(`/api/households/members/${member.userId}/promote`, { method: 'POST' });
			const result = await res.json().catch(() => ({}));
			if (!res.ok) {
				memberError = result.message ?? 'managerの任命に失敗しました。';
				return;
			}
			await refreshAll();
		} finally {
			busy = false;
		}
	}

	async function demoteManager(member: HouseholdMember) {
		memberError = '';
		busy = true;
		try {
			const res = await fetch(`/api/households/members/${member.userId}/demote`, { method: 'POST' });
			const result = await res.json().catch(() => ({}));
			if (!res.ok) {
				memberError = result.message ?? 'managerの解任に失敗しました。';
				return;
			}
			await refreshAll();
		} finally {
			busy = false;
		}
	}

	async function removeMember(member: HouseholdMember) {
		memberError = '';
		busy = true;
		try {
			const res = await fetch(`/api/households/members/${member.userId}/remove`, { method: 'DELETE' });
			const result = await res.json().catch(() => ({}));
			if (!res.ok) {
				memberError = result.message ?? 'メンバーの除名に失敗しました。';
				return;
			}
			await refreshAll();
		} finally {
			busy = false;
		}
	}

	async function requestTransfer(member: HouseholdMember) {
		const res = await fetch('/api/households/transfers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ candidateUserId: member.userId }) });
		if (!res.ok) memberError = (await res.json().catch(() => ({}))).message ?? 'owner交代の申請に失敗しました。';
		else memberError = `${member.username}さんへowner交代の申請を送りました。`;
	}

	async function createInvite(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		try {
			const res = await fetch('/api/invites', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(buildInviteRequestBody(inviteExpiry))
			});
			const json = await res.json();
			lastCode = json.code ?? null;
			if (lastCode) await copyInviteCode(lastCode);
			await refreshAll();
		} finally {
			busy = false;
		}
	}

	async function revoke(id: string) {
		await fetch(`/api/invites/${id}/revoke`, { method: 'POST' });
		await refreshAll();
	}
	async function remove(id: string) {
		await fetch(`/api/invites/${id}`, { method: 'DELETE' });
		await refreshAll();
	}

	async function acceptTransfer(id: string, accept: boolean) {
		await fetch(`/api/households/transfers/${id}/${accept ? 'accept' : 'reject'}`, { method: 'POST' });
		await refreshAll();
	}

	async function createAdminHousehold(e: SubmitEvent) {
		e.preventDefault();
		adminHouseholdError = '';
		const res = await fetch('/api/admin/households', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: adminHouseholdName }) });
		if (!res.ok) {
			adminHouseholdError = (await res.json().catch(() => ({}))).message ?? '世帯の作成に失敗しました。';
			return;
		}
		adminHouseholdName = '';
		const list = await fetch('/api/admin/households');
		if (list.ok) adminHouseholds = await list.json();
	}

	async function deleteAdminHousehold(household: HouseholdSummary) {
		const expectedName = window.prompt(`削除する世帯名「${household.name}」を入力してください。`);
		if (expectedName === null) return;
		const res = await fetch(`/api/admin/households/${household.id}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expectedName }) });
		if (!res.ok) {
			adminHouseholdError = (await res.json().catch(() => ({}))).message ?? '世帯の削除に失敗しました。';
			return;
		}
		adminHouseholds = adminHouseholds.filter((h) => h.id !== household.id);
		// 自分が所属していた世帯なら、ヘッダーの世帯切替からも消す。
		await invalidate('app:user');
	}

	async function createAdminInvite(household: HouseholdSummary) {
		const res = await fetch(`/api/admin/households/${household.id}/invites`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) });
		const result = await res.json().catch(() => ({}));
		if (!res.ok) {
			adminHouseholdError = result.message ?? '招待コードの発行に失敗しました。';
			return;
		}
		adminInviteCodes = { ...adminInviteCodes, [household.id]: result.code };
		if (result.code) await copyInviteCode(result.code);
	}

	const stateLabel: Record<string, string> = {
		active: '有効',
		used: '使用済み',
		expired: '期限切れ',
		revoked: '無効化'
	};

</script>

<h1 class="mb-4 text-2xl font-semibold">アカウント</h1>

<Card class="mb-4">
	<CardContent class="flex flex-wrap items-center gap-2">
		<span>ユーザー名: <b>{data.user?.username ?? '—'}</b></span>
		{#if data.user?.instanceRole === 'super_admin'}
			<Badge variant="secondary">インスタンス管理者</Badge>
		{/if}
	</CardContent>
</Card>

<Card class="mb-4">
	<CardHeader>
		<CardTitle>パスキー</CardTitle>
		<CardDescription>指紋・顔認証などで、パスワードを入力せずにログインできます。</CardDescription>
	</CardHeader>
	<CardContent class="flex flex-col gap-3">
		{#if creds.passkeys.length > 0}
			<ul class="flex flex-col divide-y">
				{#each creds.passkeys as pk (pk.id)}
					<li class="flex flex-wrap items-center gap-2 py-2">
						<span class="flex min-w-0 flex-col">
							<b>{pk.name}</b>
							<span class="text-xs text-muted-foreground">
								登録 {formatDateTime(pk.createdAt)} ・ 最終使用 {pk.lastUsedAt ? formatDateTime(pk.lastUsedAt) : '未使用'}
							</span>
						</span>
						<span class="ml-auto flex gap-2">
							<Button type="button" variant="outline" size="sm" disabled={busy} onclick={() => onRenamePasskey(pk.id, pk.name)}>名前変更</Button>
							<Button
								type="button"
								variant="destructive"
								size="sm"
								disabled={busy || lastPasskeyLocked}
								title={lastPasskeyLocked ? 'パスワードがないため、最後のパスキーは削除できません' : undefined}
								onclick={() => onDeletePasskey(pk.id, pk.name)}>削除</Button
							>
						</span>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-sm text-muted-foreground">まだ登録されていません。</p>
		{/if}
		<form onsubmit={onAddPasskey} class="flex gap-2">
			<Input bind:value={newPasskeyName} placeholder="名前(例: iPhone)" maxlength={50} class="flex-1" aria-label="パスキーの名前" />
			<Button type="submit" disabled={busy}>パスキーを追加</Button>
		</form>
		{#if creds.hasPassword}
			<h3 class="mt-3 font-medium">パスワードの削除</h3>
			{#if creds.passkeys.length > 0}
				<p class="text-sm text-muted-foreground">パスワードを削除すると、パスキーでしかログインできなくなります。</p>
				<Button type="button" variant="destructive" disabled={busy} onclick={onRemovePassword} class="self-start">パスワードを削除</Button>
			{:else}
				<p class="text-sm text-muted-foreground">パスワードを削除するには、先にパスキーを登録してください。</p>
			{/if}
		{/if}
		{#if credError}<p class="text-sm text-destructive">{credError}</p>{/if}
		{#if credNotice}<p class="text-sm text-green-600">{credNotice}</p>{/if}
	</CardContent>
</Card>

<PasswordChangeForm hasPassword={creds.hasPassword} {requestReauth} />

<Card class="mb-4">
	<CardHeader>
		<CardTitle>所属している世帯</CardTitle>
	</CardHeader>
	<CardContent class="flex flex-col gap-3">
		<ul class="flex flex-col gap-1">
			{#each data.households as h (h.id)}
				<li class="flex items-center gap-2 text-sm">
					<span>{h.name}</span>
					<span class="text-muted-foreground">({h.role === 'owner' ? 'owner' : h.role === 'manager' ? 'manager' : 'メンバー'})</span>
					{#if data.activeHousehold?.id === h.id}
						<Badge variant="outline">選択中</Badge>
					{/if}
				</li>
			{/each}
		</ul>
		<form onsubmit={joinHousehold} class="flex gap-2">
			<Input bind:value={inviteCode} placeholder="招待コードで別の世帯に参加" class="flex-1" aria-label="招待コード" />
			<Button type="submit" disabled={busy}>世帯に参加</Button>
		</form>
		{#if joinError}<p class="text-sm text-destructive">{joinError}</p>{/if}
	</CardContent>
</Card>

<AgentConnectionsSection connections={data.agentConnections} households={data.households} mcpUrl={data.mcpUrl} {requestReauth} />

{#if data.canManageInvites}
	<Card class="mb-4">
		<CardHeader>
			<CardTitle>招待(世帯「{data.activeHousehold?.name}」へ招く)</CardTitle>
		</CardHeader>
		<CardContent class="flex flex-col gap-3">
			<form onsubmit={createInvite} class="flex gap-2">
				<Input bind:value={inviteExpiry} type="text" inputmode="numeric" placeholder="有効日数(空欄=無期限)" class="flex-1" aria-label="有効日数" />
				<Button type="submit" disabled={busy}>招待コードを発行</Button>
			</form>
			{#if lastCode}
				<div class="flex flex-col gap-2 text-sm">
					<span class="flex flex-wrap items-center gap-2">
						発行しました: <code class="font-mono font-bold select-all">{lastCode}</code>
						<Button type="button" variant="outline" size="sm" onclick={() => copyInviteCode(lastCode!)}>{copiedCode === lastCode ? 'コピーしました' : 'コードをコピー'}</Button>
					</span>
					<InviteLinkShare code={lastCode} />
				</div>
			{/if}
			{#if data.invites.length > 0}
				<ul class="flex flex-col divide-y">
					{#each data.invites as inv (inv.id)}
						<li class="flex flex-wrap items-center gap-2 py-2 text-sm">
							<code class="font-mono">{inv.code}</code>
							<span class="text-muted-foreground">{stateLabel[inv.state]}</span>
							{#if inv.invitee}<span class="text-muted-foreground">→ {inv.invitee}</span>{/if}
							{#if inv.expiresAt}<span class="text-muted-foreground">〜{formatDate(inv.expiresAt)}</span>{/if}
							{#if inv.state === 'active'}
								<Button variant="link" size="sm" class="h-auto p-0" onclick={() => (openLinkId = openLinkId === inv.id ? null : inv.id)}>リンク</Button>
							{/if}
							<span class="ml-auto flex gap-1">
								{#if inv.state === 'active'}
									<Button variant="ghost" size="sm" class="text-amber-700 dark:text-amber-500" onclick={() => revoke(inv.id)}>無効化</Button>
								{/if}
								<Button variant="ghost" size="sm" class="text-destructive" onclick={() => remove(inv.id)}>削除</Button>
							</span>
							{#if openLinkId === inv.id && inv.state === 'active'}
								<div class="w-full"><InviteLinkShare code={inv.code} /></div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</CardContent>
	</Card>
{/if}

{#if data.canManageMembers}
	<Card class="mb-4">
		<CardHeader>
			<CardTitle>世帯メンバー</CardTitle>
		</CardHeader>
		<CardContent class="flex flex-col gap-3">
			<ul class="flex flex-col divide-y">
				{#each householdMembers as member (member.userId)}
					<li class="flex flex-wrap items-center gap-2 py-2">
						<span>{member.username}</span>
						<span class="text-muted-foreground">({member.role === 'owner' ? 'owner' : member.role === 'manager' ? 'manager' : 'メンバー'})</span>
						<span class="ml-auto flex flex-wrap gap-2">
							{#if member.role === 'member'}
								<Button variant="outline" size="sm" onclick={() => promoteMember(member)} disabled={busy}>managerに任命</Button>
							{/if}
							{#if member.role === 'manager'}
								<Button variant="outline" size="sm" class="border-amber-600/50 text-amber-700 dark:text-amber-500" onclick={() => demoteManager(member)} disabled={busy}>managerを解任</Button>
							{/if}
							{#if member.role !== 'owner'}
								<Button variant="destructive" size="sm" onclick={() => removeMember(member)} disabled={busy}>除名</Button>
								<Button variant="outline" size="sm" class="border-amber-600/50 text-amber-700 dark:text-amber-500" onclick={() => requestTransfer(member)} disabled={busy}>owner候補に指名</Button>
							{/if}
						</span>
					</li>
				{/each}
			</ul>
			{#if memberError}<p class="text-sm text-destructive">{memberError}</p>{/if}
		</CardContent>
	</Card>
{/if}

{#if data.pendingTransfers.length > 0}
	<Card class="mb-4">
		<CardHeader>
			<CardTitle>owner交代の申請</CardTitle>
		</CardHeader>
		<CardContent class="flex flex-col gap-2">
			{#each data.pendingTransfers as transfer (transfer.id)}
				<div class="flex flex-wrap items-center gap-2">
					<span>世帯「{transfer.householdName}」のownerになる申請です。</span>
					<Button size="sm" onclick={() => acceptTransfer(transfer.id, true)} disabled={busy}>承認</Button>
					<Button size="sm" variant="outline" onclick={() => acceptTransfer(transfer.id, false)} disabled={busy}>拒否</Button>
				</div>
			{/each}
		</CardContent>
	</Card>
{/if}

{#if data.user?.instanceRole === 'super_admin'}
	<Card class="mb-4">
		<CardHeader>
			<CardTitle>世帯管理</CardTitle>
		</CardHeader>
		<CardContent class="flex flex-col gap-3">
			<form onsubmit={createAdminHousehold} class="flex gap-2">
				<Input bind:value={adminHouseholdName} placeholder="世帯名" class="flex-1" aria-label="世帯名" />
				<Button type="submit" disabled={busy}>世帯を作成</Button>
			</form>
			<ul class="flex flex-col divide-y">
				{#each adminHouseholds as household (household.id)}
					<li class="flex flex-wrap items-center gap-2 py-2 text-sm">
						<span class="font-medium">{household.name}</span>
						<span class="text-muted-foreground">所属{household.memberCount}人 / owner{household.ownerCount}人 / 保証登録{household.entryCount}件 / 招待{household.activeInviteCount}件</span>
						<span class="ml-auto flex gap-2">
							<Button size="sm" onclick={() => createAdminInvite(household)}>招待コード発行</Button>
							<Button variant="destructive" size="sm" onclick={() => deleteAdminHousehold(household)}>削除</Button>
						</span>
						{#if adminInviteCodes[household.id]}
							<div class="flex w-full flex-col gap-2">
								<span class="flex flex-wrap items-center gap-2">
									<code class="font-mono select-all">{adminInviteCodes[household.id]}</code>
									<Button type="button" variant="outline" size="sm" onclick={() => copyInviteCode(adminInviteCodes[household.id])}>{copiedCode === adminInviteCodes[household.id] ? 'コピーしました' : 'コピー'}</Button>
								</span>
								<InviteLinkShare code={adminInviteCodes[household.id]} />
							</div>
						{/if}
					</li>
				{/each}
			</ul>
			{#if adminHouseholdError}<p class="text-sm text-destructive">{adminHouseholdError}</p>{/if}
		</CardContent>
	</Card>
	<Card class="mb-4">
		<CardHeader>
			<CardTitle>ユーザーパスワードのリセット</CardTitle>
			<CardDescription>リセットすると対象ユーザーの全セッションが無効になり、登録済みのパスキーもすべて削除されます。対象ユーザーは仮パスワードでログインし、新しいパスワードかパスキーの設定が必要になります。リセットリンク(24時間・1回限り)なら、本人がリンクを使った時点で同じ初期化が行われ、本人が新しいパスワードかパスキーを設定します。</CardDescription>
		</CardHeader>
		<CardContent class="flex flex-col gap-3">
			{#if adminUsers.length === 0}
				<p class="text-sm text-muted-foreground">自分以外のユーザーはいません。</p>
			{:else}
				<ul class="flex flex-col divide-y">
					{#each adminUsers as user (user.id)}
						<li class="flex flex-wrap items-center gap-2 py-2">
							<span>{user.username}</span>
							{#if user.resetLinkExpiresAt}
								<span class="text-xs text-muted-foreground">リンク発行中(〜{formatDateTime(user.resetLinkExpiresAt)})</span>
							{/if}
							<span class="ml-auto flex flex-wrap gap-2">
								<Button variant="outline" size="sm" class="border-amber-600/50 text-amber-700 dark:text-amber-500" onclick={() => resetUser(user)} disabled={busy}>仮パスワードを発行</Button>
								<Button variant="outline" size="sm" class="border-amber-600/50 text-amber-700 dark:text-amber-500" onclick={() => issueResetLink(user)} disabled={busy}>リセットリンク</Button>
								{#if user.resetLinkExpiresAt}
									<Button variant="outline" size="sm" onclick={() => revokeResetLink(user)} disabled={busy}>リンク取り消し</Button>
								{/if}
								<Button variant="destructive" size="sm" onclick={() => deleteAdminUser(user)} disabled={busy}>削除</Button>
							</span>
						</li>
					{/each}
				</ul>
			{/if}
			{#if adminError}<p class="text-sm text-destructive">{adminError}</p>{/if}
			{#if resetResult}
				<p class="text-amber-700 dark:text-amber-500">ユーザー <b>{resetResult.username}</b> のパスキーを削除し、仮パスワードを発行しました(この画面でのみ表示):</p>
				<code class="block rounded-md bg-muted p-2 font-mono select-all">{resetResult.password}</code>
			{/if}
			{#if issuedLink}
				<p class="text-amber-700 dark:text-amber-500">ユーザー <b>{issuedLink.username}</b> のリセットリンク(24時間有効・1回限り。この画面でのみ表示)。本人に渡してください:</p>
				<div class="flex items-center gap-2">
					<code class="min-w-0 flex-1 rounded-md bg-muted p-2 font-mono text-xs break-all select-all">{issuedLink.url}</code>
					<Button type="button" variant="outline" size="sm" onclick={() => copyInviteCode(issuedLink!.url)}>{copiedCode === issuedLink.url ? 'コピーしました' : 'コピー'}</Button>
				</div>
			{/if}
		</CardContent>
	</Card>
{/if}

<Card class="mt-8 mb-4">
	<CardContent>
		<Button
			type="button"
			variant="destructive"
			onclick={() => {
				showDeleteAccount = true;
				deleteError = '';
			}}>アカウントを削除</Button
		>
	</CardContent>
</Card>

<Dialog bind:open={showDeleteAccount}>
	<DialogContent>
		<DialogHeader>
			<DialogTitle>アカウントの削除</DialogTitle>
			<DialogDescription>この操作は取り消せません。ownerになっている世帯がある場合は、先にownerを委任してください。</DialogDescription>
		</DialogHeader>
		<form onsubmit={deleteAccount} class="flex flex-col gap-3">
			<Input bind:value={deleteUsername} placeholder="ユーザー名" autocomplete="username" required aria-label="ユーザー名" />
			{#if creds.hasPassword}
				<Input bind:value={deletePassword} type="password" placeholder="現在のパスワード" autocomplete="current-password" required aria-label="現在のパスワード" />
			{:else}
				<p class="text-sm text-muted-foreground">削除する前に、パスキーで本人確認をすることがあります。</p>
			{/if}
			{#if deleteError}<p class="text-sm text-destructive">{deleteError}</p>{/if}
			<div class="flex justify-end gap-2">
				<Button
					type="button"
					variant="outline"
					onclick={() => {
						showDeleteAccount = false;
						deleteError = '';
					}}>キャンセル</Button
				>
				<Button type="submit" variant="destructive" disabled={busy}>削除する</Button>
			</div>
		</form>
	</DialogContent>
</Dialog>

<Dialog
	open={reauthRetry !== null}
	onOpenChange={(open) => {
		if (!open) reauthRetry = null;
	}}
>
	<DialogContent>
		<DialogHeader>
			<DialogTitle>本人確認</DialogTitle>
			<DialogDescription>この操作を続けるため、本人確認をしてください。</DialogDescription>
		</DialogHeader>
		{#if creds.passkeys.length > 0}
			<Button type="button" disabled={busy} onclick={() => confirmIdentity()}>パスキーで確認</Button>
		{/if}
		{#if creds.hasPassword}
			<form
				onsubmit={(e) => {
					e.preventDefault();
					confirmIdentity(reauthPassword);
				}}
				class="flex flex-col gap-2"
			>
				<Input bind:value={reauthPassword} type="password" placeholder="現在のパスワード" autocomplete="current-password" required aria-label="現在のパスワード" />
				<Button type="submit" variant="outline" disabled={busy}>パスワードで確認</Button>
			</form>
		{/if}
		{#if reauthError}<p class="text-sm text-destructive">{reauthError}</p>{/if}
		<Button type="button" variant="ghost" class="justify-self-end text-muted-foreground" onclick={() => (reauthRetry = null)}>やめる</Button>
	</DialogContent>
</Dialog>
