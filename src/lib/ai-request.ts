export type AiRequestSession = Map<string, { key: string; promise: Promise<Response> | null; unknown?: boolean }>;
const shared: AiRequestSession = new Map();
function readActiveNicheScope(): string | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('tgmon:niche-id') : null;
  } catch {
    return null;
  }
}
/** Keep the action key after network uncertainty; a completed action gets a new key next time. */
export async function aiRequest(url: string, init: RequestInit = {}, session?: AiRequestSession): Promise<Response> {
  // A Studio fingerprint contains the dialogue. Its lifetime is limited to the mounted editor.
  const pending = session ?? shared;
  const storage = session ? null : sessionStorage;
  const nicheScope = readActiveNicheScope();
  const fingerprint = nicheScope
    ? JSON.stringify([url, init.body ?? null, nicheScope])
    : JSON.stringify([url, init.body ?? null]);
  let entry=pending.get(fingerprint);
  if (entry?.unknown) {
    if (!window.confirm('Исход предыдущей операции неизвестен. Новая генерация может привести к повторной оплате. Начать новую?')) throw new Error('Новая генерация отменена');
    pending.delete(fingerprint); entry=undefined; storage?.removeItem(fingerprint);
  }
  entry ??= {key:storage?.getItem(fingerprint) ?? crypto.randomUUID(),promise:null};
  storage?.setItem(fingerprint,entry.key);
  if (entry.promise) return (await entry.promise).clone();
  pending.set(fingerprint,entry);
  entry.promise=(async()=>{
    for (let count=0;count<600;count++) {
      init.signal?.throwIfAborted();
      const response=await fetch(url,{...init,headers:{...Object.fromEntries(new Headers(init.headers)), 'Idempotency-Key':entry.key}});
      const canonicalKey=response.headers.get('X-AI-Operation-Key');
      if(canonicalKey){entry.key=canonicalKey;storage?.setItem(fingerprint,entry.key);}
      if (response.status===202) { await new Promise(resolve=>setTimeout(resolve,2000)); continue; }
      const terminal=response.headers.get('X-AI-Operation-State');
      if (response.status===409 || terminal==='UNKNOWN') entry.unknown=true;
      if (terminal==='FAILED' || terminal==='SUCCEEDED' || (response.status!==503 && response.status!==409 && terminal!=='UNKNOWN')) {pending.delete(fingerprint);storage?.removeItem(fingerprint);}
      return response;
    }
    throw new Error('Операция ещё выполняется. Повторное обращение проверит её состояние.');
  })();
  try { return (await entry.promise).clone(); } finally { entry.promise=null; }
}
