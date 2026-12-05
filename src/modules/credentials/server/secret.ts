import { createHmac, timingSafeEqual } from "node:crypto"
import { REDACTED_VALUE } from "@/modules/credentials/constants"

export class Secret {
  readonly #value: string

  constructor(value: string) {
    this.#value = value
  }

  reveal(): string {
    return this.#value
  }

  matches(candidate: string | null | undefined): boolean {
    if (candidate === null || candidate === undefined) {
      return false
    }
    const expected = Buffer.from(this.#value, "utf8")
    const actual = Buffer.from(candidate, "utf8")
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  }

  hmac(message: string): string {
    return createHmac("sha256", this.#value).update(message).digest("hex")
  }

  toString(): string {
    return REDACTED_VALUE
  }

  toJSON(): string {
    return REDACTED_VALUE
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return REDACTED_VALUE
  }
}
