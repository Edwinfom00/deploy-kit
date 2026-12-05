import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach } from "vitest"

export const VALID_CONFIG_YAML = `version: 1
project: shop
repository: acme/shop
registry:
  image: ghcr.io/acme/shop
dokploy:
  url: https://dokploy.acme.dev
environments:
  production:
    domains:
      - host: shop.acme.dev
        zone: acme.dev
        target: 203.0.113.10
      - host: www.acme.dev
        zone: acme.dev
        target: shop.acme.dev
    app:
      port: 3000
      env:
        NODE_ENV: production
      secrets:
        - DATABASE_URL
`

export function useTemporaryDirectory(): () => Promise<string> {
  const created: string[] = []
  afterEach(async () => {
    await Promise.all(created.splice(0).map((path) => rm(path, { recursive: true, force: true })))
  })
  return async () => {
    const path = await mkdtemp(join(tmpdir(), "deploy-kit-"))
    created.push(path)
    return path
  }
}
