import type { HttpTransport } from "@/modules/providers/@types"
import { HTTP_REQUEST_TIMEOUT_MS } from "@/modules/providers/constants/hostinger"

export function createFetchTransport(timeoutMs: number = HTTP_REQUEST_TIMEOUT_MS): HttpTransport {
  return async (request) => {
    const timeout = AbortSignal.timeout(timeoutMs)
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal: request.signal ? AbortSignal.any([timeout, request.signal]) : timeout,
    })
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: parseBody(await response.text()),
    }
  }
}

function parseBody(text: string): unknown {
  if (text.trim() === "") {
    return undefined
  }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
