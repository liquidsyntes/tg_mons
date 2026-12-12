import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { verifyBearerToken } from '../auth';
import { prisma } from '../prisma';
import { logger } from '../logger';
import { AiOperationError, canonicalHash, operationContext, reserveOperation } from './store';
import { parseAnalyzePostIds } from '../metrics/post-anatomy';
import { isValidTargetFormat, parsePositiveIntId, parseReferencePostIds } from '../post-drafts';
import { resolveRequestNiche } from '../user-niches';
import { AI_DAYS_ERROR, isValidAiDays, parseAiRecordId } from './payload';

const MAX_POST_ACCESS_CHECK = 20;
const STUDIO_TRANSFORM_ACTIONS = new Set([
  'shorten',
  'punch_hook',
  'adapt_voice',
  'add_cta',
  'structure_bullets',
]);

function validateKindPayload(kind: string, body: Record<string, unknown>): string | null {
  if (kind === 'summary' || kind === 'audience' || kind === 'compare' || kind === 'content-gap') {
    if (body.days !== undefined && !isValidAiDays(body.days)) return AI_DAYS_ERROR;
  }
  switch (kind) {
    case 'summary':
    case 'audience':
    case 'compare':
    case 'super-report':
    case 'persona':
    case 'metrics-explainer':
      if (parseAiRecordId(body.channelId) === null) return 'Укажите корректный channelId';
      break;
    case 'action-plan':
      if (parseAiRecordId(body.reportId) === null) return 'Необходимо указать ID отчета.';
      break;
    case 'compare-reports':
      if (parseAiRecordId(body.reportId1) === null || parseAiRecordId(body.reportId2) === null) {
        return 'Необходимо указать два ID отчетов для сравнения.';
      }
      break;
  }
  if (kind === 'post-analysis' && parseAnalyzePostIds(body.postIds) === null) {
    return 'Выберите от 1 до 5 публикаций для AI-разбора';
  }
  if (kind === 'post-draft') {
    const refs = parseReferencePostIds(body.referencePostIds);
    if (!refs.valid) return refs.error;
    const hasTopic = typeof body.topic === 'string' && body.topic.trim().length > 0;
    if (refs.ids.length === 0 && !hasTopic) {
      return 'Укажите тему поста или выберите от 1 до 5 референсных постов';
    }
    if (body.targetFormat !== undefined && !isValidTargetFormat(body.targetFormat)) {
      return 'Некорректный формат поста (text | media)';
    }
  }
  if (kind === 'post-transform') {
    if (typeof body.action !== 'string' || !STUDIO_TRANSFORM_ACTIONS.has(body.action)) {
      return 'Некорректное действие редактирования';
    }
    if (typeof body.draftText !== 'string' || body.draftText.trim().length === 0 || body.draftText.length > 8000) {
      return 'Добавьте текст черновика (до 8000 символов)';
    }
    if (body.targetFormat !== undefined && !isValidTargetFormat(body.targetFormat)) {
      return 'Некорректный формат поста (text | media)';
    }
  }
  return null;
}

export async function checkOperationAccess(
  userId: number | null,
  body: Record<string, unknown>,
  nicheId: number | null = null,
): Promise<boolean> {
  if (userId === null) return true;
  const nicheFilter = nicheId !== null ? { nicheId } : {};
  const channelIds = [body.channelId, body.myChannelId, body.competitorChannelId, body.channelId1, body.channelId2]
    .filter(v => v !== undefined)
    .map(Number);
  for (const id of channelIds) {
    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !(await prisma.userChannel.findFirst({ where: { userId, channelId: id, ...nicheFilter } }))
    ) {
      return false;
    }
  }
  for (const id of [body.reportId, body.reportId1, body.reportId2].filter(v => v !== undefined).map(Number)) {
    if (!Number.isSafeInteger(id) || !(await prisma.aiReport.findFirst({ where: { id, userId, ...nicheFilter } }))) {
      return false;
    }
  }
  if (body.draftId !== undefined && body.draftId !== null) {
    const draftId = parsePositiveIntId(body.draftId);
    if (!draftId || !(await prisma.postDraft.findFirst({ where: { id: draftId, userId, ...nicheFilter }, select: { id: true } }))) {
      return false;
    }
  }
  if (body.postId !== undefined || body.postIds !== undefined) {
    const rawPostIds: unknown[] = [
      ...(body.postId !== undefined ? [body.postId] : []),
      ...(body.postIds !== undefined
        ? Array.isArray(body.postIds)
          ? body.postIds
          : [NaN]
        : []),
    ];
    if (rawPostIds.length === 0) return false;
    const uniquePostIds: number[] = [];
    const seen = new Set<number>();
    for (const raw of rawPostIds) {
      if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw <= 0) return false;
      if (!seen.has(raw)) {
        seen.add(raw);
        uniquePostIds.push(raw);
      }
    }
    if (uniquePostIds.length > MAX_POST_ACCESS_CHECK) return false;
    const accessibleCount = await prisma.post.count({
      where: {
        id: { in: uniquePostIds },
        channel: {
          isActive: true,
          userChannels: { some: { userId, isActive: true, ...nicheFilter } },
        },
      },
    });
    if (accessibleCount !== uniquePostIds.length) return false;
  }
  if (body.referencePostIds !== undefined) {
    const refs = parseReferencePostIds(body.referencePostIds);
    if (!refs.valid) return false;
    if (refs.ids.length > 0) {
      const accessibleRefs = await prisma.post.count({
        where: {
          id: { in: refs.ids },
          deletedAt: null,
          channel: {
            isActive: true,
            userChannels: { some: { userId, isActive: true, ...nicheFilter } },
          },
        },
      });
      if (accessibleRefs !== refs.ids.length) return false;
    }
  }
  return true;
}
export function withAiOperation(kind: string, handler: (request: NextRequest)=>Promise<Response>) {
  return async (request: NextRequest): Promise<Response> => {
    const auth = await verifyBearerToken(request);
    if (!auth.authorized) return auth.response;
    try {
      const raw = await request.clone().text();
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      if (!parsed || typeof parsed!=='object' || Array.isArray(parsed)) return NextResponse.json({error:'Некорректные параметры'}, {status:400});
      const body = parsed as Record<string,unknown>;
      if(kind==='persona' && auth.role!=='ADMIN') return NextResponse.json({error:'Доступно только администратору'},{status:403});
      const payloadError = validateKindPayload(kind, body);
      if (payloadError) return NextResponse.json({ error: payloadError }, { status: 400 });
      let nicheId: number | null = null;
      if (auth.userId !== null) {
        const nicheCtx = await resolveRequestNiche(request, auth.userId);
        if (nicheCtx.nicheId === null) {
          return NextResponse.json({ error: 'Сначала создайте или выберите нишу' }, { status: 400 });
        }
        nicheId = nicheCtx.nicheId;
      }
      if (!await checkOperationAccess(auth.userId, body, nicheId)) return NextResponse.json({error:'Нет доступа к исходным данным'}, {status:403});
      const access = auth.userId === null ? [] : await prisma.userChannel.findMany({where:{userId:auth.userId, ...(nicheId !== null ? { nicheId } : {})},select:{channelId:true,isActive:true,isMine:true},orderBy:{channelId:'asc'}});
      const actor = auth.userId!==null ? `user:${auth.userId}` : request.headers.has('authorization') ? 'system:bearer' : 'admin:master';
      const supplied = request.headers.get('Idempotency-Key');
      if (supplied!==null && !/^[a-zA-Z0-9_-]{8,128}$/.test(supplied)) return NextResponse.json({error:'Некорректный ключ операции'}, {status:400});
      const {operation,created} = await reserveOperation(actor,auth.userId,kind,supplied ?? randomUUID(),canonicalHash({body,access,role:auth.role,...(auth.userId !== null ? { nicheId } : {})}));
      const headers = {'X-AI-Operation-Id':operation.id,'X-AI-Operation-Key':operation.key,'X-AI-Operation-State':operation.status};
      if (!created) {
        if (operation.status==='RUNNING') return NextResponse.json({operationId:operation.id,status:'RUNNING'}, {status:202,headers:{...headers,'Retry-After':'2'}});
        if (operation.status==='UNKNOWN') return NextResponse.json({operationId:operation.id,error:'Исход операции неизвестен. Автоматический повтор не выполняется.'},{status:409,headers});
        if(operation.response===null) return NextResponse.json({error:'Срок хранения результата истёк. Новая генерация требует нового ключа.'},{status:410,headers});
        return NextResponse.json(operation.response,{status:operation.httpStatus ?? 500,headers});
      }
      const heartbeat = setInterval(()=>{
        void prisma.aiOperation.updateMany({where:{id:operation.id,status:'RUNNING'},data:{expiresAt:new Date(Date.now()+120000)}}).catch(()=>logger.error('AI operation heartbeat unavailable',{operationId:operation.id}));
      },30000);
      try {
        return await operationContext.run({id:operation.id},async()=>{
          const response = await handler(request);
          if(operationContext.getStore()?.reportSaveFailed) response.headers.set('X-AI-Report-Saved','false');
          const text = await response.clone().text();
          let result: Prisma.InputJsonValue;
          try { result=JSON.parse(text) as Prisma.InputJsonValue; } catch { result={error:'Некорректный ответ операции'}; }
          const uncertain = await prisma.aiProviderCall.count({where:{operationId:operation.id,status:{in:['UNKNOWN','RUNNING']}}});
          const finalized = await prisma.aiOperation.updateMany({where:{id:operation.id,status:'RUNNING'},data:{status:uncertain?'UNKNOWN':response.ok?'SUCCEEDED':'FAILED',httpStatus:response.status,response:result}});
          if(finalized.count!==1) throw new AiOperationError('Исход операции больше не подтверждён. Повторная генерация не запущена.',409);
          response.headers.set('X-AI-Operation-Id',operation.id);
          response.headers.set('X-AI-Operation-State',uncertain?'UNKNOWN':response.ok?'SUCCEEDED':'FAILED');
          return response;
        });
      } catch (error) {
        await prisma.aiOperation.updateMany({where:{id:operation.id,status:'RUNNING'},data:{status:'UNKNOWN'}}).catch(()=>logger.error('AI operation finalization unavailable',{operationId:operation.id}));
        throw error;
      } finally { clearInterval(heartbeat); }
    } catch (error) {
      if (error instanceof SyntaxError) return NextResponse.json({error:'Некорректный JSON'},{status:400});
      if (error instanceof AiOperationError) return NextResponse.json({error:error.message},{status:error.status,headers:error.retryAfter?{'Retry-After':String(error.retryAfter)}:undefined});
      logger.error('AI operation unavailable');
      return NextResponse.json({error:'Не удалось подтвердить состояние AI-операции. Повторная генерация не запущена.'},{status:503});
    }
  };
}
