export interface RequestTask {
  dependsOn?: readonly string[]
  run(context: { signal: AbortSignal; dependencies: Readonly<Record<string, unknown>> }): unknown
}
export interface RequestGraphOptions {
  maxConcurrent?: number
  timeoutMs?: number
  signal?: AbortSignal
}
export function createRequestGraph<T extends Record<string, RequestTask>>(
  definitions: T,
  options?: RequestGraphOptions,
): {
  read<K extends keyof T & string>(
    name: K,
    signal?: AbortSignal,
  ): Promise<Awaited<ReturnType<T[K]['run']>>>
  dispose(reason?: unknown): void
}
