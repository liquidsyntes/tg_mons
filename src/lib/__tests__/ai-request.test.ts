/** @vitest-environment jsdom */
import {it,expect,vi,afterEach} from 'vitest';
import {aiRequest} from '../ai-request';
afterEach(()=>{vi.restoreAllMocks();sessionStorage.clear();});
it('coalesces concurrent clicks and keeps the action key after transport failure',async()=>{
 let resolve: ((r:Response)=>void)|undefined;
 const fetcher=vi.spyOn(globalThis,'fetch').mockImplementation(()=>new Promise<Response>(r=>{resolve=r;}));
 const a=aiRequest('/api/ai/test-double',{method:'POST'}),b=aiRequest('/api/ai/test-double',{method:'POST'});
 expect(fetcher).toHaveBeenCalledTimes(1);resolve!(new Response('{"summary":"ok"}'));
 expect(await (await a).json()).toEqual({summary:'ok'});expect(await (await b).json()).toEqual({summary:'ok'});
 fetcher.mockRejectedValueOnce(new Error('network'));
 await expect(aiRequest('/api/ai/test-network',{method:'POST'})).rejects.toThrow('network');
 const key=new Headers(fetcher.mock.calls.at(-1)?.[1]?.headers).get('Idempotency-Key');
 fetcher.mockResolvedValueOnce(new Response('{}'));
 await aiRequest('/api/ai/test-network',{method:'POST'});
 expect(new Headers(fetcher.mock.calls.at(-1)?.[1]?.headers).get('Idempotency-Key')).toBe(key);
});
it('requires explicit confirmation before a new action after unknown outcome',async()=>{
 vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response('{}',{status:409}));
 await aiRequest('/api/ai/test-unknown',{method:'POST'});
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
 await expect(aiRequest('/api/ai/test-unknown',{method:'POST'})).rejects.toThrow('отменена');
 expect(confirm).toHaveBeenCalledOnce();
});
it('uses distinct idempotency keys across active niches',async()=>{
 const fetcher=vi.spyOn(globalThis,'fetch').mockImplementation(async()=>new Response('{}',{status:409}));
 sessionStorage.setItem('tgmon:niche-id','1');
 await aiRequest('/api/ai/test-niche-key',{method:'POST',body:'{"channelId":5}'});
 const keyNiche1=new Headers(fetcher.mock.calls.at(-1)?.[1]?.headers).get('Idempotency-Key');

 sessionStorage.setItem('tgmon:niche-id','2');
 await aiRequest('/api/ai/test-niche-key',{method:'POST',body:'{"channelId":5}'});
 const keyNiche2=new Headers(fetcher.mock.calls.at(-1)?.[1]?.headers).get('Idempotency-Key');

 expect(keyNiche1).toBeTruthy();
 expect(keyNiche2).toBeTruthy();
 expect(keyNiche1).not.toBe(keyNiche2);
});

it('keeps dialogue and retries in editor memory only, including an unknown provider outcome', async () => {
  const session = new Map();
  const init = { method: 'POST', body: JSON.stringify({ instruction: 'Личная реплика' }) };
  const url = '/api/ai/post-studio/transform';
  const fetcher = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('network'))
    .mockResolvedValueOnce(new Response('{}', { status: 504, headers: { 'X-AI-Operation-State': 'UNKNOWN' } }));
  await expect(aiRequest(url, init, session)).rejects.toThrow('network');
  expect(sessionStorage.length).toBe(0);
  await aiRequest(url, init, session);
  const keys = fetcher.mock.calls.map(([, options]) => new Headers(options?.headers).get('Idempotency-Key'));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  await expect(aiRequest(url, init, session)).rejects.toThrow('отменена');
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(sessionStorage.length).toBe(0);
});
