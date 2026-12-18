import { BRIEF_LIMITS } from './draft-brief';
import { isValidContentPlanStatus } from './metrics/content-plan';
import type { PostDraftItem } from './types';

export type StudioFields = Pick<PostDraftItem, 'draftText' | 'brief' | 'targetFormat' | 'status'> & {
  title: string;
  note: string;
  plannedForLocal: string;
  referencePostIds: number[];
};

export interface StudioBackup {
  fields: StudioFields;
  revision: number | null;
  creationKey: string;
  conflict: boolean;
  sourceAnalysisId?: number | null;
}

const prefix = 'tgmon:studio:v1:';
export const logoutKey = 'tgmon:studio:logout';

export function backupPrefix(scope: { userId: number; nicheId: number }, id: number | null) {
  return `${prefix}${scope.userId}:${scope.nicheId}:${id ?? 'new'}:`;
}

export function readBackups(scope: { userId: number; nicheId: number }, id: number | null) {
  const start = backupPrefix(scope, id);
  return Object.keys(localStorage).filter(key => key.startsWith(start)).flatMap(key => {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    try {
      const backup: StudioBackup = JSON.parse(raw);
      const { fields, revision, creationKey, sourceAnalysisId } = backup;
      if (!fields || typeof creationKey !== 'string' ||
          (id ? !Number.isSafeInteger(revision) : revision !== null) ||
          (sourceAnalysisId != null && !Number.isSafeInteger(sourceAnalysisId)) ||
          ![fields.draftText, fields.title, fields.note, fields.plannedForLocal].every(v => typeof v === 'string') ||
          !isValidContentPlanStatus(fields.status) || !['text', 'media'].includes(fields.targetFormat) ||
          !Array.isArray(fields.referencePostIds) || !fields.referencePostIds.every(Number.isSafeInteger) ||
          !fields.brief || typeof fields.brief !== 'object' || Array.isArray(fields.brief) ||
          !Object.entries(fields.brief).every(([k, v]) => Object.hasOwn(BRIEF_LIMITS, k) && typeof v === 'string')) return [];
      return [{ key, raw, backup }];
    } catch {
      return [];
    }
  });
}

export function clearStudioOnLogout(event: SubmitEvent) {
  if (!(event.target instanceof HTMLFormElement) || event.target.getAttribute('action') !== '/api/auth/logout') return;
  try {
    const keys = Object.keys(localStorage).filter(key => key.startsWith(prefix));
    if (keys.length && !window.confirm('При выходе локальные копии Студии будут удалены. Выйти?')) {
      event.preventDefault();
      return;
    }
    window.dispatchEvent(new Event(logoutKey));
    keys.forEach(key => localStorage.removeItem(key));
    localStorage.setItem(logoutKey, crypto.randomUUID());
  } catch {
    if (!window.confirm('Не удалось проверить или очистить локальные копии. Выйти?')) event.preventDefault();
  }
}
