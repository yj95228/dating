// Bounded, cancellable retries for read-only requests, never for mutations.
export const isTransientRead = (status: number, code?: string) =>
  status === 0 || status === 408 || status === 429 || status >= 500 ||
  ['57014', 'PGRST000', 'PGRST001', 'PGRST002', 'PGRST003'].includes(code ?? '')

export class ReadFailure extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message) }
}

export async function retryRead<T>(read: (signal: AbortSignal) => Promise<T>,
  options: { signal?: AbortSignal; timeoutMs?: number; delays?: number[] } = {}): Promise<T> {
  const { signal, timeoutMs = 8000, delays = [500, 1200] } = options
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw new ReadFailure('조회가 취소됐어요.', false)
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let abort: (() => void) | undefined
    try {
      return await Promise.race([
        Promise.resolve().then(() => read(controller.signal)),
        new Promise<never>((_, reject) => {
          abort = () => { controller.abort(); reject(new ReadFailure('조회가 취소됐어요.', false)) }
          signal?.addEventListener('abort', abort, { once: true })
          if (signal?.aborted) { abort(); return }
          timer = setTimeout(() => {
            controller.abort()
            reject(new ReadFailure('응답 시간이 길어지고 있어요.', true))
          }, timeoutMs)
        }),
      ])
    } catch (error) {
      if (signal?.aborted || attempt >= delays.length || (error instanceof ReadFailure && !error.retryable)) throw error
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      if (abort) signal?.removeEventListener('abort', abort)
    }
    await new Promise<void>(resolve => setTimeout(resolve, delays[attempt]))
  }
}
