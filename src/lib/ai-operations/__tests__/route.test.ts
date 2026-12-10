import {it,expect,vi,beforeEach} from 'vitest';
import {NextRequest,NextResponse} from 'next/server';
const mocks=vi.hoisted(()=>({auth:vi.fn(),resolveNiche:vi.fn(),channel:vi.fn(),channels:vi.fn(),report:vi.fn(),postDraftFindFirst:vi.fn(),postCount:vi.fn(),reserve:vi.fn(),update:vi.fn(),count:vi.fn()}));
vi.mock('@/lib/auth',()=>({verifyBearerToken:mocks.auth}));
vi.mock('@/lib/user-niches',()=>({resolveRequestNiche:mocks.resolveNiche}));
vi.mock('@/lib/prisma',()=>({prisma:{userChannel:{findFirst:mocks.channel,findMany:mocks.channels},aiReport:{findFirst:mocks.report},postDraft:{findFirst:mocks.postDraftFindFirst},post:{count:mocks.postCount},aiOperation:{updateMany:mocks.update},aiProviderCall:{count:mocks.count}}}));
vi.mock('../store',async original=>({...await original<typeof import('../store')>(),reserveOperation:mocks.reserve}));
import {checkOperationAccess,withAiOperation} from '../route';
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
it('passes separate actors for manual and scheduled event scans', async () => {
 const scan = withAiOperation('events-scan', vi.fn());
 const scanUrl = 'http://localhost/api/events/scan';
 mocks.reserve.mockResolvedValue({created:false,operation:{id:'scan',key:'active-scan',status:'RUNNING'}});

 expect((await scan(new NextRequest(scanUrl, {method:'POST'}))).status).toBe(202);
 expect(mocks.reserve).toHaveBeenLastCalledWith('user:1', 1, 'events-scan', expect.any(String), expect.any(String));

 mocks.auth.mockResolvedValueOnce({authorized:true,userId:null,role:'ADMIN'});
 expect((await scan(new NextRequest(scanUrl, {method:'POST',headers:{Authorization:'Bearer test-collect-token'}}))).status).toBe(202);
 expect(mocks.reserve).toHaveBeenLastCalledWith('system:bearer', null, 'events-scan', expect.any(String), expect.any(String));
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
