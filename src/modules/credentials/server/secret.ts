import { REDACTED_VALUE } from "@/modules/credentials/constants"

export class Secret {
  readonly #value: string

  constructor(value: string) {
    this.#value = value
  }

  reveal(): string {
    return this.#value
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
