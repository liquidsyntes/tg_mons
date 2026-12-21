import { parseStudioSelection } from '../studio-fragment';
import { BRIEF_LIMITS } from '../draft-brief';
import {
  isValidTargetFormat, MAX_DRAFT_TEXT_LENGTH, parseDraftBrief, parsePositiveIntId, parseReferencePostIds,
} from '../post-drafts';
import { STUDIO_ACTIONS, STUDIO_LIMITS, type PostStudioTransformAction, type StudioTurn } from '../types';

function validText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && !value.includes('\0');
}

function validTurn(value: unknown): value is StudioTurn {
  return !!value && typeof value === 'object' && Object.keys(value).length === 2 &&
    'instruction' in value && validText(value.instruction, STUDIO_LIMITS.instruction) && !!value.instruction.trim() &&
    'summary' in value && validText(value.summary, STUDIO_LIMITS.summary) && !!value.summary.trim();
}

function validAction(value: unknown): value is PostStudioTransformAction {
  return typeof value === 'string' && Object.hasOwn(STUDIO_ACTIONS, value);
}

export function parseStudioInput(kind: 'post-draft' | 'post-transform', body: Record<string, unknown>) {
  const { draftId, targetFormat = 'text', draftText = '', dialogue = [], proposal, instruction, action, mode = 'edit' } = body;
  if (draftId !== undefined && draftId !== null && !parsePositiveIntId(draftId)) return { error: 'Некорректный ID черновика' };
  if (!isValidTargetFormat(targetFormat)) return { error: 'Некорректный формат поста (text | media)' };
  if (!validText(draftText, MAX_DRAFT_TEXT_LENGTH)) return { error: 'Допустимо до 8000 символов черновика' };
  if (!Array.isArray(dialogue) || dialogue.length > STUDIO_LIMITS.turns || !dialogue.every(validTurn)) {
    return { error: 'Некорректный контекст диалога' };
  }
  if (proposal !== undefined && (!validText(proposal, MAX_DRAFT_TEXT_LENGTH) || !proposal.trim())) {
    return { error: 'Некорректный текст предложения' };
  }
  const brief = parseDraftBrief(body.brief);
  if (!brief.valid) return { error: brief.error };
  const context = { targetFormat, draftText, dialogue, proposal, brief: brief.value };
  if (body.selection !== undefined && mode !== 'fragment') return { error: 'Укажите режим правки фрагмента' };
  if (kind === 'post-draft') {
    const refs = parseReferencePostIds(body.referencePostIds);
    if (!refs.valid) return { error: refs.error };
    const { topic = brief.value.topic ?? '', angle = brief.value.angle } = body;
    if (!validText(topic, BRIEF_LIMITS.topic) || (angle !== undefined && !validText(angle, BRIEF_LIMITS.angle))) {
      return { error: 'Некорректная тема или угол подачи' };
    }
    if (!refs.ids.length && !topic.trim()) return { error: 'Укажите тему поста или выберите от 1 до 5 референсных постов' };
    if (action !== undefined || instruction !== undefined || body.mode !== undefined) return { error: 'Для инструкции используйте редактирование' };
    return { kind, ...context, topic: topic.trim(), angle: angle?.trim(), referencePostIds: refs.ids };
  }
  if (action !== undefined && !validAction(action)) return { error: 'Некорректное действие редактирования' };
  if ((mode !== 'edit' && mode !== 'advice' && mode !== 'fragment') || (mode !== 'edit' && action)) return { error: 'Некорректный режим' };
  if (instruction !== undefined && !validText(instruction, STUDIO_LIMITS.instruction)) {
    return { error: 'Допустимо до 1000 символов инструкции' };
  }
  if (!action && !instruction?.trim()) return { error: 'Добавьте инструкцию' };
  if (action && !draftText.trim() && !proposal) return { error: 'Добавьте текст черновика' };
  const fragment = mode === 'fragment' ? parseStudioSelection(draftText, body.selection) : undefined;
  if (fragment && 'error' in fragment) return { error: fragment.error };
  return { kind, ...context, action, instruction: instruction?.trim(), advice: mode === 'advice', selection: fragment?.selection };
}
