'use client';
import { LayoutDashboard, UserRound, Printer, ShieldCheck, Mail, Menu, X } from 'lucide-react';
import { useState } from 'react';
import Link from 'next/link';
import AppLogo from '@/components/ui/AppLogo';
import ThemeToggle from './ThemeToggle';
import type { CurrentUser } from './FamilyTreeClient';

interface Props {
  profile: import('@/lib/siteProfile').Profile;
  tree: boolean;
  currentUser: CurrentUser | null;
  totalPersons?: number;
  onLoginClick: () => void;
  onLogout: () => void;
  onPrint: () => void;
  onFeedbackClick: () => void;
}

export default function TreeHeader({
  profile,tree,
  currentUser,
  totalPersons,
  onLoginClick,
  onLogout,
  onPrint,
  onFeedbackClick,
}: Props) {
  const [open, toggle] = useState(false);
  return (
    <header
      className="mast no-print"
      onKeyDown={(e) => {
        if (e.key === 'Escape') toggle(false);
      }}
    >
      <div className="mast-content">
        <a className="family-mark" href="#home" onClick={() => toggle(false)}>
          <AppLogo src={profile.logo||undefined} size={54} />
          <span>
            عائلة آل حويت
            <small>
              كفر هلال{' '}
              {tree && totalPersons && ' · ' + totalPersons.toLocaleString('ar-EG') + ' فرد'}
            </small>
          </span>
        </a>
        <nav
          id="primary-nav"
          className={open ? 'expanded' : ''}
          aria-label="التنقل الرئيسي"
          onClick={() => toggle(false)}
        >
          <a href="#home" aria-current={!tree ? 'page' : undefined}>
            الرئيسية
          </a>
          <a href="#tree" aria-current={tree ? 'page' : undefined}>
            شجرة العائلة
          </a>
          <a href="#branches">فروع العائلة</a>
          {profile.hidden.length<6 && <a href="#journal">ذاكرة العائلة</a>}
          <Link href="/about" prefetch={false}>
            عن العائلة
          </Link>
          <button onClick={onFeedbackClick}>المساهمة والتحديث</button>
          {!currentUser && (
            <button className="mobile-login" onClick={onLoginClick}>
              <UserRound size={17} />
              دخول الإدارة
            </button>
          )}
        </nav>
        <div className="mast-actions">
          {tree && (
            <button aria-label="طباعة الشجرة" title="طباعة الشجرة" onClick={onPrint}>
              <Printer size={20} />
            </button>
          )}
          <ThemeToggle />
          {currentUser ? (
            <>
              <Link href="/admin" aria-label="لوحة الإدارة" title="لوحة الإدارة"><LayoutDashboard size={20}/></Link>
              <Link className="legacy-review" href="/moderation-screen"  aria-label="المراجعة" title={currentUser.username}>
                <ShieldCheck size={20} />
              </Link>
              {currentUser.role === 'admin' && (
                <Link href="/visitor-messages" aria-label="رسائل الزوار">
                  <Mail size={20} />
                </Link>
              )}
              <button onClick={onLogout}>خروج</button>
            </>
          ) : (
            <button className="admin-login" onClick={onLoginClick}>
              <UserRound size={18} />
              دخول الإدارة
            </button>
          )}
          <button
            className="menu-btn"
            aria-label="قائمة الموقع"
            aria-expanded={open}
            aria-controls="primary-nav"
            onClick={() => toggle(!open)}
          >
            {open ? <X /> : <Menu />}
          </button>
        </div>
      </div>
      {open && (
        <button aria-label="إغلاق القائمة" className="menu-shade" onClick={() => toggle(false)} />
      )}
    </header>
  );
}
