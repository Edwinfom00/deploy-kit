export type FieldErrors = Record<string, string[] | undefined>

export type Success<TData> = { ok: true; data: TData }

export type Failure = { ok: false; message: string; fieldErrors?: FieldErrors }

export type Result<TData = undefined> = Success<TData> | Failure

export function succeed(): Success<undefined>
export function succeed<TData>(data: TData): Success<TData>
export function succeed<TData>(data?: TData): Success<TData | undefined> {
  return { ok: true, data }
}

export function fail(message: string, fieldErrors?: FieldErrors): Failure {
  return fieldErrors ? { ok: false, message, fieldErrors } : { ok: false, message }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
