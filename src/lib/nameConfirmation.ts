type WriteReply = { error: { code?: string; message?: string } | null };
type WriteResult = true | false | 'cancelled' | 'admin_required';

// Only a server-reported name match can cause a retry. Never retry a network
// failure or use the confirmation to bypass a duplicate ID or lineage check.
export async function withNameConfirmation(
  write: (confirmed: boolean) => PromiseLike<WriteReply>,
  confirm: (message: string) => boolean = (message) => window.confirm(message)
): Promise<WriteResult> {
  const { error } = await write(false);
  if (!error) return true;
  if (error.code === 'PT403' && error.message === 'tree_admin_required') return 'admin_required';
  if (error.code !== 'PT409' || error.message !== 'tree_name_match') return false;
  if (
    !confirm(
      'يوجد شخص آخر بالاسم نفسه ومعرّف الأب نفسه. هل تؤكد حفظ هذا الشخص بمعرّف مستقل مع الإبقاء على السجل الآخر؟'
    )
  )
    return 'cancelled';
  const retry = await write(true);
  return !retry.error;
}

export function confirmImportNames(
  people: { id: string; name: string; fatherId: string }[],
  matches: string[],
  confirm: (message: string) => boolean = (message) => window.confirm(message)
) {
  const ids = new Set(matches);
  const rows = people.filter((p) => ids.has(p.id));
  if (!rows.length || rows.length !== ids.size) return false;
  // Show every affected record before retrying the single atomic import.
  for (let i = 0; i < rows.length; i += 6) {
    const group = rows.slice(i, i + 6);
    const lines = group.map((p) => [p.name, p.id, 'الأب', p.fatherId].join(' · ')).join('\n');
    if (
      !confirm(
        `تطابق الاسم ومعرّف الأب مع سجل آخر. مراجعة ${i + 1} إلى ${i + group.length} من ${rows.length}\n${lines}\nهل تؤكد أن هذه السجلات لأشخاص مستقلين؟ إلغاء أي مجموعة يوقف استيراد الملف كله.`
      )
    )
      return false;
  }
  return true;
}
