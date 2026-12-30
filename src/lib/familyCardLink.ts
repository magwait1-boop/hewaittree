import type { Person } from './familyData';
import { personHash } from './heritage';

export function familyCardQrUrl(
  person: Pick<Person, 'id' | 'name'>,
  siteUrl: string,
): string | null {
  // Callers must use the visitor projection, where redactions have this label.
  if (!person.id.trim() || !person.name.trim() || person.name.trim() === 'خاص') return null;
  const site = new URL(siteUrl);
  if (site.protocol !== 'https:' && !(site.protocol === 'http:' && site.hostname === '127.0.0.1')) {
    return null;
  }
  const destination = new URL('/tree', site.origin);
  destination.hash = personHash(person.id);
  return destination.href;
}
