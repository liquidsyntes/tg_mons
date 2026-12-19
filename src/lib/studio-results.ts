import {
  STUDIO_LIMITS, type StudioAdvice, type PostDraftVariants, type PostStudioDraftAiResult, type PostStudioTransformAiResult,
} from './types';

export function studioResultError(value: unknown): string {
  return value && typeof value === 'object' && 'draftText' in value &&
    typeof value.draftText === 'string' && value.draftText.length > 8000
    ? 'Предложение превышает лимит хранения в 8000 символов с разметкой.'
    : 'Некорректный ответ редактора. Исходный текст не изменён.';
}

function validSummary(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= STUDIO_LIMITS.summary;
}

export function isStudioAdvice(value: unknown): value is StudioAdvice {
  return !!value && typeof value === 'object' && 'kind' in value && value.kind === 'advice' &&
    !('draftText' in value) && 'summary' in value && validSummary(value.summary) &&
    'channelVoiceNotes' in value && isStringArray(value.channelVoiceNotes);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

export function isStudioVariants(value: unknown): value is PostDraftVariants {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  if (!isStringArray(r.hooks) || !isStringArray(r.ctas) ||
      (r.channelVoiceNotes !== undefined && !isStringArray(r.channelVoiceNotes)) ||
      (r.checklist !== undefined && !isStringArray(r.checklist))) return false;
  if (r.alternatives === undefined) return true;
  if (!Array.isArray(r.alternatives)) return false;
  return r.alternatives.every(alt => {
    if (!alt || typeof alt !== 'object' || Array.isArray(alt)) return false;
    const item = alt as Record<string, unknown>;
    return (
      typeof item.angle === 'string' &&
      typeof item.title === 'string' &&
      typeof item.draftText === 'string' &&
      item.draftText.trim().length > 0
    );
  });
}

export function isPostStudioDraftAiResult(value: unknown): value is PostStudioDraftAiResult {
  return isStudioVariants(value) && 'title' in value && typeof value.title === 'string' && !!value.title.trim() &&
    'draftText' in value && typeof value.draftText === 'string' && !!value.draftText.trim() && value.draftText.length <= 8000 &&
    (!('summary' in value) || value.summary === undefined || validSummary(value.summary)) &&
    !!value.alternatives && !!value.channelVoiceNotes && !!value.checklist;
}

export function isPostStudioTransformAiResult(
  value: unknown,
  expectedAction: PostStudioTransformAiResult['action'],
): value is PostStudioTransformAiResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  return (
    (r.action === undefined || r.action === expectedAction) &&
    typeof r.draftText === 'string' &&
    r.draftText.trim().length > 0 &&
    r.draftText.length <= 8000 && validSummary(r.summary) &&
    (r.channelVoiceNotes === undefined || isStringArray(r.channelVoiceNotes)) &&
    isStringArray(r.hooks) &&
    isStringArray(r.ctas)
  );
}
