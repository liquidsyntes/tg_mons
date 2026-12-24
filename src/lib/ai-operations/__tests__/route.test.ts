import {it,expect,vi,beforeEach} from 'vitest';
import {NextRequest,NextResponse} from 'next/server';
const mocks=vi.hoisted(()=>({auth:vi.fn(),resolveNiche:vi.fn(),channel:vi.fn(),channels:vi.fn(),report:vi.fn(),postDraftFindFirst:vi.fn(),postCount:vi.fn(),reserve:vi.fn(),update:vi.fn(),count:vi.fn()}));
vi.mock('@/lib/auth',()=>({verifyBearerToken:mocks.auth}));
vi.mock('@/lib/user-niches',()=>({resolveRequestNiche:mocks.resolveNiche}));
vi.mock('@/lib/prisma',()=>({prisma:{userChannel:{findFirst:mocks.channel,findMany:mocks.channels},aiReport:{findFirst:mocks.report},postDraft:{findFirst:mocks.postDraftFindFirst},post:{count:mocks.postCount},aiOperation:{updateMany:mocks.update},aiProviderCall:{count:mocks.count}}}));
vi.mock('../store',async original=>({...await original<typeof import('../store')>(),reserveOperation:mocks.reserve}));
import {checkOperationAccess,withAiOperation} from '../route';
import { AiOperationError } from '../store';
beforeEach(()=>{vi.clearAllMocks();mocks.auth.mockResolvedValue({authorized:true,userId:1,role:'USER'});mocks.resolveNiche.mockImplementation(async(_req:unknown,userId:number|null)=>({userId,nicheId:userId!==null?1:null,niche:userId!==null?{id:1,userId,name:'Основная ниша'}:null}));mocks.channel.mockResolvedValue({});mocks.channels.mockResolvedValue([{channelId:1,isActive:true,isMine:false}]);mocks.postCount.mockResolvedValue(0);mocks.count.mockResolvedValue(0);mocks.update.mockResolvedValue({count:1});});
const request=(body:unknown={channelId:1})=>new NextRequest('http://localhost/api/ai/summary',{method:'POST',headers:{'Idempotency-Key':'abcdefgh'},body:JSON.stringify(body)});
it('returns stored results without rerunning the handler and checks source access first',async()=>{
 const handler=vi.fn().mockResolvedValue(NextResponse.json({summary:'new'}));
 mocks.reserve.mockResolvedValue({created:false,operation:{id:'op',key:'abcdefgh',status:'SUCCEEDED',response:{summary:'saved'},httpStatus:200}});
 expect(await (await withAiOperation('summary',handler)(request())).json()).toEqual({summary:'saved'});expect(handler).not.toHaveBeenCalled();
 mocks.channel.mockResolvedValue(null);
 expect((await withAiOperation('summary',handler)(request())).status).toBe(403);
});
it('returns the original action key when joining an in-flight request',async()=>{
 mocks.reserve.mockResolvedValue({created:false,operation:{id:'op',key:'original-key',status:'RUNNING'}});
 const response=await withAiOperation('summary',vi.fn())(request());
 expect(response.status).toBe(202);expect(response.headers.get('X-AI-Operation-Key')).toBe('original-key');
});
it('returns the active scan only to its owner and a private conflict to the worker', async () => {
 const handler = vi.fn();
 const scan = withAiOperation('events-scan', handler);
 const scanUrl = 'http://localhost/api/events/scan';
 const message = 'Сканирование событий уже выполняется. Повторите попытку позже.';
 mocks.reserve.mockResolvedValueOnce({created:false,operation:{id:'scan',key:'active-scan',status:'RUNNING'}})
   .mockRejectedValueOnce(new AiOperationError(message, 409, 15));

 const repeat = await scan(new NextRequest(scanUrl, {method:'POST'}));
 expect(repeat.status).toBe(202);
 expect(await repeat.json()).toEqual({operationId:'scan',status:'RUNNING'});
 expect(repeat.headers.get('Retry-After')).toBe('2');
 expect(repeat.headers.get('X-AI-Operation-Key')).toBe('active-scan');
 expect(mocks.reserve).toHaveBeenLastCalledWith('user:1', 1, 'events-scan', expect.any(String), expect.any(String));

 mocks.auth.mockResolvedValueOnce({authorized:true,userId:null,role:'ADMIN'});
 const conflict = await scan(new NextRequest(scanUrl, {method:'POST',headers:{Authorization:'Bearer test-collect-token'}}));
 expect(mocks.reserve).toHaveBeenLastCalledWith('system:bearer', null, 'events-scan', expect.any(String), expect.any(String));
 expect(conflict.status).toBe(409);
 expect(await conflict.json()).toEqual({error:message});
 expect(conflict.headers.get('Retry-After')).toBe('15');
 expect(conflict.headers.has('X-AI-Operation-Id')).toBe(false);
 expect(conflict.headers.has('X-AI-Operation-Key')).toBe(false);
 expect(conflict.headers.has('X-AI-Operation-State')).toBe(false);
 expect(handler).not.toHaveBeenCalled();
});
it('does not expose another user report or allow downgraded persona replay',async()=>{
 mocks.report.mockResolvedValue(null);
 expect((await withAiOperation('action-plan',vi.fn())(request({reportId:3}))).status).toBe(403);
 expect((await withAiOperation('persona',vi.fn())(request())).status).toBe(403);
 expect(mocks.reserve).not.toHaveBeenCalled();
});
it('does not invoke handler after unknown outcomes',async()=>{
 mocks.reserve.mockResolvedValue({created:false,operation:{id:'op',key:'abcdefgh',status:'UNKNOWN'}});
 const handler=vi.fn();expect((await withAiOperation('summary',handler)(request())).status).toBe(409);expect(handler).not.toHaveBeenCalled();
});
it.each(['summary', 'audience', 'compare', 'content-gap'])('rejects invalid days before reservation for %s', async (kind) => {
  const handler = vi.fn();
  const post = withAiOperation(kind, handler);

  for (const days of ['abc', '7', null, 0, -5, 1.5, 91, 999, {}]) {
    const response = await post(request({ channelId: 1, days }));
    expect(response.status).toBe(400);
    expect(response.headers.has('X-AI-Operation-Id')).toBe(false);
  }
  expect(mocks.resolveNiche).not.toHaveBeenCalled();
  expect(mocks.reserve).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(handler).not.toHaveBeenCalled();
});

it.each([
  ['summary', 'channelId'],
  ['audience', 'channelId'],
  ['compare', 'channelId'],
  ['super-report', 'channelId'],
  ['persona', 'channelId'],
  ['metrics-explainer', 'channelId'],
  ['action-plan', 'reportId'],
  ['compare-reports', 'reportId1'],
  ['compare-reports', 'reportId2'],
])('%s rejects invalid %s before reservation', async (kind, field) => {
  mocks.auth.mockResolvedValue({ authorized: true, userId: null, role: 'ADMIN' });
  const handler = vi.fn();
  const post = withAiOperation(kind, handler);

  for (const id of [undefined, null, 0, -1, 1.5, true, [1], '1e2', 2_147_483_648, '9007199254740992']) {
    const response = await post(request({ reportId1: 1, reportId2: 2, [field]: id }));
    expect(response.status).toBe(400);
  }
  expect(mocks.reserve).not.toHaveBeenCalled();
  expect(handler).not.toHaveBeenCalled();
});

it('accepts corrected input with the same idempotency key', async () => {
  const handler = vi.fn().mockImplementation(async () => NextResponse.json({ summary: 'new' }));
  const post = withAiOperation('summary', handler);
  mocks.reserve.mockResolvedValue({ created: true, operation: { id: 'op', key: 'abcdefgh', status: 'RUNNING' } });

  expect((await post(request({ channelId: 1, days: 'abc' }))).status).toBe(400);
  expect(mocks.reserve).not.toHaveBeenCalled();
  const result = await post(request({ channelId: '2147483647', days: 90 }));
  expect(result.status).toBe(200);
  expect(result.headers.get('X-AI-Operation-State')).toBe('SUCCEEDED');
  expect(mocks.reserve).toHaveBeenCalledWith('user:1', 1, 'summary', 'abcdefgh', expect.any(String));
  expect(mocks.channel).toHaveBeenCalledWith({ where: { userId: 1, channelId: 2_147_483_647, nicheId: 1 } });
  expect(handler).toHaveBeenCalledTimes(1);
});

it('preserves 403 for persona requests from a USER with malformed input', async () => {
  const response = await withAiOperation('persona', vi.fn())(request({ channelId: 0 }));
  expect(response.status).toBe(403);
  expect(mocks.reserve).not.toHaveBeenCalled();
});

it('stores a fresh result and refuses to claim success if its lease was lost',async()=>{
 mocks.reserve.mockResolvedValue({created:true,operation:{id:'op',key:'abcdefgh',status:'RUNNING'}});
 const handler=vi.fn().mockImplementation(async()=>NextResponse.json({summary:'new'}));
 expect((await withAiOperation('summary',handler)(request())).status).toBe(200);
 expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:'SUCCEEDED',response:{summary:'new'}})}));
 mocks.update.mockResolvedValue({count:0});
 expect((await withAiOperation('summary',handler)(request())).status).toBe(409);
});
it('does not invoke a handler when admission cannot be recorded',async()=>{
 mocks.reserve.mockRejectedValue(new Error('database unavailable'));
 const handler=vi.fn();
 expect((await withAiOperation('summary',handler)(request())).status).toBe(503);
 expect(handler).not.toHaveBeenCalled();
});
it('validates postIds before reserving and enforces post UserChannel access for post-analysis',async()=>{
 const handler=vi.fn().mockResolvedValue(NextResponse.json({analysis:{}}));
 expect((await withAiOperation('post-analysis',handler)(request({postIds:[]}))).status).toBe(400);
 expect((await withAiOperation('post-analysis',handler)(request({postIds:[1,2,3,4,5,6]}))).status).toBe(400);
 expect(mocks.reserve).not.toHaveBeenCalled();

 mocks.postCount.mockResolvedValueOnce(1);
 expect((await withAiOperation('post-analysis',handler)(request({postIds:[10,20]}))).status).toBe(403);
 expect(mocks.reserve).not.toHaveBeenCalled();

 mocks.postCount.mockResolvedValueOnce(2);
 mocks.reserve.mockResolvedValueOnce({created:true,operation:{id:'op2',key:'abcdefgh',status:'RUNNING'}});
 expect((await withAiOperation('post-analysis',handler)(request({postIds:[10,20]}))).status).toBe(200);
 expect(handler).toHaveBeenCalledTimes(1);
});
it('validates post-draft and post-transform payloads and enforces draftId and referencePostIds access',async()=>{
 const handler=vi.fn().mockResolvedValue(NextResponse.json({ok:true}));
 expect((await withAiOperation('post-draft',handler)(request({referencePostIds:[],topic:''}))).status).toBe(400);
 expect((await withAiOperation('post-transform',handler)(request({action:'invalid',draftText:'abc'}))).status).toBe(400);
 expect((await withAiOperation('post-transform',handler)(request({action:'shorten',draftText:'  '}))).status).toBe(400);

 mocks.postDraftFindFirst.mockResolvedValueOnce(null);
 expect((await withAiOperation('post-draft',handler)(request({draftId:12,topic:'Тема поста'}))).status).toBe(403);

 mocks.postDraftFindFirst.mockResolvedValueOnce({id:12});
 mocks.postCount.mockResolvedValueOnce(0);
 expect((await withAiOperation('post-draft',handler)(request({draftId:12,referencePostIds:[44]}))).status).toBe(403);

 mocks.postDraftFindFirst.mockResolvedValueOnce({id:12});
 mocks.reserve.mockResolvedValueOnce({created:true,operation:{id:'op3',key:'abcdefgh',status:'RUNNING'}});
 expect((await withAiOperation('post-draft',handler)(request({draftId:12,topic:'Пост с нуля',referencePostIds:[]}))).status).toBe(200);
 expect(handler).toHaveBeenCalledTimes(1);
});
it('requires an active niche for user sessions and isolates operation access and hash by nicheId',async()=>{
 const handler=vi.fn().mockResolvedValue(NextResponse.json({ok:true}));
 mocks.resolveNiche.mockResolvedValueOnce({userId:1,nicheId:null,niche:null});
 expect((await withAiOperation('trends',handler)(request({}))).status).toBe(400);
 expect(mocks.reserve).not.toHaveBeenCalled();

 mocks.channel.mockResolvedValueOnce(null);
 expect(await checkOperationAccess(1,{channelId:5},2)).toBe(false);
 expect(mocks.channel).toHaveBeenCalledWith({where:{userId:1,channelId:5,nicheId:2}});

 mocks.reserve.mockResolvedValue({created:true,operation:{id:'op4',key:'abcdefgh',status:'RUNNING'}});
 mocks.resolveNiche.mockResolvedValueOnce({userId:1,nicheId:1,niche:{id:1}});
 await withAiOperation('trends',handler)(request({}));
 const hashNiche1=mocks.reserve.mock.calls.at(-1)?.[4];

 mocks.resolveNiche.mockResolvedValueOnce({userId:1,nicheId:2,niche:{id:2}});
 await withAiOperation('trends',handler)(request({}));
 const hashNiche2=mocks.reserve.mock.calls.at(-1)?.[4];

 expect(hashNiche1).not.toBe(hashNiche2);
 expect(mocks.channels).toHaveBeenLastCalledWith(expect.objectContaining({where:{userId:1,nicheId:2}}));
});

it('rejects invalid Studio inputs and stale editor scopes before reservation', async () => {
  const handler = vi.fn();
  const turn = { instruction: 'Вопрос', summary: 'Ответ' };
  for (const invalid of [
    { instruction: '  ' }, { instruction: 'x'.repeat(1001) }, { instruction: 42 }, { action: 'constructor' },
    { mode: 'advice', action: 'shorten' }, { mode: 'other' }, { dialogue: [null] },
    { dialogue: Array(5).fill(turn) }, { dialogue: [{ ...turn, summary: 'x'.repeat(2001) }] },
    { dialogue: [{ ...turn, note: 'Не отправлять' }] }, { proposal: 'a'.repeat(8001) },
    { brief: { note: 'Личное' } }, { draftText: 'x'.repeat(8001) }, { draftId: -1 },
  ]) {
    expect((await withAiOperation('post-transform', handler)(request({ instruction: 'Задание', draftText: 'Пост', ...invalid }))).status).toBe(400);
  }
  for (const invalid of [{ draftText: 'x'.repeat(8001) }, { topic: 'x'.repeat(601) }, { dialogue: {} }, { brief: { goal: 1 } }]) {
    expect((await withAiOperation('post-draft', handler)(request({ topic: 'Тема', ...invalid }))).status).toBe(400);
  }
  for (const header of ['X-Studio-User', 'X-Niche-Id']) {
    const req = request({ instruction: 'Задание' });
    req.headers.set(header, '999');
    expect((await withAiOperation('post-transform', handler)(req)).status).toBe(403);
  }
  expect(mocks.reserve).not.toHaveBeenCalled();
  expect(handler).not.toHaveBeenCalled();
});

it('stores no dialogue response and never reruns a completed private operation', async () => {
  const handler = vi.fn().mockResolvedValue(NextResponse.json({ result: { summary: 'Приватный ответ' } }));
  const operation = { id: 'op', key: 'abcdefgh', response: null };
  mocks.reserve.mockResolvedValueOnce({ created: true, operation: { ...operation, status: 'RUNNING' } })
    .mockResolvedValueOnce({ created: false, operation: { ...operation, status: 'SUCCEEDED' } });
  const run = withAiOperation('post-transform', handler);
  const body = { instruction: 'x'.repeat(1000), dialogue: Array(4).fill({ instruction: 'Задание', summary: 'Ответ' }) };
  expect((await run(request(body))).status).toBe(200);
  expect(mocks.update.mock.calls[0][0].data.response).toBeUndefined();
  expect((await run(request(body))).status).toBe(410);
  expect(handler).toHaveBeenCalledOnce();
});

it('rejects unsafe or ambiguous fragment requests before reservation', async () => {
  const handler = vi.fn();
  const run = withAiOperation('post-transform', handler);
  const body = { draftText: '<b>😀</b>', mode: 'fragment', instruction: 'Замени', selection: { start: 3, end: 5 } };
  for (const invalid of [
    { selection: null }, { selection: undefined }, { selection: { start: '3', end: 5 } },
    { selection: { start: 3, end: 4 } }, { selection: { start: 1, end: 5 } },
    { selection: { start: 3, end: 3 } }, { mode: 'edit' }, { mode: 'advice' },
    { action: 'shorten' }, { instruction: ' ' }, { draftText: 'x'.repeat(8001) },
  ]) {
    expect((await run(request({ ...body, ...invalid }))).status).toBe(400);
  }
  expect((await withAiOperation('post-draft', handler)(request({ ...body, topic: 'Тема' }))).status).toBe(400);
  expect(mocks.reserve).not.toHaveBeenCalled();
  expect(handler).not.toHaveBeenCalled();
});
