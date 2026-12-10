import { describe, it, expect, beforeEach } from 'vitest';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createDb, type Db } from './db';
import { households, users, memberships } from './db/schema';
import { addAttachment, createWarrantyEntry, getWarrantyEntry } from './warranty';
import { createMcpServer, isRealDate } from './mcp';
import type { AgentContext } from './agentConnections';

let db: Db;
let deletedFiles: string[];
const NOW = new Date('2026-10-25T03:00:00Z').getTime();
const ctx: AgentContext = { connectionId: 'c1', userId: 'u', householdId: 'h1', role: 'member' };

beforeEach(() => {
	db = createDb(':memory:');
	migrate(db, { migrationsFolder: './drizzle' });
	deletedFiles = [];
	db.insert(users).values({ id: 'u', username: 'u', passwordHash: 'x', createdAt: 0 }).run();
	db.insert(households).values([
		{ id: 'h1', name: '自宅', createdAt: 0 },
		{ id: 'h2', name: '別の家', createdAt: 0 }
	]).run();
	db.insert(memberships).values({ id: 'm1', userId: 'u', householdId: 'h1', role: 'member', createdAt: 0 }).run();
});

/** 本物のクライアントで、HTTP を通さずにハンドラーへ繋ぐ。 */
async function connect() {
	const handler = createMcpHandler(() =>
		createMcpServer(db, ctx, () => NOW, async (p) => {
			deletedFiles.push(p);
		})
	);
	const client = new Client({ name: 'test', version: '1' });
	await client.connect(
		new StreamableHTTPClientTransport(new URL('http://test/mcp'), { fetch: (input, init) => handler.fetch(new Request(input, init)) })
	);
	return {
		tools: async () => (await client.listTools()).tools,
		call: async (name: string, args: Record<string, unknown> = {}) => {
			const r = await client.callTool({ name, arguments: args });
			const text = (r.content as { type: string; text: string }[])[0].text;
			return { isError: r.isError === true, text, data: r.isError ? null : JSON.parse(text) };
		}
	};
}

function seed(householdId = 'h1', name = 'ノートPC') {
	return createWarrantyEntry(db, householdId, {
		name,
		category: 'PC',
		manufacturer: 'Acme',
		modelNumber: 'X1',
		serialNumber: 'SN1',
		purchasedAt: new Date('2025-10-25').getTime(),
		purchasedFrom: null,
		price: 100000,
		warrantyMonths: 12,
		warrantyEndAtOverride: null,
		contactNote: null,
		memo: null
	});
}

describe('isRealDate', () => {
	it('実在しない日付を弾く', () => {
		expect(isRealDate('2026-02-28')).toBe(true);
		expect(isRealDate('2026-02-30')).toBe(false);
	});
});

describe('ツール一覧', () => {
	it('読み取りと削除は注釈で分かる', async () => {
		const tools = await (await connect()).tools();
		const hint = (n: string) => tools.find((t) => t.name === n)?.annotations;
		expect(hint('list_entries')?.readOnlyHint).toBe(true);
		expect(hint('delete_entry')?.destructiveHint).toBe(true);
		expect(hint('create_entry')?.readOnlyHint).toBe(false);
	});
});

describe('読み取り', () => {
	it('一覧は日付を YYYY-MM-DD で、残り日数を付けて返す', async () => {
		seed();
		const { data } = await (await connect()).call('list_entries');
		expect(data).toHaveLength(1);
		expect(data[0]).toMatchObject({ name: 'ノートPC', purchaseDate: '2025-10-25', warrantyEndDate: '2026-10-25', archived: false });
		expect(data[0]).toMatchObject({ daysUntilWarrantyEnd: 0, warrantyStatus: '本日' });
	});

	it('他の世帯の登録は見えない', async () => {
		const other = seed('h2');
		const mcp = await connect();
		expect((await mcp.call('list_entries')).data).toEqual([]);
		expect((await mcp.call('get_entry', { entryId: other.id })).isError).toBe(true);
		expect((await mcp.call('delete_entry', { entryId: other.id })).isError).toBe(true);
		expect(getWarrantyEntry(db, 'h2', other.id)).not.toBeNull();
	});

	it('詳細は添付画像の種類を返す', async () => {
		const e = seed();
		addAttachment(db, e.id, 'a.webp', 'image/webp');
		const { data } = await (await connect()).call('get_entry', { entryId: e.id });
		expect(data.attachments).toEqual([{ id: expect.any(String), mimeType: 'image/webp' }]);
	});
});

describe('追加', () => {
	it('保証期間から保証終了日を計算する', async () => {
		const { data } = await (await connect()).call('create_entry', { name: 'カメラ', purchaseDate: '2026-01-31', warrantyMonths: 6 });
		expect(data).toMatchObject({ name: 'カメラ', warrantyMonths: 6, warrantyEndDate: '2026-07-31' });
	});

	it('保証終了日の直接指定もできる', async () => {
		const { data } = await (await connect()).call('create_entry', { name: 'カメラ', purchaseDate: '2026-01-31', warrantyEndDate: '2029-01-31' });
		expect(data).toMatchObject({ warrantyMonths: null, warrantyEndDate: '2029-01-31' });
	});

	it('保証期間も保証終了日もない・両方ある・日付が不正なら失敗する', async () => {
		const mcp = await connect();
		expect((await mcp.call('create_entry', { name: 'a', purchaseDate: '2026-01-01' })).isError).toBe(true);
		expect((await mcp.call('create_entry', { name: 'a', purchaseDate: '2026-01-01', warrantyMonths: 1, warrantyEndDate: '2027-01-01' })).isError).toBe(true);
		expect((await mcp.call('create_entry', { name: 'a', purchaseDate: '2026-02-30', warrantyMonths: 1 })).isError).toBe(true);
	});
});

describe('変更', () => {
	it('渡した項目だけ変わり、月数で計算している登録は購入日に追従する', async () => {
		const e = seed();
		const { data } = await (await connect()).call('update_entry', { entryId: e.id, purchaseDate: '2026-01-10', memo: 'メモ' });
		expect(data).toMatchObject({ name: 'ノートPC', manufacturer: 'Acme', price: 100000, memo: 'メモ', warrantyMonths: 12, warrantyEndDate: '2027-01-10' });
	});

	it('保証終了日を直接指定すると月数は未設定になり、以後は購入日に追従しない', async () => {
		const e = seed();
		const mcp = await connect();
		await mcp.call('update_entry', { entryId: e.id, warrantyEndDate: '2028-03-01' });
		const { data } = await mcp.call('update_entry', { entryId: e.id, purchaseDate: '2026-01-10' });
		expect(data).toMatchObject({ warrantyMonths: null, warrantyEndDate: '2028-03-01' });
	});

	it('null で任意項目を消せる', async () => {
		const e = seed();
		const { data } = await (await connect()).call('update_entry', { entryId: e.id, manufacturer: null, price: null });
		expect(data).toMatchObject({ manufacturer: null, price: null });
	});
});

describe('アーカイブと削除', () => {
	it('アーカイブすると通常一覧から外れ、戻せる', async () => {
		const e = seed();
		const mcp = await connect();
		expect((await mcp.call('archive_entry', { entryId: e.id })).data.archived).toBe(true);
		expect((await mcp.call('list_entries')).data).toEqual([]);
		expect((await mcp.call('list_entries', { archived: true })).data).toHaveLength(1);
		expect((await mcp.call('unarchive_entry', { entryId: e.id })).data.archived).toBe(false);
	});

	it('削除すると添付画像のファイルも消す', async () => {
		const e = seed();
		addAttachment(db, e.id, 'a.webp', 'image/webp');
		const { data } = await (await connect()).call('delete_entry', { entryId: e.id });
		expect(data).toEqual({ deleted: e.id });
		expect(getWarrantyEntry(db, 'h1', e.id)).toBeNull();
		expect(deletedFiles).toEqual(['a.webp']);
	});
});
