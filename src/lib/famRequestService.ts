/**
 * Service layer for persisting pending requests to Supabase fam_requests table.
 */

import { withNameConfirmation } from './nameConfirmation';
import { createClient } from '@/lib/supabase/client';
import type { PendingRequest } from '@/lib/familyData';

function fromRow(row: Record<string, unknown>): PendingRequest {
  return {
    reqId: row.req_id as string,
    type: row.type as 'add' | 'edit' | 'delete',
    data: row.data as PendingRequest['data'],
    targetId: (row.target_id as string) ?? undefined,
    by: row.by_user as string,
    createdAt: row.created_at as string,
  };
}

/** Fetch all pending requests from Supabase. */
export async function fetchPendingRequests(): Promise<PendingRequest[]> {
  const supabase = createClient();
  try {
    const { data, error } = await supabase
      .from('fam_requests')
      .select('*')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });

    if (error) {
      console.error('[famRequestService] fetchPendingRequests error:', error.message, error.code);
      return [];
    }
    return (data as Record<string, unknown>[]).map(fromRow);
  } catch (err) {
    console.error('[famRequestService] fetchPendingRequests exception:', err);
    return [];
  }
}

export async function insertRequest(req: PendingRequest) {
  const { error } = await createClient().rpc('tree_submit', {
    kind: req.type,
    target: req.targetId ?? req.data?.id,
    person: req.data ?? null,
  });
  return !error;
}

export async function updateRequestStatus(request_id: string, decision: 'approved' | 'rejected') {
  return withNameConfirmation((confirm_name) =>
    createClient().rpc('tree_review', { request_id, decision, confirm_name })
  );
}
