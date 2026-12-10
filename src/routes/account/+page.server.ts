import { redirect } from '@sveltejs/kit';
import { db } from '#lib/server/db/index.js';
import { listHouseholdInvites, listHouseholdMembers, listPendingOwnershipTransfers, listHouseholdSummaries } from '#lib/server/households.js';
import { getCredentialSummary } from '#lib/server/credentials.js';
import { listAgentConnections } from '#lib/server/agentConnections.js';
import { mcpResource } from '#lib/server/origin.js';
import { canManageInvites, canManageMembers } from '#lib/rbac.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	if (!locals.user) throw redirect(303, '/login');
	const active = locals.activeHousehold;
	const canManageInvitesForActive = active ? canManageInvites(active.role) : false;
	const canManageMembersForActive = active ? canManageMembers(active.role) : false;
	return {
		credentials: getCredentialSummary(db, locals.user.id),
		canManageInvites: canManageInvitesForActive,
		canManageMembers: canManageMembersForActive,
		invites: canManageInvitesForActive && active ? listHouseholdInvites(db, active.id) : [],
		members: canManageInvitesForActive && active ? listHouseholdMembers(db, active.id) : [],
		pendingTransfers: listPendingOwnershipTransfers(db, locals.user.id),
		// 仮パスワードのままでは接続を使えないので一覧も出さない。
		agentConnections: locals.user.mustChangePassword ? [] : listAgentConnections(db, locals.user.id),
		mcpUrl: mcpResource(url),
		adminHouseholds: locals.user.instanceRole === 'super_admin' ? listHouseholdSummaries(db) : []
	};
};
