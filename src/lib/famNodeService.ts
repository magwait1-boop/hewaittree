/**
 * Service layer for persisting family tree nodes to Supabase.
 * Handles snake_case (DB) ↔ camelCase (app) conversion.
 */

import { withNameConfirmation } from './nameConfirmation';
import { createClient } from '@/lib/supabase/client';
import type { Person } from '@/lib/familyData';

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Convert empty string to null; otherwise return the value as-is. */
function emptyToNull(val: string | undefined | null): string | null {
  if (val === undefined || val === null || val.trim() === '') return null;
  return val;
}

/** Parse a float, returning null if the result is NaN or the input is empty. */
function parseFloatOrNull(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = parseFloat(String(val));
  return isNaN(n) ? null : n;
}

/** Parse a float, returning 0 if the result is NaN or the input is empty. */
function parseFloatOrZero(val: unknown): number {
  if (val === undefined || val === null || val === '') return 0;
  const n = parseFloat(String(val));
  return isNaN(n) ? 0 : n;
}

// ── Converters ────────────────────────────────────────────────────────────────

function toRow(p: Person): Record<string, unknown> {
  return {
    id: p.id,
    name: p.name,
    // NOT NULL columns — use empty string fallback instead of null
    gender: p.gender ?? '',
    mother_name: emptyToNull(p.motherName),
    father_id: p.fatherId || '',
    father_name: emptyToNull(p.fatherName),
    branch: p.branch ?? '',
    // Date columns must be null, not empty string, to avoid Postgres type errors
    birth_date: emptyToNull(p.birthDate),
    death_date: emptyToNull(p.deathDate),
    leaf_color: emptyToNull(p.leafColor),
    edge_color: emptyToNull(p.edgeColor),
    edge_width: parseFloatOrNull(p.edgeWidth),
    // Numeric fields — ensure proper float/number types
    node_scale: parseFloatOrNull(p.nodeScale),
    manual_x: parseFloatOrZero(p.manualX),
    manual_y: parseFloatOrZero(p.manualY),
    notes: emptyToNull(p.notes),
    card_bg_color: emptyToNull(p.cardBgColor),
    card_text_color: emptyToNull(p.cardTextColor),
    card_width: parseFloatOrNull(p.cardWidth),
    card_height: parseFloatOrNull(p.cardHeight),
    card_font_size: parseFloatOrNull(p.cardFontSize),
    card_border_color: emptyToNull(p.cardBorderColor),
    card_border_width: parseFloatOrNull(p.cardBorderWidth),
    card_border_radius: parseFloatOrNull(p.cardBorderRadius),
    updated_at: new Date().toISOString(),
  };
}

function fromRow(row: Record<string, unknown>): Person {
  return {
    id: row.id as string,
    approvedPhotoPath: typeof row.approved_photo_path === "string" && /^\/approved-portraits\/[a-z0-9_-]+\.(?:webp|png|jpe?g)$/i.test(row.approved_photo_path) ? row.approved_photo_path : undefined,
    name: row.name as string,
    gender: (row.gender as Person['gender']) || '',
    motherName: (row.mother_name as string) ?? undefined,
    fatherId: (row.father_id as string) ?? '',
    fatherName: (row.father_name as string) ?? undefined,
    branch: (row.branch as string) ?? '',
    birthDate: (row.birth_date as string) ?? undefined,
    deathDate: (row.death_date as string) ?? undefined,
    leafColor: (row.leaf_color as string) ?? undefined,
    edgeColor: (row.edge_color as string) ?? undefined,
    edgeWidth: row.edge_width != null ? Number(row.edge_width) : undefined,
    nodeScale: row.node_scale != null ? Number(row.node_scale) : undefined,
    manualX: parseFloatOrZero(row.manual_x),
    manualY: parseFloatOrZero(row.manual_y),
    notes: (row.notes as string) ?? undefined,
    cardBgColor: (row.card_bg_color as string) ?? undefined,
    cardTextColor: (row.card_text_color as string) ?? undefined,
    cardWidth: row.card_width != null ? Number(row.card_width) : undefined,
    cardHeight: row.card_height != null ? Number(row.card_height) : undefined,
    cardFontSize: row.card_font_size != null ? Number(row.card_font_size) : undefined,
    cardBorderColor: (row.card_border_color as string) ?? undefined,
    cardBorderWidth: row.card_border_width != null ? Number(row.card_border_width) : undefined,
    cardBorderRadius: row.card_border_radius != null ? Number(row.card_border_radius) : undefined,
  };
}

/** Public export of fromRow for use in Realtime subscription handlers. */
export { fromRow as fromRowPublic };

// ── API ───────────────────────────────────────────────────────────────────────

const PAGE_SIZE = 1000; // Supabase/PostgREST default max per request

// ── Settings Service ──────────────────────────────────────────────────────────

const SETTINGS_KEY = 'fam_tree_settings';

/**
 * Fetch app settings from Supabase. Returns null on error or if not found.
 */
export async function fetchSettings(): Promise<Record<string, unknown> | null> {
  const supabase = createClient();
  try {
    const { data, error } = await supabase
      .from('tree_display_settings')
      .select('value')
      .eq('key', SETTINGS_KEY)
      .maybeSingle();

    if (error) {
      console.error('[famNodeService] fetchSettings error:', error.message);
      return null;
    }
    if (!data) return null;
    return data.value as Record<string, unknown>;
  } catch (err: unknown) {
    console.error('[famNodeService] fetchSettings exception:', err);
    return null;
  }
}

/**
 * Save app settings to Supabase (upsert by key).
 */
export async function saveSettings(settings: Record<string, unknown>): Promise<boolean> {
  const supabase = createClient();
  try {
    const { error } = await supabase
      .from('app_settings')
      .upsert(
        { key: SETTINGS_KEY, value: settings, updated_at: new Date().toISOString() },
        { onConflict: 'key' }
      );

    if (error) {
      console.error('[famNodeService] saveSettings error:', error.message);
      return false;
    }
    return true;
  } catch (err: unknown) {
    console.error('[famNodeService] saveSettings exception:', err);
    return false;
  }
}

/**
 * Fetch ALL persons from Supabase using paginated range queries.
 * Bypasses the default 1,000-row PostgREST limit by looping with .range(start, end).
 * Returns null on error.
 */
export async function fetchAllPersons(): Promise<Person[] | null> {
  const supabase = createClient();
  const allRows: Person[] = [];
  let start = 0;

  try {
    while (true) {
      const end = start + PAGE_SIZE - 1;
      const { data, error } = await supabase
        .from('tree_directory')
        .select('*')
        .order('manual_y', { ascending: true })
        // Cards in the same generation often share Y coordinates. A unique
        // tie-breaker keeps their order stable across all paginated requests.
        .order('id', { ascending: true })
        .range(start, end);

      if (error) {
        console.error('[famNodeService] fetchAllPersons error:', error.message);
        return null;
      }

      if (!data || data.length === 0) break;

      allRows.push(...(data as Record<string, unknown>[]).map(fromRow));

      // If we received fewer rows than PAGE_SIZE, we've reached the end
      if (data.length < PAGE_SIZE) break;

      start += PAGE_SIZE;
    }

    console.log(`[famNodeService] fetchAllPersons: loaded ${allRows.length} rows total`);
    return allRows;
  } catch (err: unknown) {
    console.error('[famNodeService] fetchAllPersons exception:', err);
    return null;
  }
}

export async function writePerson(
  kind: 'add' | 'edit' | 'delete',
  target: string,
  person: Person | null
) {
  return withNameConfirmation((confirm_name) =>
    createClient().rpc('tree_write', { kind, target, person, confirm_name })
  );
}

export async function importPersons(
  persons: Person[],
  fullSnapshot = true,
  confirmedIds: string[] = []
) {
  try {
    const { data, error } = await createClient().rpc('tree_import', {
      payload: persons.map(toRow),
      full_snapshot: fullSnapshot,
      confirmed_ids: confirmedIds,
    });
    if (error || !data) return { outcome: 'unconfirmed', inserted: 0, matches: undefined };
    return data as { outcome: string; inserted: number; matches?: string[] };
  } catch {
    return { outcome: 'unconfirmed', inserted: 0, matches: undefined };
  }
}

export async function updateStyle(
  target: string,
  style: Pick<Partial<Person>, 'manualX' | 'manualY' | 'edgeColor' | 'edgeWidth'>
) {
  const { error } = await createClient().rpc('tree_style', { target, style });
  return !error;
}
