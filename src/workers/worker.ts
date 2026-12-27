import { runJob } from './jobs'
import type { Job, Reply } from './jobs'

globalThis.onmessage = async (event: MessageEvent<Job>) => {
  try {
    globalThis.postMessage(await runJob(event.data))
  } catch (error) {
    globalThis.postMessage({
      kind: 'error',
      message: error instanceof Error ? error.message : '处理未完成，请检查表格和规则后重试。',
    } satisfies Reply)
  }
}
