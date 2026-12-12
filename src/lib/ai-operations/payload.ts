import { parsePositiveIntId } from '../post-drafts';

export const AI_DAYS_ERROR = 'days должен быть целым числом от 1 до 90';

export function isValidAiDays(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 90;
}

export function parseAiRecordId(value: unknown): number | null {
  const id = parsePositiveIntId(value);
  // Channel.id and AiReport.id are PostgreSQL integer columns.
  return id !== null && id <= 2_147_483_647 ? id : null;
}
