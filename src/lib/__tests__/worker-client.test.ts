import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestWorkerAddChannel, requestWorkerCollection } from '../worker-client';

const fetchWorker = vi.fn<typeof fetch>();

describe('worker-client', () => {
  beforeEach(() => {
    fetchWorker.mockReset();
    vi.stubGlobal('fetch', fetchWorker);
    vi.stubEnv('COLLECT_API_TOKEN', 'test-token');
    vi.stubEnv('WORKER_INTERNAL_URL', 'http://worker.test:4001');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('returns 504 when the collection request times out before headers', async () => {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    fetchWorker.mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
      expect(options?.signal).toBe(controller.signal);
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    }));

    const request = requestWorkerCollection();
    controller.abort(new DOMException('Timed out', 'TimeoutError'));
    await expect(request).rejects.toMatchObject({
      name: 'WorkerRequestError',
      status: 504,
      message: 'Превышено время ожидания ответа от worker',
    });
    expect(timeout).toHaveBeenCalledWith(20 * 60_000);
    expect(fetchWorker).toHaveBeenCalledOnce();
  });

  it('returns 504 when reading the add-channel response body is aborted', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const response = new Response(null, { status: 201 });
    vi.spyOn(response, 'json').mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'));
    fetchWorker.mockResolvedValueOnce(response);

    await expect(requestWorkerAddChannel('@example', false)).rejects.toMatchObject({ status: 504 });
    expect(timeout).toHaveBeenCalledWith(120_000);
    expect(fetchWorker).toHaveBeenCalledWith('http://worker.test:4001/internal/channels', expect.objectContaining({
      signal: expect.any(AbortSignal),
      body: JSON.stringify({ input: '@example', isMine: false }),
    }));
  });

  it('keeps the existing network, HTTP and invalid-response errors', async () => {
    fetchWorker.mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(Response.json({ error: 'Сбор уже выполняется' }, { status: 409 }))
      .mockResolvedValueOnce(new Response('invalid JSON', { status: 201 }));

    await expect(requestWorkerCollection()).rejects.toMatchObject({ status: 503, message: 'Worker недоступен' });
    await expect(requestWorkerCollection()).rejects.toMatchObject({ status: 409, message: 'Сбор уже выполняется' });
    await expect(requestWorkerAddChannel('@example', false)).rejects.toMatchObject({ status: 502 });
  });
});
