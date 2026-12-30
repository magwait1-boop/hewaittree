'use client';
import ShareLinks from './ShareLinks';
import { branchHash,readBranch,type Kind } from '@/lib/familyContent';
import {defaults,readProfile,measure,measureDestination} from '@/lib/siteProfile';
import Welcome from './Welcome';
import { readPersonHash, personHash } from '@/lib/heritage';
import React, { Component, type ErrorInfo, type ReactNode, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { flushSync } from 'react-dom';
import { DEFAULT_SETTINGS, LOCAL_SETTINGS_PENDING_KEY, buildChildrenMap, buildPersonMap, buildNameIndex, searchPersons, normalizeSettings, type Person, type PendingRequest, type AppSettings,  } from '@/lib/familyData';
import SearchResults from './SearchResults';
import { normalizeArabic, type NameSearchIndex } from '@/lib/arabicSearch';
import { useFamilySession } from '@/contexts/FamilySessionContext';
import { getGenerationOverride, clampTreeZoom, getTreeBounds, getFitView, getMinimumZoom, zoomAtPoint } from '@/lib/treeViewport';
export type { CurrentUser } from '@/lib/familyPermissions';
import {
  fetchAllPersons,
  writePerson, updateStyle,
  fetchSettings,

} from '@/lib/famNodeService';
import {
  fetchPendingRequests,
  insertRequest,
  updateRequestStatus,
} from '@/lib/famRequestService';

import TreeToolbar from './TreeToolbar';
import PersonDetailsModal from './PersonDetailsModal';
import { cardFacts } from '@/lib/familyCard';
import ZoomControls from './ZoomControls';
import TreeHeader from './TreeHeader';
import { Toaster, toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';

const FamilyIdCard = dynamic(() => import('./FamilyIdCard'), { ssr: false });

const AdminModal = dynamic(() => import('./AdminModal'), { ssr: false });
const EdgeStyleModal = dynamic(() => import('./EdgeStyleModal'), { ssr: false });
const NodeModal = dynamic(() => import('./NodeModal'), { ssr: false });
const VisitorFeedbackModal = dynamic(() => import('./VisitorFeedbackModal'), { ssr: false });
const FamilyJournal = dynamic(()=>import('./FamilyJournal'),{ssr:false});
const AuthModal = dynamic(() => import('./AuthModal'), { ssr: false });
const TreeCanvas = dynamic(() => import('./TreeCanvas'), { ssr: false });

function getPendingLocalSettings(): AppSettings | null {
  if (localStorage.getItem(LOCAL_SETTINGS_PENDING_KEY) !== '1') return null;
  const saved = localStorage.getItem('fam_settings');
  if (!saved) return null;
  try { return normalizeSettings(JSON.parse(saved)); } catch { return null; }
}

export interface ViewState {
  x: number;
  y: number;
  scale: number;
}

function sanitizeView(view: ViewState, minZoom: number): ViewState {
  const safeZoom = clampTreeZoom(view.scale, minZoom);
  const safePanX = Number.isFinite(view.x) ? Math.round(view.x) : 0;
  const safePanY = Number.isFinite(view.y) ? Math.round(view.y) : 0;
  return { x: safePanX, y: safePanY, scale: safeZoom };
}

interface CanvasErrorBoundaryProps {
  children: ReactNode;
  onError: () => void;
}

interface CanvasErrorBoundaryState {
  hasError: boolean;
}

class CanvasErrorBoundary extends Component<CanvasErrorBoundaryProps, CanvasErrorBoundaryState> {
  state: CanvasErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): CanvasErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    this.props.onError();
  }

  render() {
    if (this.state.hasError) {
      return <div className="h-full w-full" role="status" aria-label="جارٍ استعادة عرض الشجرة" />;
    }
    return this.props.children;
  }
}

export default function FamilyTreeClient({ initialTree = false }: { initialTree?: boolean }) {
  const [tree, setTree] = useState(initialTree);
  const [linkedId,setLinkedId] = useState('');
  const [target,setTarget] = useState<{id?:string;kind:Kind;branchId?:string}>({kind:'other'});
  const [sharedBranch,setSharedBranch] = useState(false);
  const [persons, setPersons] = useState<Person[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [view, setView] = useState<ViewState>({ x: 0, y: 0, scale: 0.18 });
  const [canvasRecoveryKey, setCanvasRecoveryKey] = useState(0);
  const canvasRecoveryAttempted = useRef(false);
  const { currentUser, permissions, signIn, signOut } = useFamilySession();
  const [sidebarNodeId, setSidebarNodeId] = useState<string | null>(null);
  const [familyCardId, setFamilyCardId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [resultsOpen, setResultsOpen] = useState(false);
  const [branch, setBranch] = useState('');
  const [recordedLabel, setRecordedLabel] = useState('');
  const recordedLabels = useMemo(() => Array.from(new Set(
    persons.map(p => p.branch?.trim() || '').filter(Boolean)
  )).sort((a,b)=>a.localeCompare(b,'ar')), [persons]);
  const [generation, setGeneration] = useState(0);
  const [suggestedName, setSuggestedName] = useState('');
  const [searchIndex, setSearchIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [cardsFrozen, setCardsFrozen] = useState(false);
  const selectedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    selectedIdsRef.current = selectedIds;
  }, [selectedIds]);
  const [pendingRequests, setPendingRequests] = useState<PendingRequest[]>([]);
  const [showNodeModal, setShowNodeModal] = useState(false);
  const [editingPerson, setEditingPerson] = useState<Person | null>(null);
  const [showAdminModal, setShowAdminModal] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [nodeModalParentId, setNodeModalParentId] = useState<string>('');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isPrintReady, setIsPrintReady] = useState(false);
  const [printBackground, setPrintBackground] = useState('#ffffff');
  const onPrintReady = useCallback(() => setIsPrintReady(true), []);
  const [edgeStylePersonId, setEdgeStylePersonId] = useState<string | null>(null);

  // Derive these maps during render so TreeCanvas always receives indexes for
  // the current persons array. Mutating refs in an effect left the canvas with
  // stale ancestry data because ref updates do not trigger a render.
  const personMap = useMemo(() => buildPersonMap(persons), [persons]);
  const childrenMap = useMemo(() => buildChildrenMap(persons), [persons]);
  const childrenMapRef = useRef(childrenMap);
  useEffect(() => {
    childrenMapRef.current = childrenMap;
  }, [childrenMap]);
  const previousNameIndex = useRef<NameSearchIndex | undefined>(undefined);
  const nameIndex = useMemo(() => buildNameIndex(persons, previousNameIndex.current), [persons]);
  const familyCard = familyCardId && cardFacts(familyCardId, personMap, childrenMap, nameIndex);
  useEffect(() => {
    previousNameIndex.current = nameIndex;
  }, [nameIndex]);
  const searchMatches = useMemo(
    () => {
      if (recordedLabel && !normalizeArabic(searchQuery)) {
        return persons.filter(p => p.branch?.trim() === recordedLabel &&
          (!branch || nameIndex.get(p.id)?.branchId === branch) &&
          (!generation || nameIndex.get(p.id)?.generation === generation)).map(p => p.id);
      }
      const ids = searchPersons(searchQuery, [], nameIndex, branch, generation);
      return recordedLabel ? ids.filter(id => personMap.get(id)?.branch?.trim() === recordedLabel) : ids;
    },
    [searchQuery, nameIndex, branch, generation, recordedLabel, personMap, persons]
  );
  useEffect(() => {
    setSearchIndex(0);
  }, [searchMatches]);
  const dragSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialFitDone = useRef(false);
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const getCanvasSize = useCallback(() => {
    const rect = canvasContainerRef.current?.getBoundingClientRect();
    return { w: Math.max(0, rect?.width ?? 1440), h: Math.max(0, rect?.height ?? 800) };
  }, []);
  const [canvasSize, setCanvasSize] = useState({ w: 1440, h: 800 });
  const [hasMeasuredCanvas, setHasMeasuredCanvas] = useState(false);
  const treeBounds = useMemo(() => tree || isPrinting ? getTreeBounds(persons, settings, personMap) : null, [tree, isPrinting, persons, settings, personMap]);
  const minZoom = useMemo(() => getMinimumZoom(treeBounds, canvasSize), [treeBounds, canvasSize]);
  const setSafeView = useCallback<React.Dispatch<React.SetStateAction<ViewState>>>((next) => {
    setView(current => sanitizeView(typeof next === 'function' ? next(current) : next, minZoom));
  }, [minZoom]);
  const recoverCanvas = useCallback(() => {
    setSafeView(getFitView(treeBounds, getCanvasSize()));
    if (!canvasRecoveryAttempted.current) {
      canvasRecoveryAttempted.current = true;
      setCanvasRecoveryKey(key => key + 1);
    }
  }, [setSafeView, treeBounds, getCanvasSize]);

  useEffect(() => {
    const container = canvasContainerRef.current;
    if (!container) return;
    const measure = () => {
      const { width: w, height: h } = container.getBoundingClientRect();
      if (w <= 0 || h <= 0) return;
      setCanvasSize(previous => previous.w === w && previous.h === h ? previous : { w, h });
      setHasMeasuredCanvas(true);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(container);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // Preserve a fitted tree when the phone rotates or the viewport changes.
  const previousFit = useRef<ViewState | null>(null);
  useEffect(() => {
    const nextFit = getFitView(treeBounds, canvasSize);
    const oldFit = previousFit.current;
    previousFit.current = nextFit;
    if (!oldFit || !initialFitDone.current) return;
    setSafeView(current => {
      const wasFitted = Math.abs(current.scale - oldFit.scale) < oldFit.scale * 0.001 &&
        Math.abs(current.x - oldFit.x) <= 2 && Math.abs(current.y - oldFit.y) <= 2;
      return wasFitted ? nextFit : current;
    });
  }, [treeBounds, canvasSize, setSafeView]);
  const closePersonDetails = useCallback(() => {
    setIsSidebarOpen(false);
    setSidebarNodeId(null);
  }, []);
  // إضافة المؤشر لحماية السحب من تداخل السيرفر
  const isDraggingActiveRef = useRef(false);

  // ── Realtime subscriptions ────────────────────────────────────────────────
  useEffect(() => {
    const supabase = createClient();

    // Never put private person fields in the public realtime payload.
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    const nodesChannel = supabase.channel('tree-revision').on('postgres_changes',
      {event:'UPDATE',schema:'public',table:'tree_revision'},()=>{
        clearTimeout(timer);
        timer=setTimeout(async()=>{
          const rows=await fetchAllPersons();
          if (active && rows && !isDraggingActiveRef.current) setPersons(rows);
        },500);
      }).subscribe();

    // Subscribe to app_settings changes
    const settingsChannel = supabase
      .channel('realtime:app_settings')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_settings' },
        async () => {
          const pendingSettings = getPendingLocalSettings();
          if (pendingSettings) {
            setSettings(pendingSettings);
            return;
          }
          const remoteSettings = await fetchSettings();
          if (remoteSettings) {
            const merged = normalizeSettings(remoteSettings);
            setSettings(merged);
            localStorage.setItem('fam_settings', JSON.stringify(merged));
          }
        }
      )
      .subscribe();

    // Subscribe to fam_requests changes (real-time for admin)
    const requestsChannel = permissions.can_moderate ? supabase
      .channel('realtime:fam_requests')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'fam_requests' },
        async () => {
          const requests = await fetchPendingRequests();
          setPendingRequests(requests);
        }
      )
      .subscribe() : null;

    return () => {
      active=false; clearTimeout(timer);
      supabase.removeChannel(nodesChannel);
      supabase.removeChannel(settingsChannel);
      if(requestsChannel) supabase.removeChannel(requestsChannel);
    };
  }, []);

  // ── Load data from Supabase on mount ──────────────────────────────────────
  useEffect(() => {
    async function loadData() {
      setIsLoadingData(true);
      try {
        const [remotePersons, remoteSettings, remoteRequests] = await Promise.all([
          fetchAllPersons(),
          fetchSettings(),
          permissions.can_moderate ? fetchPendingRequests() : Promise.resolve([]),
        ]);

        if (!remotePersons) throw new Error('load');
        setPersons(remotePersons);
        // ── Settings ──
        const pendingSettings = getPendingLocalSettings();
        if (pendingSettings) {
          setSettings(pendingSettings);
        } else if (remoteSettings) {
          const merged = normalizeSettings(remoteSettings);
          setSettings(merged);
          localStorage.setItem('fam_settings', JSON.stringify(merged));
        } else {
          const savedSettings = localStorage.getItem('fam_settings');
          if (savedSettings) {
            try { setSettings(normalizeSettings(JSON.parse(savedSettings))); } catch { /* Ignore malformed cached settings. */ }
          }
        }

        // ── Pending Requests (from Supabase, not localStorage) ──
        setPendingRequests(remoteRequests);

      } catch {
        setLoadFailed(true);
      } finally {
        setIsLoadingData(false);
      }
    }

    loadData();
  }, []);

  // Re-apply settings whenever the page becomes visible again
  useEffect(() => {
    const reloadSettingsFromDB = async () => {
      const pendingSettings = getPendingLocalSettings();
      if (pendingSettings) {
        setSettings(pendingSettings);
        return;
      }
      const remoteSettings = await fetchSettings();
      if (remoteSettings) {
        const merged = normalizeSettings(remoteSettings);
        setSettings(merged);
        localStorage.setItem('fam_settings', JSON.stringify(merged));
      } else {
        const savedSettings = localStorage.getItem('fam_settings');
        if (savedSettings) {
          try { setSettings(normalizeSettings(JSON.parse(savedSettings))); } catch { /* Ignore malformed cached settings. */ }
        }
      }
    };

    const reloadPersonsFromDB = async () => {
      const remotePersons = await fetchAllPersons();
      if (remotePersons) {
        setPersons(remotePersons);
      }
    };

    const handleStorageEvent = (e: StorageEvent) => {
      if (e.key === 'fam_settings' && e.newValue) {
        try { setSettings(normalizeSettings(JSON.parse(e.newValue))); } catch { /* Ignore malformed cached settings. */ }
      }
    };

    const handleCustomSettingsChange = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail) {
        try { setSettings(typeof detail === 'string' ? normalizeSettings(JSON.parse(detail)) : normalizeSettings(detail as Record<string, unknown>)); } catch { /* Ignore malformed cached settings. */ }
      } else {
        reloadSettingsFromDB();
      }
    };

    // focus and visibilitychange often arrive together on mobile.
    let refreshing = false;
    const handleFocus = async () => {
      if (document.visibilityState !== 'visible' || refreshing) return;
      refreshing = true;
      try { await Promise.all([reloadSettingsFromDB(), reloadPersonsFromDB()]); }
      finally { refreshing = false; }
    };
    window.addEventListener('storage', handleStorageEvent);
    window.addEventListener('fam_settings_changed', handleCustomSettingsChange);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);

    return () => {
      window.removeEventListener('storage', handleStorageEvent);
      window.removeEventListener('fam_settings_changed', handleCustomSettingsChange);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, []);

  // Fit only after the data and actual viewport dimensions are available.
  useEffect(() => {
    if (!tree || !treeBounds || isLoadingData || !hasMeasuredCanvas || initialFitDone.current) return;
    initialFitDone.current = true;
    setSafeView(getFitView(treeBounds, canvasSize));
  }, [tree, treeBounds, isLoadingData, hasMeasuredCanvas, canvasSize, setSafeView]);

  const centerOnNode = useCallback((id: string, showDetails = false) => {
    const p = personMap.get(id);
    if (!p) return;
    const { w, h } = getCanvasSize();
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;
    // Keep a tapped node in the part of the tree left visible by its details.
    const W = Math.max(0, w - (showDetails && !isMobile ? 360 : 0));
    const H = Math.max(0, h - (showDetails && isMobile ? window.innerHeight * 0.55 : 0));
    const s = 1.3;
    setSafeView({ x: W / 2 - p.manualX * s, y: H / 2 - p.manualY * s, scale: s });
  }, [personMap, setSafeView, getCanvasSize]);

  const handleSearch = (query: string) => {
    setSearchQuery(query);
    closePersonDetails();
    setResultsOpen(!!normalizeArabic(query));
    if (!normalizeArabic(query)) {
      setBranch('');
      setRecordedLabel('');
      setGeneration(0);
    }
  };

  useEffect(() => {
    if (tree && resultsOpen && searchMatches[searchIndex]) centerOnNode(searchMatches[searchIndex]);
  }, [searchMatches, searchIndex, centerOnNode, resultsOpen, tree]);

  const navigateSearch = useCallback((dir: 'prev' | 'next') => {
    if (searchMatches.length === 0) return;
    const newIdx = dir === 'next'
      ? (searchIndex + 1) % searchMatches.length
      : (searchIndex - 1 + searchMatches.length) % searchMatches.length;
    setResultsOpen(false);
    setSearchIndex(newIdx);
    closePersonDetails();
    centerOnNode(searchMatches[newIdx]);
  }, [searchMatches, searchIndex, centerOnNode, closePersonDetails]);

  const handleNodeClick = useCallback((id: string) => {
    if (!personMap.has(id)) return;
    if (personMap.get(id)?.name !== 'خاص') measureDestination(id, 'view');
    setResultsOpen(false);
    setSidebarNodeId(id);
    setIsSidebarOpen(true);
    centerOnNode(id, true);
  }, [personMap, centerOnNode]);

  const handleNodeDblClick = useCallback((id: string) => {
    if (!permissions.can_edit) return;
    const p = personMap.get(id);
    if (!p) return;
    setEditingPerson(p);
    setNodeModalParentId('');
    setShowNodeModal(true);
  }, [permissions.can_edit, personMap]);

  const handleZoomChange = useCallback((zoom: number) => {
    if (!Number.isFinite(zoom)) return;
    const { w, h } = getCanvasSize();
    setSafeView(v => zoomAtPoint(v, zoom, { x: w / 2, y: h / 2 }, minZoom));
  }, [setSafeView, getCanvasSize, minZoom]);

  const handleFitToView = useCallback(() => {
    closePersonDetails();
    setSafeView(getFitView(treeBounds, getCanvasSize()));
  }, [treeBounds, setSafeView, getCanvasSize, closePersonDetails]);

  const handleLogin = useCallback(async (username: string, password: string) => {
    await signIn(username, password);
    toast.success(`مرحباً ${username}`);
  }, [signIn]);

  const handleLogout = useCallback(() => {
    signOut();
    toast.success('تم تسجيل الخروج');
  }, [signOut]);

  const handleSavePerson = useCallback(async (data: Person) => {
    if (!permissions.can_edit) return;
    try {
      const {confirmLineage}=await import('@/lib/office');
      if (!confirmLineage(persons,data,!!editingPerson,'متابعة الحفظ أو إرسال الطلب؟')) return;
    } catch {toast.error('راجع معرّف الشخص واتصال الأب بالجد الأكبر والفروع الأربعة');return}
    if (currentUser?.role === 'admin') {
      const saved = await writePerson(editingPerson ? 'edit' : 'add', data.id, data);
      if (saved === 'cancelled') return;
      if (saved !== true) {
        toast.error('تعذر الحفظ، راجع البيانات والصلاحية'); return;
      }
      setPersons(prev=>prev.some(p=>p.id===data.id)?prev.map(p=>p.id===data.id?data:p):[...prev,data]);
      toast.success('تم الحفظ');
    } else if (currentUser?.role === 'supervisor') {
      const req: PendingRequest = {
        reqId: `req_${Date.now()}`,
        type: editingPerson ? 'edit' : 'add',
        data,
        by: currentUser.username,
        createdAt: new Date().toLocaleDateString('ar-EG'),
      };
      // Save to Supabase so admin sees it in real-time
      const ok = await insertRequest(req);
      if (ok) {
        toast.success('تم إرسال الطلب للمسؤول للمراجعة');
      } else {
        toast.error('لم يتم إرسال الطلب'); return;
      }
    }
    setShowNodeModal(false);
    setEditingPerson(null);
  }, [currentUser, permissions.can_edit, editingPerson, persons]);

  const handleDeletePerson = useCallback(async (id: string) => {
    if (!permissions.can_delete) return;
    if (currentUser?.role === 'admin') {
      if ((await writePerson('delete',id,null)) !== true) {
        toast.error('تعذّر الحذف. تحقق من الصلاحية ووجود أبناء مرتبطين'); return;
      }
      setPersons(prev=>prev.filter(p=>p.id!==id));
      setSidebarNodeId(null);
      setIsSidebarOpen(false);
      toast.success('تم حذف الشخص');
    } else if (currentUser?.role === 'supervisor') {
      const req: PendingRequest = {
        reqId: `req_${Date.now()}`,
        type: 'delete',
        targetId: id,
        by: currentUser.username,
        createdAt: new Date().toLocaleDateString('ar-EG'),
      };
      const ok = await insertRequest(req);
      if (ok) {
        toast.success('تم إرسال طلب الحذف للمسؤول');
      } else {
        toast.error('لم يتم إرسال طلب الحذف');
      }
    }
  }, [currentUser, permissions.can_delete]);

  const handleApproveRequest = useCallback(async (reqId: string) => {
    if (!permissions.can_moderate) return;
    const req = pendingRequests.find(r => r.reqId === reqId);
    if (!req) return;
    const result = await updateRequestStatus(reqId, 'approved');
    if (result === 'cancelled') return;
    if (result === 'admin_required') {
      toast.error('تطابق الاسم والأب مع سجل آخر. يحتاج هذا الطلب إلى تأكيد المدير.'); return;
    }
    if (result !== true) {
      toast.error('تعذر اعتماد الطلب. تحقق من صلاحية المراجع وحداثة الطلب'); return;
    }
    const fresh=await fetchAllPersons();
    if (fresh) setPersons(fresh);
    setPendingRequests(prev => prev.filter(r => r.reqId !== reqId));
    toast.success('تم اعتماد الطلب');
  }, [pendingRequests, permissions.can_moderate]);

  const handleRejectRequest = useCallback(async (reqId: string) => {
    if (!permissions.can_moderate) return;
    if ((await updateRequestStatus(reqId, 'rejected')) !== true) {
      toast.error('تعذر رفض الطلب');
      return;
    }
    setPendingRequests(prev => prev.filter(r => r.reqId !== reqId));
    toast.error('تم رفض الطلب');
  }, [permissions.can_moderate]);

  const handleNodeDrag = useCallback((id: string, dx: number, dy: number) => {
    if (!permissions.can_style || cardsFrozen) return;

    // 1. تشغيل حماية السحب (عشان السيرفر ما يتدخلش ويرجع الكارت مكانه)
    isDraggingActiveRef.current = true;

    const selectedAtDrag = selectedIdsRef.current;
    const isBatchDrag = selectedAtDrag.has(id) || selectedIds.has(id);
    const movedIds = isBatchDrag
      ? new Set([...selectedAtDrag, ...selectedIds, id])
      : new Set([id]);

    setPersons(prev => {
      const updated = prev.map(p => {
        if (movedIds.has(p.id)) {
          return {
            ...p,
            // 2. استخدام Number للحماية من خطأ النصوص (NaN) مع إضافة الإحداثيات بسلاسة
            manualX: (Number(p.manualX) || 0) + dx,
            manualY: (Number(p.manualY) || 0) + dy,
          };
        }
        return p;
      });



      // 3. تأخير الحفظ في الداتا بيز لحد ما ترفع إيدك من على الماوس
      if (dragSaveTimer.current) clearTimeout(dragSaveTimer.current);
      dragSaveTimer.current = setTimeout(async () => {
        const updatedMap = buildPersonMap(updated);
        
        for (const pid of movedIds) {
          const p = updatedMap.get(pid);
          if (p) {
            // حفظ الرقم كقيمة صحيحة (بدون كسور) في قاعدة البيانات
            if(!await updateStyle(p.id,{manualX:Math.round(p.manualX),manualY:Math.round(p.manualY)})) toast.error('تعذر حفظ الموضع');
          }
        }
        
        // 4. إيقاف حماية السحب بعد اكتمال الحفظ بنجاح
        isDraggingActiveRef.current = false;
      }, 500);

      return updated;
    });
  }, [permissions.can_style, cardsFrozen, selectedIds]);

  const handlePrint = useCallback(() => {
    if (isPrinting) return;
    if (isLoadingData || persons.length === 0) {
      toast('انتظر تحميل البطاقات قبل الطباعة');
      return;
    }
    setIsPrintReady(false);
    setIsPrinting(true);
  }, [isPrinting, isLoadingData, persons.length]);

  // Browser menu / Ctrl+P must include cards outside the screen as well.
  useEffect(() => {
    if (!tree) return;
    const preparePrint = () => flushSync(() => setIsPrinting(true));
    window.addEventListener('beforeprint', preparePrint);
    return () => window.removeEventListener('beforeprint', preparePrint);
  }, [tree]);

  const printTree = async () => {
    if (!isPrintReady) return;
    await document.fonts?.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    window.print();
  };

  const openAddPerson = useCallback((parentId = '') => {
    if (!permissions.can_edit) return;
    setEditingPerson(null);
    setNodeModalParentId(parentId);
    setShowNodeModal(true);
  }, [permissions.can_edit]);

  const handleSelectDescendants = useCallback((id: string) => {
    if (!permissions.can_style) return;
    const collect = (nodeId: string, acc: Set<string>) => {
      acc.add(nodeId);
      const children = childrenMapRef.current.get(nodeId) ?? [];
      for (const childId of children) collect(childId, acc);
    };
    const ids = new Set<string>();
    collect(id, ids);
    setSelectedIds(ids);
  }, [permissions.can_style]);

  const handleSaveEdgeStyle = useCallback(
    async (childId: string, color: string, width: number, applyToDescendants: boolean) => {
      if (!permissions.can_style) return;
      const affectedIds = new Set<string>();
      const collect = (personId: string) => {
        if (affectedIds.has(personId)) return;
        affectedIds.add(personId);
        if (applyToDescendants) {
          for (const descendantId of childrenMapRef.current.get(personId) ?? [])
            collect(descendantId);
        }
      };
      collect(childId);

      const updated = persons.map((person) =>
        affectedIds.has(person.id) ? { ...person, edgeColor: color, edgeWidth: width } : person
      );
      setPersons(updated);
      window.dispatchEvent(new Event('fam_nodes_changed'));
      setEdgeStylePersonId(null);

      const affectedPersons = updated.filter((person) => affectedIds.has(person.id));
      const results = await Promise.all(
        affectedPersons.map((p) =>
          updateStyle(p.id, { edgeColor: p.edgeColor, edgeWidth: p.edgeWidth })
        )
      );
      if (results.every(Boolean)) toast.success('تم حفظ تنسيق خطوط الاتصال بنجاح');
      else {
        const fresh = await fetchAllPersons();
        setPersons(fresh ?? persons);
        toast.error('تعذّر حفظ بعض التعديلات في قاعدة البيانات');
      }
    },
    [permissions.can_style, persons]
  );

  useEffect(() => {
    if (!resultsOpen || tree) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('.finder'))
        setResultsOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [resultsOpen, tree]);
  useEffect(() => {
    const route = () => {
      const hash = window.location.hash;
      const id = readPersonHash(hash) || readBranch(hash);
      setSharedBranch(!!readBranch(hash));
      const inTree = hash === '#tree' || !!id || (!hash && initialTree);
      setTree(inTree);
      if (!inTree) initialFitDone.current = false;
      setLinkedId(id);
      setResultsOpen(false);
      closePersonDetails();
      if (!inTree) {
        requestAnimationFrame(() => {
          const home = document.getElementById('home');
          if (home)
            home.scrollTop =
              ['#branches','#journal'].includes(hash) ? document.getElementById(hash.slice(1))?.offsetTop || 0 : 0;
        });
        setSearchQuery('');
        setGeneration(0);
        setBranch('');
        setRecordedLabel('');
      }
    };
    route();
    window.addEventListener('hashchange', route);
    return () => window.removeEventListener('hashchange', route);
  }, [closePersonDetails, initialTree]);

  useEffect(() => {
    if (!linkedId || !hasMeasuredCanvas || !persons.length || isLoadingData) return;
    if (personMap.has(linkedId) && (!sharedBranch || nameIndex.get(linkedId)?.generation===2)) handleNodeClick(linkedId);
    else toast.error('تعذّر العثور على هذه البطاقة');
    setLinkedId('');
  }, [linkedId, sharedBranch, nameIndex, hasMeasuredCanvas, persons, isLoadingData, personMap, handleNodeClick]);

  const enterTree = () => {
    if (!tree) {
      // Explicit targets take precedence over the first full-tree fit.
      initialFitDone.current = true;
      window.history.pushState(null, '', '#tree');
      setTree(true);
    }
  };
  const openContribution = (kind:Kind,id?:string,branchId?:string) => {
    setTarget({kind,id,branchId});
    closePersonDetails();
    setSuggestedName('');
    setResultsOpen(false);
    setShowFeedbackModal(true);
  };
  const contribute = () => openContribution('other');
  const [profile,setProfile]=useState(defaults);
  useEffect(()=>{void readProfile().then(setProfile).catch(()=>{});measure('visit')},[]);
  const pendingSearch = useRef<(() => void) | null>(null);
  useEffect(()=>{
    if(!searchQuery.trim() || isLoadingData || loadFailed || !resultsOpen)return;
    const record = () => {
      if (pendingSearch.current !== record) return;
      pendingSearch.current = null;
      measure('search');
      if (!searchMatches.length) measure('empty');
    };
    pendingSearch.current = record;
    const id=setTimeout(record,700);
    return ()=>{clearTimeout(id); pendingSearch.current = null;};
  },[searchQuery,isLoadingData,loadFailed,resultsOpen,searchMatches]);
  const results = resultsOpen && !isLoadingData && persons.length > 0 && (
    <SearchResults
      key={JSON.stringify([searchQuery, branch, generation, recordedLabel])}
      recordedLabels={recordedLabels}
      recordedLabel={recordedLabel}
      onLabel={value=>{
        setRecordedLabel(value);
        if (!value && !searchQuery.trim()) setResultsOpen(false);
      }}
      index={nameIndex}
      matches={searchMatches}
      active={searchIndex}
      branch={branch}
      generation={generation}
      filter={(id, level) => {
        setBranch(id);
        setGeneration(level);
      }}
      close={() => setResultsOpen(false)}
      choose={(position, details) => {
        pendingSearch.current?.();
        enterTree();
        setSearchIndex(position);
        setResultsOpen(false);
        const id = searchMatches[position];
        if (details) handleNodeClick(id);
        else centerOnNode(id);
      }}
      suggest={() => {
        pendingSearch.current?.();
        setTarget({kind:'missing'});
        setSuggestedName(searchQuery.trim());
        setResultsOpen(false);
        setShowFeedbackModal(true);
      }}
    />
  );
  return (
    <div className={`family-tree relative w-screen h-screen overflow-hidden ${tree?'tree-active':'home-active'}`} style={{ direction: 'rtl' }}>
      {/* Background canvas style */}
      <div className={`absolute inset-0 ${
        settings.bgStyle === 'bg-grid' ? 'bg-grid-canvas' :
        settings.bgStyle === 'bg-dots' ? 'bg-dots-canvas' : 'bg-default-canvas'
      }`} />

      {/* Leave the search controls usable while the directory is loading. */}
      {tree && isLoadingData && (
        <div role="status" className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-center justify-center" style={{top: "var(--tree-controls-height)"}}>
          <div className="glass mx-4 rounded-2xl px-6 py-6 flex flex-col items-center gap-3 text-center">
            <svg className="animate-spin w-8 h-8 text-primary" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
            <span className="text-sm font-semibold text-foreground">جارٍ تجهيز شجرة العائلة…</span>
            <span className="text-sm text-muted-foreground">اكتب الاسم الآن وستظهر النتائج عند اكتمال التحميل.</span>
          </div>
        </div>
      )}
      {tree && loadFailed && !persons.length && (
        <div role="alert" className="absolute inset-x-0 top-1/2 z-20 text-center">
          <p className="mb-3">تعذّر تحميل الشجرة. تحقّق من اتصالك ثم حاول مجددًا.</p>
          <button className="btn-base btn-primary" onClick={() => window.location.reload()}>إعادة المحاولة</button>
        </div>
      )}
      {/* Top Header */}
      <TreeHeader profile={profile} tree={tree}
        currentUser={currentUser}
        totalPersons={isLoadingData || !persons.length ? undefined : persons.length}

        onLoginClick={() => setShowAuthModal(true)}
        onLogout={handleLogout}
        onPrint={handlePrint}
        onFeedbackClick={contribute}
      />

      {/* Toolbar */}
      {!tree && <Welcome profile={profile} branchColor={getGenerationOverride(settings,2)?.color} people={persons} index={nameIndex} failed={loadFailed || (!isLoadingData && !persons.length)} query={searchQuery}
        labels={recordedLabels}
        browseLabel={label=>{
          handleSearch('');
          setRecordedLabel(label);
          setResultsOpen(true);
          document.querySelector('.finder form')?.scrollIntoView({block:'start'});
        }}
        shareBranch={id=><>
          <ShareLinks hash={branchHash(id)} label="مشاركة الفرع"/>
          <button className="branch-invite" onClick={()=>openContribution('memory',undefined,id)}>
            هل لديك معلومة أو صورة تخص هذا الفرع؟ شاركها معنا
          </button>
        </>}
        journal={<FamilyJournal key={profile.hidden.join()} hidden={profile.hidden}
          branches={persons.filter(p=>nameIndex.get(p.id)?.generation===2)}
          onAdd={openContribution}/>}
        search={handleSearch} results={results} contribute={contribute}
        explore={id=>{enterTree();handleSearch('');handleNodeClick(id)}}/>}
      {tree && <TreeToolbar
        persons={persons}
        currentUser={currentUser}
        pendingCount={pendingRequests.length}
        resultsOpen={resultsOpen}
        onShowResults={() => { if (normalizeArabic(searchQuery)) { closePersonDetails(); setResultsOpen(true); } }}
        loading={isLoadingData || !persons.length}
        searchQuery={searchQuery}
        searchMatches={searchMatches}
        searchIndex={searchIndex}
        onSearch={handleSearch}
        onNavigateSearch={navigateSearch}
        onAddPerson={() => openAddPerson()}
        onOpenAdmin={() => setShowAdminModal(true)}
        onOpenSettings={() => window.location.href = '/settings-screen'}
        cardsFrozen={cardsFrozen}
        onToggleCardsFrozen={() => setCardsFrozen(frozen => !frozen)}
      />}

      {tree && results}
      {/* Tree Canvas */}
      <div
        ref={canvasContainerRef}
        className="absolute inset-0 tree-canvas-wrap touch-none"
        style={{ top: 'var(--tree-controls-height)', touchAction: 'none', overscrollBehavior: 'none' }}
      >
        {(tree || isPrinting) && <CanvasErrorBoundary key={canvasRecoveryKey} onError={recoverCanvas}>
          <TreeCanvas
            persons={persons}
            busy={isLoadingData || loadFailed}
            view={!initialFitDone.current && treeBounds && hasMeasuredCanvas ? getFitView(treeBounds, canvasSize) : view}
            minZoom={minZoom}
            setView={setSafeView}
            settings={settings}
            searchMatches={searchMatches.slice(searchIndex, searchIndex + 1)}
            selectedIds={selectedIds}
            sidebarNodeId={sidebarNodeId}
            onNodeClick={handleNodeClick}
            onNodeDblClick={handleNodeDblClick}
            onNodeDrag={handleNodeDrag}
            onEdgeClick={setEdgeStylePersonId}
            canEditEdges={permissions.can_style}
            canDrag={permissions.can_style && !cardsFrozen}
            personMap={personMap}
            childrenMap={childrenMap}
            onBgClick={() => {
              setSelectedIds(new Set());
              closePersonDetails();
            }}
            isPrinting={isPrinting}
            printBackground={printBackground}
            onPrintReady={onPrintReady}
            onPrintDone={() => setIsPrinting(false)}
          />
        </CanvasErrorBoundary>}
      </div>

      {/* Details open only after a node tap or click. */}
      <PersonDetailsModal
        isOpen={isSidebarOpen}
        nodeId={sidebarNodeId}
        persons={persons}
        personMap={personMap}
        childrenMap={childrenMap}
        currentUser={currentUser}
        onClose={closePersonDetails}
        fullName={nameIndex.get(sidebarNodeId || '')?.lineage}
        social={sidebarNodeId && personMap.get(sidebarNodeId)?.name!=='خاص' ? <>
          <ShareLinks quickCopy hash={personHash(sidebarNodeId)} label="شارك بطاقتي"/>
          <button type="button" className="share-open" onClick={() => {
            if (!cardFacts(sidebarNodeId, personMap, childrenMap, nameIndex)) {
              toast.error('بطاقة الانتماء غير متاحة لهذا الفرد.');
              return;
            }
            setFamilyCardId(sidebarNodeId);
            closePersonDetails();
          }}>تنزيل بطاقتي</button>
        </>:null}
        onMemory={id=>openContribution('memory',id)}
        onCorrect={id=>openContribution('correction',id)}
        onEdit={(id) => {
          if (!permissions.can_edit) return;
          const p = personMap.get(id);
          if (p) { closePersonDetails(); setEditingPerson(p); setShowNodeModal(true); }
        }}
        onAddChild={(parentId) => { closePersonDetails(); openAddPerson(parentId); }}
        onDelete={handleDeletePerson}
        onSelectDescendants={handleSelectDescendants}
        onCenterNode={id => { handleSearch(''); handleNodeClick(id); }}
      />

      {familyCard && <FamilyIdCard key={familyCard.person.id} facts={familyCard} onClose={() => setFamilyCardId(null)} />}

      {/* Zoom Controls */}
      {tree && <ZoomControls onRoot={()=>{
        const root=persons.find(person=>!person.fatherId);
        if(root && nameIndex.get(root.id)?.generation===1){handleSearch('');handleNodeClick(root.id)}
      }} minZoom={minZoom} zoom={view.scale} onZoomChange={handleZoomChange} onFit={()=>{handleSearch('');handleFitToView()}} />}

      {/* Modals */}
      {showFeedbackModal && <VisitorFeedbackModal index={nameIndex} initial={target} suggestedName={suggestedName} onClose={()=>setShowFeedbackModal(false)} />}
      {showAuthModal && (
        <AuthModal
          onLogin={handleLogin}
          onClose={() => setShowAuthModal(false)}
        />
      )}
      {showNodeModal && permissions.can_edit && (
        <NodeModal
          editing={editingPerson}
          parentId={nodeModalParentId}
          persons={persons}
          currentUser={currentUser}
          personMap={personMap}
          onSave={handleSavePerson}
          onClose={() => { setShowNodeModal(false); setEditingPerson(null); }}
        />
      )}
      {edgeStylePersonId && permissions.can_style && personMap.get(edgeStylePersonId) && (
        <EdgeStyleModal
          person={personMap.get(edgeStylePersonId)!}
          onSave={(color, width, applyToDescendants) =>
            handleSaveEdgeStyle(edgeStylePersonId, color, width, applyToDescendants)
          }
          onClose={() => setEdgeStylePersonId(null)}
        />
      )}
      {showAdminModal && permissions.can_moderate && (
        <AdminModal
          requests={pendingRequests}
          personMap={personMap}
          onApprove={handleApproveRequest}
          onReject={handleRejectRequest}
          onClose={() => setShowAdminModal(false)}
        />
      )}

      <Toaster
        position="bottom-right"
        toastOptions={{
          style: {
            background: 'var(--glass-modal)',
            border: '1px solid var(--border)',
            color: 'var(--foreground)',
            fontFamily: 'Tajawal, sans-serif',
            direction: 'rtl',
          },
        }}
      />

      {isPrinting && (
        <div
          role="dialog"
          aria-labelledby="tree-print-title"
          className="no-print fixed top-6 left-1/2 -translate-x-1/2 z-[9999] w-[calc(100%-2rem)] max-w-sm bg-card backdrop-blur border-2 border-primary p-5 rounded-2xl shadow-2xl flex flex-col gap-4 text-foreground"
        >
          <h3 id="tree-print-title" className="font-bold text-base">🖨️ طباعة كامل الشجرة</h3>
          <p className="text-sm text-primary">
            عدد البطاقات في الطباعة: <strong>{persons.length.toLocaleString('ar-EG')}</strong>
          </p>
          <p className="text-xs text-muted-foreground leading-relaxed">
            تشمل المعاينة جميع البطاقات والخطوط. يطابق مقاس الصفحة حدودها من جميع الجهات دون هوامش إضافية.
            تُحفظ النصوص والخطوط بجودة متجهية لعرض التفاصيل عند التكبير أو الحفظ بصيغة PDF.
          </p>
          <div className="space-y-1.5">
            <label htmlFor="tree-print-background" className="text-xs font-semibold text-muted-foreground">لون خلفية الطباعة:</label>
            <select
              id="tree-print-background"
              value={printBackground}
              className="custom-input text-xs"
              onChange={event => setPrintBackground(event.target.value)}
            >
              <option value="#ffffff">أبيض</option>
              <option value="#0f172a">داكن</option>
            </select>
          </div>
          <div className="flex gap-2 pt-2 border-t border-border">
            <button
              type="button"
              disabled={!isPrintReady}
              className="btn-base btn-primary flex-1 justify-center text-xs font-bold py-2 disabled:opacity-50"
              onClick={printTree}
            >
              {isPrintReady ? 'طباعة / حفظ PDF' : 'جارٍ تجهيز البطاقات والخطوط…'}
            </button>
            <button
              type="button"
              className="btn-base btn-danger px-3 text-xs py-2"
              onClick={() => setIsPrinting(false)}
            >
              إلغاء
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
