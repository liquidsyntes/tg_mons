'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import type { PostDraftItem, PostSelectionItem } from '@/lib/types';
import { PostSelectionTray } from './PostSelectionTray';
import { PostAnalysisModal } from './PostAnalysisModal';
import { PostStudioModal } from './PostStudioModal';

export const MAX_SELECTED_POSTS = 5;
const STORAGE_KEY = 'tgmon:post-selection:v1';
const SUPPRESSED_PREFIXES = ['/login', '/pending', '/about', '/niches'] as const;

export interface StudioSessionState {
  draft?: PostDraftItem;
  referencePostIds?: number[];
  initialTitle?: string;
  initialDraftText?: string;
  initialTopic?: string;
  sourceAnalysisId?: number | null;
}

export interface PostSelectionContextValue {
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

function readStoredSelection(): PostSelectionItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: PostSelectionItem[] = [];
    const seen = new Set<number>();
    for (const item of parsed) {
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
  const pathname = usePathname() ?? '';
  const [selectedPosts, setSelectedPosts] = useState<PostSelectionItem[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const [activeAnalysisPostIds, setActiveAnalysisPostIds] = useState<number[] | null>(null);
  const [studioSession, setStudioSession] = useState<StudioSessionState | null>(null);

  useEffect(() => {
    setSelectedPosts(readStoredSelection());
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated || typeof window === 'undefined') return;
    try {
      if (selectedPosts.length === 0) {
        window.sessionStorage.removeItem(STORAGE_KEY);
      } else {
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(selectedPosts));
      }
    } catch {
      // Ignore storage quota or restricted browser contexts.
    }
  }, [hydrated, selectedPosts]);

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
    const handleNicheChanged = () => {
      setSelectionNotice(null);
      setSelectedPosts([]);
      setActiveAnalysisPostIds(null);
      setStudioSession(null);
      try {
        window.sessionStorage.removeItem(STORAGE_KEY);
      } catch {
        // Ignore restricted storage contexts.
      }
    };
    window.addEventListener('tgmon:niche-changed', handleNicheChanged);
    return () => window.removeEventListener('tgmon:niche-changed', handleNicheChanged);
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

  const openStudioWithSelection = useCallback(
    (postIds?: readonly number[]) => {
      const ids = normalizePostIds(
        postIds ?? selectedPosts.map((item) => item.id),
      );
      setActiveAnalysisPostIds(null);
      setStudioSession({ referencePostIds: ids });
    },
    [selectedPosts],
  );

  const openStudioFromScratch = useCallback(() => {
    setActiveAnalysisPostIds(null);
    setStudioSession({ referencePostIds: [] });
  }, []);

  const openStudioForDraft = useCallback((draft: PostDraftItem) => {
    setActiveAnalysisPostIds(null);
    setStudioSession({ draft });
  }, []);

  const openStudioWithBrief = useCallback(
    (payload: Omit<StudioSessionState, 'draft'>) => {
      setActiveAnalysisPostIds(null);
      setStudioSession({
        ...payload,
        referencePostIds: payload.referencePostIds
          ? normalizePostIds(payload.referencePostIds)
          : [],
      });
    },
    [],
  );

  const closeStudio = useCallback(() => {
    setStudioSession(null);
  }, []);

  const value = useMemo<PostSelectionContextValue>(
    () => ({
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
      {!isSuppressedRoute && <PostStudioModal />}
    </PostSelectionContext.Provider>
  );
}

export function usePostSelection(): PostSelectionContextValue {
  return useContext(PostSelectionContext);
}
