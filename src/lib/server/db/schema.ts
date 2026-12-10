import { sqliteTable, text, integer, index, unique, blob } from 'drizzle-orm/sqlite-core';

import type { InstanceRole, HouseholdRole } from '#lib/rbac.js';
export type { InstanceRole, HouseholdRole };

/**
 * 会員ユーザー。ログインIDはユーザー名。
 * パスワードとパスキーのどちらか一方は必ず持つ(アプリ側で保証。docs/adr/0002)。
 */
export const users = sqliteTable('users', {
	id: text('id').primaryKey(),
	username: text('username').notNull().unique(),
	/** null = パスワードなし(パスキーのみのユーザー)。 */
	passwordHash: text('password_hash'),
	/** 管理者リセット後、次回ログインでのパスワード変更を要求する。 */
	mustChangePassword: integer('must_change_password', { mode: 'boolean' }).notNull().default(false),
	/** インスタンス全体のロール。ブートストラップした最初の1人が super_admin。 */
	instanceRole: text('instance_role').notNull().$type<InstanceRole>().default('user'),
	createdAt: integer('created_at').notNull()
});

/** セッション。id はセッショントークンの SHA-256 ハッシュ(平文はDBに残さない)。 */
export const sessions = sqliteTable('sessions', {
	id: text('id').primaryKey(),
	userId: text('user_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' }),
	expiresAt: integer('expires_at').notNull(),
	/** 最後に本人確認(ログイン・再認証)した日時。認証情報の変更に直近の確認を求める。 */
	verifiedAt: integer('verified_at')
});

/** パスキー(WebAuthn 認証情報)。id はクレデンシャルID(base64url)。 */
export const passkeys = sqliteTable(
	'passkeys',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		publicKey: blob('public_key', { mode: 'buffer' }).notNull(),
		counter: integer('counter').notNull(),
		/** AuthenticatorTransport の JSON 配列。 */
		transports: text('transports'),
		name: text('name').notNull(),
		createdAt: integer('created_at').notNull(),
		lastUsedAt: integer('last_used_at')
	},
	(t) => [index('passkeys_user_idx').on(t.userId)]
);

/**
 * リセットリンク(docs/adr/0003)。id はトークンの SHA-256 ハッシュ(平文はDBに残さない)。
 * 1人につき1本(user_id UNIQUE)。使う・取り消すと行を消す。
 */
export const resetLinks = sqliteTable('reset_links', {
	id: text('id').primaryKey(),
	/** 対象ユーザー。削除されたらリンクも消える。 */
	userId: text('user_id')
		.notNull()
		.unique()
		.references(() => users.id, { onDelete: 'cascade' }),
	/** 発行したインスタンス管理者。削除されてもリンクは有効のまま。 */
	createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
	createdAt: integer('created_at').notNull(),
	expiresAt: integer('expires_at').notNull()
});

/** パスワード検証の一時的な試行制限。値そのものは保存せず、目的別ハッシュを id に使う。 */
export const authAttempts = sqliteTable(
	'auth_attempts',
	{
		id: text('id').primaryKey(),
		scope: text('scope').notNull().$type<'user' | 'ip'>(),
		failedCount: integer('failed_count').notNull(),
		windowStartedAt: integer('window_started_at').notNull(),
		blockedUntil: integer('blocked_until'),
		updatedAt: integer('updated_at').notNull()
	},
	(t) => [index('auth_attempts_scope_updated_idx').on(t.scope, t.updatedAt)]
);

/** 世帯。保証登録データを共有する単位。 */
export const households = sqliteTable('households', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	createdAt: integer('created_at').notNull()
});

/** 所属。ユーザーと世帯の多対多。世帯内ロールを持つ。 */
export const memberships = sqliteTable(
	'memberships',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		householdId: text('household_id')
			.notNull()
			.references(() => households.id, { onDelete: 'cascade' }),
		role: text('role').notNull().$type<HouseholdRole>().default('member'),
		createdAt: integer('created_at').notNull()
	},
	(t) => [
		unique('memberships_user_household_uq').on(t.userId, t.householdId),
		index('memberships_user_idx').on(t.userId),
		index('memberships_household_idx').on(t.householdId)
	]
);

/**
 * エージェント接続(docs/adr/0004)。所属に結びつくので、脱退・除名・ユーザー削除で一緒に消える。
 * トークンは SHA-256 ハッシュで持つ。手動発行はアクセストークンだけ(期限なし)、
 * OAuth はアクセス(1時間)とリフレッシュを持ち、リフレッシュのたびに両方入れ替える。
 */
export const agentConnections = sqliteTable(
	'agent_connections',
	{
		id: text('id').primaryKey(),
		membershipId: text('membership_id')
			.notNull()
			.references(() => memberships.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		/** OAuth で作った接続のクライアント(CIMD の URL か DCR の id)。手動発行なら null。 */
		clientId: text('client_id'),
		accessHash: text('access_hash').notNull().unique(),
		/** null = 期限なし(手動発行)。 */
		accessExpiresAt: integer('access_expires_at'),
		refreshHash: text('refresh_hash').unique(),
		/** 1つ前のリフレッシュトークン。再び使われたら漏えいとみなして接続を消す。 */
		previousRefreshHash: text('previous_refresh_hash'),
		createdAt: integer('created_at').notNull(),
		lastUsedAt: integer('last_used_at').notNull()
	},
	(t) => [index('agent_connections_membership_idx').on(t.membershipId)]
);

/**
 * Dynamic Client Registration(RFC 7591)で登録された OAuth クライアント(docs/adr/0004)。
 * CIMD のクライアントは URL が client_id なのでここには入らない。すべて公開クライアント。
 */
export const oauthClients = sqliteTable('oauth_clients', {
	id: text('id').primaryKey(),
	clientName: text('client_name'),
	/** 登録された戻り先(JSON 配列)。 */
	redirectUris: text('redirect_uris').notNull(),
	createdAt: integer('created_at').notNull()
});

/** owner交代の保留申請。世帯ごとに保留は1件だけ。 */
export const ownershipTransfers = sqliteTable(
	'ownership_transfers',
	{
		id: text('id').primaryKey(),
		householdId: text('household_id')
			.notNull()
			.references(() => households.id, { onDelete: 'cascade' }),
		currentOwnerId: text('current_owner_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		candidateUserId: text('candidate_user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		createdAt: integer('created_at').notNull()
	},
	(t) => [
		unique('ownership_transfers_household_uq').on(t.householdId),
		index('ownership_transfers_candidate_idx').on(t.candidateUserId)
	]
);

/** 招待コード。特定の世帯へメンバーを招く。単回使用。 */
export const invites = sqliteTable(
	'invites',
	{
		id: text('id').primaryKey(),
		code: text('code').notNull().unique(),
		/** 招く先の世帯。 */
		householdId: text('household_id')
			.notNull()
			.references(() => households.id, { onDelete: 'cascade' }),
		/** 発行者。削除されたら SET NULL(履歴は残す)。 */
		createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
		createdAt: integer('created_at').notNull(),
		/** 有効期限(epoch ミリ秒)。null なら無期限。 */
		expiresAt: integer('expires_at'),
		/** 使用者。未使用なら null。 */
		usedBy: text('used_by').references(() => users.id, { onDelete: 'set null' }),
		usedAt: integer('used_at'),
		/** 無効化日時。null なら未無効化。 */
		revokedAt: integer('revoked_at')
	},
	(t) => [index('invites_household_idx').on(t.householdId)]
);

/** 保証登録。1回の購入=1件。世帯が所有する。 */
export const warrantyEntries = sqliteTable(
	'warranty_entries',
	{
		id: text('id').primaryKey(),
		householdId: text('household_id')
			.notNull()
			.references(() => households.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		category: text('category'),
		manufacturer: text('manufacturer'),
		modelNumber: text('model_number'),
		serialNumber: text('serial_number'),
		purchasedAt: integer('purchased_at').notNull(),
		purchasedFrom: text('purchased_from'),
		price: integer('price'),
		/** 保証終了日から自動計算するための入力補助値。手動上書き後は null に戻す。 */
		warrantyMonths: integer('warranty_months'),
		/** 保証終了日。自動計算 or 手動上書きのいずれかで必ず1つの値を持つ。 */
		warrantyEndAt: integer('warranty_end_at').notNull(),
		contactNote: text('contact_note'),
		memo: text('memo'),
		/** アーカイブ日時。null なら通常一覧に表示する。 */
		archivedAt: integer('archived_at'),
		createdAt: integer('created_at').notNull(),
		updatedAt: integer('updated_at').notNull()
	},
	(t) => [
		index('warranty_entries_household_idx').on(t.householdId),
		index('warranty_entries_household_end_idx').on(t.householdId, t.warrantyEndAt)
	]
);

/** 保証登録に添付する画像。ファイル実体はローカルファイルシステム、DBにはパスのみ。 */
export const attachments = sqliteTable(
	'attachments',
	{
		id: text('id').primaryKey(),
		entryId: text('entry_id')
			.notNull()
			.references(() => warrantyEntries.id, { onDelete: 'cascade' }),
		/** UPLOAD_DIR からの相対パス。 */
		filePath: text('file_path').notNull(),
		mimeType: text('mime_type').notNull(),
		position: integer('position').notNull(),
		createdAt: integer('created_at').notNull()
	},
	(t) => [index('attachments_entry_idx').on(t.entryId)]
);

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type PasskeyRow = typeof passkeys.$inferSelect;
export type AuthAttemptRow = typeof authAttempts.$inferSelect;
export type HouseholdRow = typeof households.$inferSelect;
export type MembershipRow = typeof memberships.$inferSelect;
export type OwnershipTransferRow = typeof ownershipTransfers.$inferSelect;
export type InviteRow = typeof invites.$inferSelect;
export type WarrantyEntryRow = typeof warrantyEntries.$inferSelect;
export type AttachmentRow = typeof attachments.$inferSelect;
export type AgentConnectionRow = typeof agentConnections.$inferSelect;
