'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { NichesHubResponse, UserNicheSummary } from '@/lib/types';
import { clearStudioOnLogout } from '@/lib/studio-backup';
import { NicheModal } from './NicheModal';

export const NICHE_SESSION_STORAGE_KEY = 'tgmon:niche-id';
const SKIP_FETCH_PREFIXES = ['/login', '/pending', '/about'] as const;

export interface NicheContextValue {
  niches: UserNicheSummary[];
  activeNicheId: number | null;
  activeNiche: UserNicheSummary | null;
  isMasterMode: boolean;
  loading: boolean;
  refreshNiches: () => Promise<void>;
  switchNiche: (nicheId: number, options?: { navigateToRoot?: boolean }) => Promise<boolean>;
  exitToHub: () => Promise<void>;
  openCreateModal: () => void;
  openEditModal: (niche: UserNicheSummary) => void;
}

const DEFAULT_NICHE_CONTEXT: NicheContextValue = {
  niches: [],
  activeNicheId: null,
  activeNiche: null,
  isMasterMode: false,
  loading: false,
  refreshNiches: async () => {},
  switchNiche: async () => false,
  exitToHub: async () => {},
  openCreateModal: () => {},
  openEditModal: () => {},
};

const NicheContext = createContext<NicheContextValue>(DEFAULT_NICHE_CONTEXT);

function parseStoredNicheId(raw: string | null): number | null {
  if (!raw || !/^[1-9]\d*$/.test(raw.trim())) return null;
  const parsed = Number(raw.trim());
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function readStoredNicheId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(NICHE_SESSION_STORAGE_KEY);
    return parseStoredNicheId(raw) !== null ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredNicheId(nicheId: number | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (nicheId === null) {
      window.sessionStorage.removeItem(NICHE_SESSION_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(NICHE_SESSION_STORAGE_KEY, String(nicheId));
    }
  } catch {
    // Ignore storage restriction errors.
  }
}

function isApiNicheScopedRequest(input: RequestInfo | URL): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const parsed = new URL(rawUrl, window.location.origin);
    if (parsed.origin !== window.location.origin) return false;
    if (!parsed.pathname.startsWith('/api/')) return false;
    if (
      parsed.pathname.startsWith('/api/auth/') ||
      parsed.pathname === '/api/health' ||
      parsed.pathname === '/api/niches/deactivate'
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function NicheProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const [niches, setNiches] = useState<UserNicheSummary[]>([]);
  const [activeNicheId, setActiveNicheId] = useState<number | null>(null);
  const [isMasterMode, setIsMasterMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingNiche, setEditingNiche] = useState<UserNicheSummary | null>(null);
  const originalFetchRef = useRef<typeof window.fetch | null>(null);

  const installFetchPatch = useCallback(() => {
    if (
      typeof window === 'undefined' ||
      originalFetchRef.current !== null ||
      typeof window.fetch !== 'function'
    ) {
      return;
    }
    const baseFetch = window.fetch.bind(window);
    originalFetchRef.current = window.fetch;
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const tabNicheId = readStoredNicheId();
      if (!tabNicheId || !isApiNicheScopedRequest(input)) {
        return baseFetch(input, init);
      }

      if (input instanceof Request) {
        const headers = new Headers(init?.headers ?? input.headers);
        if (!headers.has('x-niche-id')) {
          headers.set('X-Niche-Id', tabNicheId);
        }
        return baseFetch(new Request(input, { headers }), init ? { ...init, headers } : undefined);
      }

      const headers = new Headers(init?.headers);
      if (!headers.has('x-niche-id')) {
        headers.set('X-Niche-Id', tabNicheId);
      }
      return baseFetch(input, { ...init, headers });
    };
  }, []);

  installFetchPatch();

  useEffect(() => {
    installFetchPatch();
    document.addEventListener('submit', clearStudioOnLogout);
    return () => {
      document.removeEventListener('submit', clearStudioOnLogout);
      if (typeof window !== 'undefined' && originalFetchRef.current) {
        window.fetch = originalFetchRef.current;
        originalFetchRef.current = null;
      }
    };
  }, [installFetchPatch]);

  const isSkippedRoute = SKIP_FETCH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  const refreshNiches = useCallback(async () => {
    if (isSkippedRoute) return;
    setLoading(true);
    try {
      const response = await fetch('/api/niches', { cache: 'no-store' });
      if (!response.ok) return;
      const data = (await response.json()) as NichesHubResponse;
      const loadedNiches = Array.isArray(data.niches) ? data.niches : [];
      setNiches(loadedNiches);
      setIsMasterMode(Boolean(data.isMasterMode));

      if (data.isMasterMode) {
        setActiveNicheId(null);
        writeStoredNicheId(null);
        return;
      }

      const storedId = parseStoredNicheId(readStoredNicheId());
      const validStored = storedId !== null && loadedNiches.some((item) => item.id === storedId);
      const nextActiveId = validStored ? storedId : (data.activeNicheId ?? loadedNiches[0]?.id ?? null);
      setActiveNicheId(nextActiveId);
      if (pathname !== '/niches' && nextActiveId !== null && !validStored) {
        writeStoredNicheId(nextActiveId);
      }
    } catch {
      // Keep previous niche context state on transient network failure.
    } finally {
      setLoading(false);
    }
  }, [isSkippedRoute, pathname]);

  useEffect(() => {
    void refreshNiches();
  }, [refreshNiches]);

  const switchNiche = useCallback(
    async (nicheId: number, options?: { navigateToRoot?: boolean }): Promise<boolean> => {
      try {
        const response = await fetch(`/api/niches/${nicheId}/activate`, {
          method: 'POST',
        });
        if (!response.ok) return false;
        writeStoredNicheId(nicheId);
        setActiveNicheId(nicheId);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('tgmon:niche-changed', { detail: nicheId }));
        }
        const shouldNavigateRoot =
          options?.navigateToRoot ?? (pathname === '/niches' || pathname.startsWith('/channel/'));
        if (shouldNavigateRoot) {
          router.push('/');
        } else {
          router.refresh();
        }
        return true;
      } catch {
        return false;
      }
    },
    [pathname, router],
  );

  const exitToHub = useCallback(async () => {
    try {
      await fetch('/api/niches/deactivate', { method: 'POST' });
    } catch {
      // Continue navigation even if cookie-clear request fails transiently.
    }
    writeStoredNicheId(null);
    setActiveNicheId(null);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tgmon:niche-changed', { detail: null }));
    }
    router.push('/niches');
  }, [router]);

  const openCreateModal = useCallback(() => {
    setEditingNiche(null);
    setModalOpen(true);
  }, []);

  const openEditModal = useCallback((niche: UserNicheSummary) => {
    setEditingNiche(niche);
    setModalOpen(true);
  }, []);

  const activeNiche = useMemo(
    () => niches.find((item) => item.id === activeNicheId) ?? null,
    [niches, activeNicheId],
  );

  const value = useMemo<NicheContextValue>(
    () => ({
      niches,
      activeNicheId,
      activeNiche,
      isMasterMode,
      loading,
      refreshNiches,
      switchNiche,
      exitToHub,
      openCreateModal,
      openEditModal,
    }),
    [
      niches,
      activeNicheId,
      activeNiche,
      isMasterMode,
      loading,
      refreshNiches,
      switchNiche,
      exitToHub,
      openCreateModal,
      openEditModal,
    ],
  );

  const handleModalSaved = useCallback(
    async (savedNiche: UserNicheSummary, isCreate: boolean) => {
      await refreshNiches();
      if (isCreate) {
        writeStoredNicheId(savedNiche.id);
        setActiveNicheId(savedNiche.id);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('tgmon:niche-changed', { detail: savedNiche.id }));
        }
        if (pathname !== '/niches') {
          router.push('/');
        }
      }
    },
    [pathname, refreshNiches, router],
  );

  return (
    <NicheContext.Provider value={value}>
      {children}
      <NicheModal
        isOpen={modalOpen}
        initialNiche={editingNiche}
        onClose={() => {
          setModalOpen(false);
          setEditingNiche(null);
        }}
        onSaved={handleModalSaved}
      />
    </NicheContext.Provider>
  );
}

export function useNiche(): NicheContextValue {
  return useContext(NicheContext);
}
