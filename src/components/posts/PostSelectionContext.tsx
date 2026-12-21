'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { PostDraftItem, PostSelectionItem } from '@/lib/types';
import { useNiche } from '@/components/niches/NicheContext';
import { logoutKey } from '@/lib/studio-backup';
import { PostSelectionTray } from './PostSelectionTray';
import { PostAnalysisModal } from './PostAnalysisModal';

export const MAX_SELECTED_POSTS = 5;
const STORAGE_KEY = 'tgmon:post-selection:v1';
const SUPPRESSED_PREFIXES = ['/login', '/pending', '/about', '/niches', '/studio'] as const;

type BoardEdits = Record<number, { text: string; revision: number }>;
type BoardState = [BoardEdits, React.Dispatch<React.SetStateAction<BoardEdits>>];

export interface StudioSessionState {
  scope?: { userId: number; nicheId: number };
  serverDraft?: PostDraftItem;
  draft?: PostDraftItem;
  referencePostIds?: number[];
  materials?: Array<{ id: number; channelTitle: string; excerpt: string }>;
  initialTitle?: string;
  initialDraftText?: string;
  initialTopic?: string;
  initialThesis?: string;
  sourceAnalysisId?: number | null;
}

export interface PostSelectionContextValue {
  boardState?: BoardState;
  selectedPosts: PostSelectionItem[];
  maxPosts: number;
  selectionNotice: string | null;
  isSelected: (postId: number) => boolean;
  togglePost: (item: PostSelectionItem) => void;
  selectPosts: (items: readonly PostSelectionItem[], openModal?: boolean) => void;
  removePost: (postId: number) => void;
  clearSelection: () => void;
  dismissNotice: () => void;
  activeAnalysisPostIds: number[] | null;
  openAnalysis: (postIds: readonly number[]) => void;
  closeAnalysis: () => void;
  studioSession: StudioSessionState | null;
  openStudioWithSelection: (postIds?: readonly number[]) => void;
  openStudioFromScratch: () => void;
  openStudioForDraft: (draft: PostDraftItem) => void;
  openStudioWithBrief: (payload: Omit<StudioSessionState, 'draft'>) => void;
  closeStudio: () => void;
}

const DEFAULT_CONTEXT: PostSelectionContextValue = {
  selectedPosts: [],
  maxPosts: MAX_SELECTED_POSTS,
  selectionNotice: null,
  isSelected: () => false,
  togglePost: () => {},
  selectPosts: () => {},
  removePost: () => {},
  clearSelection: () => {},
  dismissNotice: () => {},
  activeAnalysisPostIds: null,
  openAnalysis: () => {},
  closeAnalysis: () => {},
  studioSession: null,
  openStudioWithSelection: () => {},
  openStudioFromScratch: () => {},
  openStudioForDraft: () => {},
  openStudioWithBrief: () => {},
  closeStudio: () => {},
};

const PostSelectionContext = createContext<PostSelectionContextValue>(DEFAULT_CONTEXT);

function isValidSelectionItem(raw: unknown): raw is PostSelectionItem {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const record = raw as Record<string, unknown>;
  return (
    typeof record.id === 'number' &&
    Number.isSafeInteger(record.id) &&
    record.id > 0 &&
    typeof record.channelId === 'number' &&
    Number.isSafeInteger(record.channelId) &&
    record.channelId > 0 &&
    typeof record.channelTitle === 'string' &&
    typeof record.publishedAt === 'string' &&
    typeof record.excerpt === 'string'
  );
}

function normalizePostIds(postIds: readonly number[]): number[] {
  const unique: number[] = [];
  const seen = new Set<number>();
  for (const id of postIds) {
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id);
      unique.push(id);
      if (unique.length >= MAX_SELECTED_POSTS) break;
    }
  }
  return unique;
}

function readStoredSelection(scope: number | 'master'): PostSelectionItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !('scope' in parsed) || parsed.scope !== scope ||
        !('posts' in parsed) || !Array.isArray(parsed.posts)) return [];
    const valid: PostSelectionItem[] = [];
    const seen = new Set<number>();
    for (const item of parsed.posts) {
      if (isValidSelectionItem(item) && !seen.has(item.id)) {
        seen.add(item.id);
        valid.push(item);
        if (valid.length >= MAX_SELECTED_POSTS) break;
      }
    }
    return valid;
  } catch {
    return [];
  }
}

export function PostSelectionProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const [edits, setEdits] = useState<BoardEdits>({});
  // UserNiche.id is globally unique. Wait for the server's scope before showing stored excerpts.
  const { activeNicheId, isMasterMode } = useNiche();
  const scope = isMasterMode ? 'master' : activeNicheId;
  const [hydratedScope, setHydratedScope] = useState<typeof scope>(null);
  const [posts, setSelectedPosts] = useState<PostSelectionItem[]>([]);
  const selectedPosts = useMemo(() => hydratedScope === scope ? posts : [], [hydratedScope, scope, posts]);
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const [activeAnalysisPostIds, setActiveAnalysisPostIds] = useState<number[] | null>(null);
  const [studioSession, setStudioSession] = useState<StudioSessionState | null>(null);

  useEffect(() => {
    setSelectedPosts(scope === null ? [] : readStoredSelection(scope));
    setHydratedScope(scope);
  }, [scope]);

  useEffect(() => {
    if (scope === null || hydratedScope !== scope) return;
    try {
      if (selectedPosts.length === 0) {
        window.sessionStorage.removeItem(STORAGE_KEY);
      } else {
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ scope, posts: selectedPosts }));
      }
    } catch {
      // Ignore storage quota or restricted browser contexts.
    }
  }, [scope, hydratedScope, selectedPosts]);

  const selectedIdsSet = useMemo(
    () => new Set(selectedPosts.map((item) => item.id)),
    [selectedPosts],
  );

  const isSelected = useCallback(
    (postId: number) => selectedIdsSet.has(postId),
    [selectedIdsSet],
  );

  const togglePost = useCallback((item: PostSelectionItem) => {
    setSelectedPosts((prev) => {
      if (prev.some((entry) => entry.id === item.id)) {
        setSelectionNotice(null);
        return prev.filter((entry) => entry.id !== item.id);
      }
      if (prev.length >= MAX_SELECTED_POSTS) {
        setSelectionNotice(
          `Можно выбрать максимум ${MAX_SELECTED_POSTS} публикаций для одного разбора.`,
        );
        return prev;
      }
      setSelectionNotice(null);
      return [...prev, item];
    });
  }, []);

  const selectPosts = useCallback(
    (items: readonly PostSelectionItem[], openModal = false) => {
      const unique: PostSelectionItem[] = [];
      const seen = new Set<number>();
      for (const item of items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          unique.push(item);
          if (unique.length >= MAX_SELECTED_POSTS) break;
        }
      }
      setSelectedPosts(unique);
      setSelectionNotice(
        items.length > MAX_SELECTED_POSTS
          ? `Выбраны первые ${MAX_SELECTED_POSTS} публикаций (лимит подборки).`
          : null,
      );
      if (openModal && unique.length > 0) {
        setActiveAnalysisPostIds(unique.map((item) => item.id));
      }
    },
    [],
  );

  const removePost = useCallback((postId: number) => {
    setSelectionNotice(null);
    setSelectedPosts((prev) => prev.filter((item) => item.id !== postId));
  }, []);

  const clearSelection = useCallback(() => {
    setSelectionNotice(null);
    setSelectedPosts([]);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const resetSelection = () => {
      setSelectionNotice(null);
      setSelectedPosts([]);
      setActiveAnalysisPostIds(null);
      setStudioSession(null);
      setEdits({});
      try {
        window.sessionStorage.removeItem(STORAGE_KEY);
      } catch {
        // Ignore restricted storage contexts.
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === logoutKey) resetSelection();
    };
    window.addEventListener('tgmon:niche-changed', resetSelection);
    window.addEventListener(logoutKey, resetSelection);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('tgmon:niche-changed', resetSelection);
      window.removeEventListener(logoutKey, resetSelection);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const dismissNotice = useCallback(() => {
    setSelectionNotice(null);
  }, []);

  const openAnalysis = useCallback((postIds: readonly number[]) => {
    const normalized = normalizePostIds(postIds);
    if (normalized.length === 0) return;
    setActiveAnalysisPostIds(normalized);
  }, []);

  const closeAnalysis = useCallback(() => {
    setActiveAnalysisPostIds(null);
  }, []);

  const navigateToStudio = useCallback((session: StudioSessionState) => {
    setActiveAnalysisPostIds(null);
    setStudioSession(session);
    router.push('/studio');
  }, [router]);

  const openStudioWithSelection = useCallback(
    (postIds?: readonly number[]) => {
      const ids = normalizePostIds(
        postIds ?? selectedPosts.map((item) => item.id),
      );
      navigateToStudio({ referencePostIds: ids });
    },
    [navigateToStudio, selectedPosts],
  );

  const openStudioFromScratch = useCallback(() => {
    navigateToStudio({ referencePostIds: [] });
  }, [navigateToStudio]);

  const openStudioForDraft = useCallback((draft: PostDraftItem) => {
    setActiveAnalysisPostIds(null);
    setStudioSession(null);
    router.push(`/studio?id=${draft.id}`);
  }, [router]);

  const openStudioWithBrief = useCallback(
    (payload: Omit<StudioSessionState, 'draft'>) => {
      navigateToStudio({
        ...payload,
        referencePostIds: payload.referencePostIds
          ? normalizePostIds(payload.referencePostIds)
          : [],
      });
    },
    [navigateToStudio],
  );

  const closeStudio = useCallback(() => {
    setStudioSession(null);
  }, []);

  const value = useMemo<PostSelectionContextValue>(
    () => ({
      boardState: [edits, setEdits],
      selectedPosts,
      maxPosts: MAX_SELECTED_POSTS,
      selectionNotice,
      isSelected,
      togglePost,
      selectPosts,
      removePost,
      clearSelection,
      dismissNotice,
      activeAnalysisPostIds,
      openAnalysis,
      closeAnalysis,
      studioSession,
      openStudioWithSelection,
      openStudioFromScratch,
      openStudioForDraft,
      openStudioWithBrief,
      closeStudio,
    }),
    [
      edits,
      selectedPosts,
      selectionNotice,
      isSelected,
      togglePost,
      selectPosts,
      removePost,
      clearSelection,
      dismissNotice,
      activeAnalysisPostIds,
      openAnalysis,
      closeAnalysis,
      studioSession,
      openStudioWithSelection,
      openStudioFromScratch,
      openStudioForDraft,
      openStudioWithBrief,
      closeStudio,
    ],
  );

  const isSuppressedRoute = SUPPRESSED_PREFIXES.some((prefix) => pathname.startsWith(prefix));

  return (
    <PostSelectionContext.Provider value={value}>
      {children}
      {!isSuppressedRoute && <PostSelectionTray />}
      {!isSuppressedRoute && <PostAnalysisModal />}
    </PostSelectionContext.Provider>
  );
}

export function usePostSelection(): PostSelectionContextValue {
  return useContext(PostSelectionContext);
}
