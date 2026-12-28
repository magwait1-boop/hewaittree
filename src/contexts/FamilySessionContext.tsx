'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  getPermissions,
  type CurrentUser,
  type SupervisorPermissions,
} from '@/lib/familyPermissions';
import { SUPERVISORS_CHANGED_KEY } from '@/lib/supervisorService';
import { createClient } from '@/lib/supabase/client';

interface FamilySessionValue {
  currentUser: CurrentUser | null;
  permissions: SupervisorPermissions;
  loading: boolean;
  signIn: (username: string, password: string) => Promise<void>;
  signOut: () => void;
}

const FamilySessionContext = createContext<FamilySessionValue | undefined>(undefined);

export function FamilySessionProvider({ children }: { children: ReactNode }) {
  const [currentUser, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const ticket = ++generation.current;
    let user: CurrentUser | null = null;
    try {
      const {
        data: { session },
      } = await createClient().auth.getSession();
      if (session) {
        const res = await fetch('/api/admin-login', {
          method: 'POST',
          cache: 'no-store',
          headers: { Authorization: 'Bearer ' + session.access_token },
        });
        if (res.ok) user = (await res.json()).user;
      }
    } catch {
      user = null;
    }
    if (generation.current === ticket) {
      setUser(user);
      setLoading(false);
    }
    return user;
  }, []);

  useEffect(() => {
    for (const key of ['fam_current_user', 'fam_nodes_backup', 'fam_requests'])
      localStorage.removeItem(key);
    const sync = () => {
      void refresh();
    };
    const db = createClient();
    const { data } = db.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        generation.current++;
        setUser(null);
        setLoading(false);
      } else setTimeout(sync, 0);
    });
    window.addEventListener('focus', sync);
    window.addEventListener(SUPERVISORS_CHANGED_KEY, sync);
    const timer = setInterval(sync, 60000);
    return () => {
      generation.current++;
      clearInterval(timer);
      data.subscription.unsubscribe();
      window.removeEventListener('focus', sync);
      window.removeEventListener(SUPERVISORS_CHANGED_KEY, sync);
    };
  }, [refresh]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const db = createClient();
      const { error } = await db.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw new Error('تعذر تسجيل الدخول');
      if (!(await refresh())) {
        await db.auth.signOut({ scope: 'local' });
        throw new Error('تعذر التحقق من صلاحية الحساب');
      }
    },
    [refresh]
  );

  const signOut = useCallback(() => {
    generation.current++;
    setUser(null);
    void createClient().auth.signOut({ scope: 'local' });
  }, []);
  const key = JSON.stringify(currentUser);
  return (
    <FamilySessionContext.Provider
      key={key}
      value={{ currentUser, permissions: getPermissions(currentUser), loading, signIn, signOut }}
    >
      {children}
    </FamilySessionContext.Provider>
  );
}

export function useFamilySession() {
  const context = useContext(FamilySessionContext);
  if (!context) throw new Error('useFamilySession must be used within FamilySessionProvider');
  return context;
}
