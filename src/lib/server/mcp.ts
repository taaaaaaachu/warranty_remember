import { McpServer, type CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Db } from './db';
import type { WarrantyEntryRow } from './db/schema';
import type { AgentContext } from './agentConnections';
import {
	archiveWarrantyEntry,
	createWarrantyEntry,
	deleteWarrantyEntry,
	getWarrantyEntry,
	listAttachments,
	listWarrantyEntries,
	unarchiveWarrantyEntry,
	updateWarrantyEntry
} from './warranty';
import { deleteAttachmentFile } from './attachmentStorage';
import { isWarrantyEntryInputError, validateWarrantyEntryInput } from './inputValidation';
import { daysUntil } from '#lib/domain/warrantyEntry.js';
import { formatDaysUntil, localDateInput } from '#lib/format.js';

/**
 * エージェント向けの MCP サーバー(docs/adr/0004)。1リクエストごとに、認証済みの接続の
 * 世帯で作る。中身は warranty.ts を呼ぶだけで、入力は画面向け API と同じ検証を通す。
 */

const INSTRUCTIONS = `Warranty Remember は、ガジェットなどの保証書・保証終了日・購入情報を世帯単位で管理するアプリです。
この接続で操作できるのは1つの世帯の保証登録だけです。
- 保証登録(entry)は1回の購入に対応します。同じ製品を2台買ったら2件です。
- 保証終了日は「購入日 + 保証期間(月数)」で自動計算するか、保証終了日を直接指定します。どちらか一方は必須です。保証終了日を直接指定すると保証期間は未設定に戻ります。
- 日付は YYYY-MM-DD で渡し、YYYY-MM-DD で返します。金額は円の整数です。
- 保証が切れた・手放した登録は削除せずアーカイブ(archive_entry)すると、履歴として残り、いつでも戻せます。
- 添付画像(保証書・レシートの写真など)はこの接続では扱えません。get_entry で枚数と種類だけ分かります。`;

const id = z.string().min(1);
const date = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/)
	.describe('YYYY-MM-DD');
const optionalText = (description: string) => z.string().nullable().optional().describe(`${description}。null で消す`);

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const IDEMPOTENT = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

function ok(data: unknown): CallToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(data) }] };
}
function fail(message: string): CallToolResult {
	return { isError: true, content: [{ type: 'text', text: message }] };
}

/** 実在する日付か(2026-02-30 などを弾く)。画面と同じく new Date('YYYY-MM-DD') の値で保存する。 */
export function isRealDate(value: string): boolean {
	const d = new Date(value);
	return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const day = (ms: number | null) => (ms === null ? null : localDateInput(new Date(ms)));

function entryView(row: WarrantyEntryRow, now: number) {
	const days = daysUntil(now, row.warrantyEndAt);
	return {
		id: row.id,
		name: row.name,
		category: row.category,
		manufacturer: row.manufacturer,
		modelNumber: row.modelNumber,
		serialNumber: row.serialNumber,
		purchaseDate: day(row.purchasedAt),
		purchasedFrom: row.purchasedFrom,
		price: row.price,
		warrantyMonths: row.warrantyMonths,
		warrantyEndDate: day(row.warrantyEndAt),
		daysUntilWarrantyEnd: days,
		warrantyStatus: formatDaysUntil(days),
		contactNote: row.contactNote,
		memo: row.memo,
		archived: row.archivedAt !== null,
		archivedDate: day(row.archivedAt)
	};
}

const entryFields = {
	category: optionalText('カテゴリ(例: PC・家電)'),
	manufacturer: optionalText('メーカー'),
	modelNumber: optionalText('型番'),
	serialNumber: optionalText('シリアル番号'),
	purchasedFrom: optionalText('購入店'),
	price: z.number().int().nonnegative().nullable().optional().describe('金額(円)。null で消す'),
	warrantyMonths: z.number().int().positive().optional().describe('保証期間(月数)。購入日から保証終了日を自動計算する'),
	warrantyEndDate: date.optional().describe('保証終了日 YYYY-MM-DD。直接指定すると保証期間は未設定になる'),
	contactNote: optionalText('問い合わせ先メモ(メーカーのサポート窓口など)'),
	memo: optionalText('自由メモ')
};

type EntryFields = { [K in keyof typeof entryFields]?: z.infer<(typeof entryFields)[K]> };

export function createMcpServer(
	db: Db,
	ctx: AgentContext,
	clock: () => number = Date.now,
	deleteFile: (relativePath: string) => Promise<void> = deleteAttachmentFile
): McpServer {
	const { householdId } = ctx;
	const server = new McpServer({ name: 'warranty-remember', version: '1.0.0' }, { instructions: INSTRUCTIONS });

	const NO_ENTRY = '保証登録が見つかりません。';
	const BAD_DATE = '日付が不正です。実在する日付を YYYY-MM-DD で指定してください。';
	const BOTH_WARRANTY = 'warrantyMonths と warrantyEndDate はどちらか一方だけ指定してください。';

	const badDates = (...values: (string | undefined)[]) => values.some((v) => v !== undefined && !isRealDate(v));
	/** 入力は画面向け API と同じ検証を通す。その body に合わせる(保証終了日のキーは warrantyEndAt、購入日は purchasedAt)。 */
	const toBody = ({ warrantyEndDate, ...rest }: EntryFields) => ({ ...rest, warrantyEndAt: warrantyEndDate });

	// --- 読み取り ---

	server.registerTool(
		'list_entries',
		{
			title: '保証登録の一覧',
			description:
				'保証登録を返す。通常は保証終了日が近い順(切れたものも含む)。archived: true でアーカイブ済みを、アーカイブした新しい順に返す。',
			inputSchema: z.object({
				archived: z.boolean().optional().describe('true でアーカイブ済みの一覧'),
				category: z.string().optional().describe('このカテゴリだけ'),
				query: z.string().optional().describe('名前・メーカー・型番・シリアル番号の部分一致')
			}),
			annotations: READ
		},
		async ({ archived, category, query }) => {
			const now = clock();
			const rows = listWarrantyEntries(db, householdId, { archived: archived ?? false, category, query: query?.trim() || undefined });
			return ok(rows.map((r) => entryView(r, now)));
		}
	);

	server.registerTool(
		'get_entry',
		{
			title: '保証登録の詳細',
			description: '保証登録1件と、添付画像の枚数・種類を返す。',
			inputSchema: z.object({ entryId: id }),
			annotations: READ
		},
		async ({ entryId }) => {
			const row = getWarrantyEntry(db, householdId, entryId);
			if (!row) return fail(NO_ENTRY);
			const attachments = listAttachments(db, row.id).map((a) => ({ id: a.id, mimeType: a.mimeType }));
			return ok({ ...entryView(row, clock()), attachments });
		}
	);

	// --- 書き込み ---

	server.registerTool(
		'create_entry',
		{
			title: '保証登録を追加',
			description: '保証登録を追加する。warrantyMonths か warrantyEndDate のどちらか一方が必須。',
			inputSchema: z.object({
				name: z.string().trim().min(1).describe('ガジェット名'),
				purchaseDate: date.describe('購入日 YYYY-MM-DD'),
				...entryFields
			}),
			annotations: WRITE
		},
		async ({ name, purchaseDate, ...fields }) => {
			if (badDates(purchaseDate, fields.warrantyEndDate)) return fail(BAD_DATE);
			if (fields.warrantyMonths !== undefined && fields.warrantyEndDate !== undefined) return fail(BOTH_WARRANTY);
			const input = validateWarrantyEntryInput({ ...toBody(fields), name, purchasedAt: purchaseDate });
			if (isWarrantyEntryInputError(input)) return fail(input.message);
			return ok(entryView(createWarrantyEntry(db, householdId, input), clock()));
		}
	);

	server.registerTool(
		'update_entry',
		{
			title: '保証登録を変更',
			description:
				'保証登録を変更する。渡した項目だけ変わる。保証期間(月数)で計算している登録は、購入日を変えると保証終了日も計算し直す。',
			inputSchema: z.object({
				entryId: id,
				name: z.string().trim().min(1).optional(),
				purchaseDate: date.optional(),
				...entryFields
			}),
			annotations: IDEMPOTENT
		},
		async ({ entryId, name, purchaseDate, ...fields }) => {
			if (badDates(purchaseDate, fields.warrantyEndDate)) return fail(BAD_DATE);
			if (fields.warrantyMonths !== undefined && fields.warrantyEndDate !== undefined) return fail(BOTH_WARRANTY);
			const row = getWarrantyEntry(db, householdId, entryId);
			if (!row) return fail(NO_ENTRY);
			// 保証終了日は「月数」か「直接指定」のどちらかで持つ。指定がなければ今の持ち方を引き継ぐ。
			const warranty =
				fields.warrantyEndDate !== undefined
					? { warrantyMonths: null, warrantyEndAt: fields.warrantyEndDate }
					: fields.warrantyMonths !== undefined
						? { warrantyMonths: fields.warrantyMonths, warrantyEndAt: null }
						: row.warrantyMonths !== null
							? { warrantyMonths: row.warrantyMonths, warrantyEndAt: null }
							: { warrantyMonths: null, warrantyEndAt: row.warrantyEndAt };
			const patch = Object.fromEntries(Object.entries(toBody(fields)).filter(([, v]) => v !== undefined));
			const input = validateWarrantyEntryInput({
				...row,
				...patch,
				...warranty,
				name: name ?? row.name,
				purchasedAt: purchaseDate ?? row.purchasedAt
			});
			if (isWarrantyEntryInputError(input)) return fail(input.message);
			if (!updateWarrantyEntry(db, householdId, entryId, input)) return fail(NO_ENTRY);
			return ok(entryView(getWarrantyEntry(db, householdId, entryId)!, clock()));
		}
	);

	server.registerTool(
		'archive_entry',
		{
			title: 'アーカイブ',
			description: '保証が切れた・手放した保証登録を通常の一覧から外し、履歴に移す。unarchive_entry で戻せる。',
			inputSchema: z.object({ entryId: id }),
			annotations: IDEMPOTENT
		},
		async ({ entryId }) => {
			if (!getWarrantyEntry(db, householdId, entryId)) return fail(NO_ENTRY);
			archiveWarrantyEntry(db, householdId, entryId);
			return ok(entryView(getWarrantyEntry(db, householdId, entryId)!, clock()));
		}
	);

	server.registerTool(
		'unarchive_entry',
		{
			title: 'アーカイブから戻す',
			description: 'アーカイブ済みの保証登録を通常の一覧へ戻す。',
			inputSchema: z.object({ entryId: id }),
			annotations: IDEMPOTENT
		},
		async ({ entryId }) => {
			if (!getWarrantyEntry(db, householdId, entryId)) return fail(NO_ENTRY);
			unarchiveWarrantyEntry(db, householdId, entryId);
			return ok(entryView(getWarrantyEntry(db, householdId, entryId)!, clock()));
		}
	);

	server.registerTool(
		'delete_entry',
		{
			title: '保証登録を削除',
			description: '保証登録と添付画像をすべて削除する。元に戻せない。残しておくなら archive_entry を使う。',
			inputSchema: z.object({ entryId: id }),
			annotations: DESTRUCTIVE
		},
		async ({ entryId }) => {
			if (!getWarrantyEntry(db, householdId, entryId)) return fail(NO_ENTRY);
			const files = deleteWarrantyEntry(db, householdId, entryId);
			await Promise.all(files.map((f) => deleteFile(f.filePath)));
			return ok({ deleted: entryId });
		}
	);

	return server;
}
