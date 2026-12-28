'use client';
import React, { useState, useRef, useEffect } from 'react';
import { createClient } from '@/lib/supabase/client';
import { parseTreeFile } from '@/lib/treeFiles';
import { toast } from 'sonner';
import type { Person } from '@/lib/familyData';
import { useFamilySession } from '@/contexts/FamilySessionContext';

interface Props {
  onReset: () => void;
  onImport?: (data: Person[], merge: boolean) => void;
  onExportCSV?: () => void;
  onExportJSON?: () => void;
  isAdmin?: boolean;
}

export default function DataManagementPanel({ onReset, onImport, onExportCSV, onExportJSON, isAdmin }: Props) {
  const { permissions, signOut } = useFamilySession();
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => { setIsMounted(true); }, []);
  const [backupSize, setBackupSize] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const checkBackup = () => {
    const backup = localStorage.getItem('fam_nodes_backup');
    if (backup) {
      const kb = (new Blob([backup]).size / 1024).toFixed(1);
      setBackupSize(`${kb} KB`);
    } else {
      setBackupSize('لا توجد نسخة احتياطية');
    }
  };

  const clearBackup = () => {
    if (window.confirm('هل تريد حذف النسخة الاحتياطية المحلية؟ ستُحمَّل البيانات من قاعدة البيانات عند التحميل التالي.')) {
      localStorage.removeItem('fam_nodes_backup');
      setBackupSize(null);
      toast.success('تم حذف النسخة الاحتياطية المحلية');
    }
  };

  const clearRequests = () => {
    if (!permissions.can_moderate) return;
    if (window.confirm('هل تريد حذف جميع الطلبات المعلقة المحلية؟')) {
      localStorage.removeItem('fam_requests');
      toast.success('تم حذف الطلبات المحلية');
    }
  };

  const clearSession = () => {
    signOut();
    toast.success('تم تسجيل الخروج من الجلسة');
  };

  const recordFailure = async (reason: 'file_size' | 'file_format') => {
    const { error } = await createClient().rpc('tree_file_rejected', { reason });
    if (error) toast.warning('لم يمكن تسجيل سبب الرفض في سجل الاستيراد');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value='';
    if (!file || !onImport || !isAdmin) return;
    if (!/\.(csv|json|txt)$/i.test(file.name) || file.size>32*1024*1024) {
      void recordFailure(file.size > 32*1024*1024 ? 'file_size' : 'file_format');
      toast.error('اختر ملف شجرة نصيًا لا يتجاوز 32 ميجابايت'); return;
    }
    void file.arrayBuffer().then(bytes=>{
      const data=parseTreeFile(new TextDecoder('utf-8',{fatal:true}).decode(bytes),/\.json$/i.test(file.name));
      if(window.confirm('فحص '+data.length+' سجلًا وإضافة المعرّفات الجديدة فقط دون استبدال الموجود؟')) onImport(data,false);
    }).catch(()=>{
      void recordFailure('file_format');
      toast.error('ملف غير صالح. تحقق من الحقول والمعرّفات وسلسلة الآباء.');
    });
  };

  const storageItems = [
    { key: 'fam_nodes_backup', label: 'بيانات الشجرة (نسخة محلية مؤقتة)', icon: '🌳' },
    { key: 'fam_settings', label: 'إعدادات التطبيق', icon: '⚙️' },
    { key: 'fam_requests', label: 'الطلبات المعلقة', icon: '🔔' },
    { key: 'fam_current_user', label: 'جلسة المستخدم الحالية', icon: '👤' },
  ];

  return (
    <div className="space-y-5 animate-fade-in">
      <div>
        <h2 className="text-lg font-black text-foreground mb-1">إدارة البيانات</h2>
        <p className="text-sm text-muted-foreground">
          التخزين المحلي، النسخ الاحتياطي، الاستيراد والتصدير، وإعادة الضبط
        </p>
      </div>

      {/* Supabase Sync Status */}
      <div className="settings-section" style={{ borderColor: 'rgba(16,185,129,0.3)', background: 'rgba(16,185,129,0.05)' }}>
        <span className="settings-label" style={{ color: 'var(--primary)' }}>🗄 قاعدة البيانات المركزية</span>
        <div className="space-y-2 mt-2">
          <div className="info-row">
            <span className="info-label">المزود</span>
            <span className="info-value text-xs font-mono text-primary">Supabase (PostgreSQL)</span>
          </div>
          <div className="info-row">
            <span className="info-label">الجدول</span>
            <span className="info-value text-xs font-mono">fam_nodes</span>
          </div>
          <div className="info-row">
            <span className="info-label">المزامنة</span>
            <span className="info-value text-xs text-green-400 font-semibold">وفق صلاحيات الحساب</span>
          </div>
        </div>
      </div>

      {/* Import / Export — Admin only */}
      {isAdmin && (
        <div className="settings-section">
          <span className="settings-label">📂 استيراد وتصدير البيانات</span>
          <p className="text-xs text-muted-foreground mb-3">
            استيراد ملف CSV أو JSON كشجرة كاملة لإضافة السجلات الجديدة فقط دون تغيير الموجود، أو تصدير نسخة احتياطية
          </p>
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => fileInputRef.current?.click()}
              className="btn-base justify-center text-sm"
            >
              📂 استيراد CSV / JSON
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.txt,.json"
              className="hidden"
              onChange={handleFileChange}
            />
            <button onClick={onExportCSV} className="btn-base justify-center text-sm">
              📎 تصدير CSV
            </button>
            <button onClick={onExportJSON} className="btn-base justify-center text-sm col-span-2 sm:col-span-1">
              📄 تصدير JSON
            </button>
          </div>
        </div>
      )}

      {/* Storage Status */}
      <div className="settings-section">
        <span className="settings-label">التخزين المحلي (ذاكرة تخزين مؤقت)</span>
        <div className="space-y-2 mt-2">
          {storageItems.map(item => {
            const value = isMounted ? localStorage.getItem(item.key) : null;
            const hasData = value !== null;
            const size = hasData ? `${(new Blob([value!]).size / 1024).toFixed(1)} KB` : null;
            return (
              <div key={`storage-${item.key}`} className="info-row">
                <div className="flex items-center gap-2">
                  <span className="text-base">{item.icon}</span>
                  <div>
                    <span className="info-label text-xs">{item.label}</span>
                    <span className="block font-mono text-xs text-muted-foreground/60">{item.key}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {hasData ? (
                    <>
                      <span className="text-xs text-primary font-semibold">{size}</span>
                      <span className="w-2 h-2 rounded-full bg-primary" />
                    </>
                  ) : (
                    <span className="text-xs text-muted-foreground">فارغ</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Backup Actions */}
      <div className="settings-section">
        <span className="settings-label">إجراءات التخزين المحلي</span>
        <div className="grid grid-cols-2 gap-3 mt-3">
          <button onClick={checkBackup} className="btn-base justify-center text-sm">
            🔍 فحص النسخة المحلية
          </button>
          <button onClick={clearBackup} className="btn-base btn-danger justify-center text-sm">
            🗑 حذف النسخة المحلية
          </button>
          {permissions.can_moderate && <button onClick={clearRequests} className="btn-base justify-center text-sm">
            🗂 مسح الطلبات المعلقة
          </button>}
          <button onClick={clearSession} className="btn-base justify-center text-sm">
            🚪 إنهاء الجلسة الحالية
          </button>
        </div>
        {backupSize && (
          <div className="mt-3 glass rounded-lg p-3 text-sm text-foreground/80">
            حجم النسخة المحلية: <span className="font-bold text-primary">{backupSize}</span>
          </div>
        )}
      </div>

      {/* Data Source Info */}
      <div className="settings-section">
        <span className="settings-label">مصدر البيانات</span>
        <div className="space-y-3 mt-2">
          <div className="info-row">
            <span className="info-label">المصدر الأساسي</span>
            <span className="info-value text-xs font-mono text-primary">Supabase — جدول fam_nodes</span>
          </div>
          <div className="info-row">
            <span className="info-label">عند انقطاع الاتصال</span>
            <span className="info-value text-xs">لا تُعرض نسخة محلية من سجلات الأسرة</span>
          </div>
          <div className="info-row">
            <span className="info-label">الطلبات المعلقة</span>
            <span className="info-value text-xs font-mono text-primary">Supabase — جدول fam_requests</span>
          </div>
        </div>
      </div>

      {/* Danger Zone */}
      {permissions.can_style && <div className="settings-section" style={{ borderColor: 'rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.05)' }}>
        <span className="settings-label" style={{ color: 'var(--danger)' }}>منطقة الخطر</span>
        <p className="text-xs text-muted-foreground mb-3">
          هذه الإجراءات لا يمكن التراجع عنها — تأكد قبل المتابعة
        </p>
        <button
          onClick={onReset}
          className="btn-base btn-danger w-full justify-center"
        >
          ⚠ إعادة ضبط جميع الإعدادات للقيم الافتراضية
        </button>
      </div>}
    </div>
  );
}
