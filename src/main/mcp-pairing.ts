import { generateKeyPair, publicEncrypt, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { shareClients, type ShareClient } from '../core/mcp-config'

const binding = z.strictObject({ caller: z.enum(shareClients), publicKey: z.string().max(1024),
  sealed: z.string().max(1024).optional(), endpoint: z.string().max(256).optional() })
type Binding = z.infer<typeof binding>

/** 持久化公钥，不保存明文临时授权或客户端私钥。解除配对与重新授权串行执行。 */
export class McpPairing {
  private pending = Promise.resolve()
  constructor(private readonly root: string) {}
  private path(caller: ShareClient) { return join(this.root, `mcp-${z.enum(shareClients).parse(caller)}.pair.json`) }
  private async read(caller: ShareClient) {
    try {
      const file = await open(this.path(caller), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const stat = await file.stat()
        if (!stat.isFile() || stat.size > 4096 || stat.mode & 0o077 || stat.uid !== process.getuid?.()) throw Error('配对记录无效')
        const record = binding.parse(JSON.parse(await file.readFile('utf8')))
        if (record.caller !== caller) throw Error('配对身份不一致')
        return record
      } finally { await file.close() }
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
  }
  private change<T>(fn: () => Promise<T>) {
    const result = this.pending.then(fn)
    this.pending = result.then(() => {}, () => {})
    return result
  }
  async has(caller: ShareClient) { await this.pending; return !!await this.read(caller) }
  create(caller: ShareClient, guard = () => {}) {
    return this.change(async () => {
      const socket = this.path(caller)
      const pair = await promisify(generateKeyPair)('rsa', { modulusLength: 2048 })
      const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' })
      const token = pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
      guard()
      await writeFile(socket, JSON.stringify({ publicKey, caller }), { mode: 0o600, flag: 'wx' })
      return { caller, socket, token }
    })
  }
  publish(grant: { socket: string; token: string; caller: ShareClient }, guard = () => {}) {
    return this.change(async () => {
      const pair = await this.read(grant.caller)
      if (!pair) throw Error('请先配对')
      const sealed = publicEncrypt({ key: pair.publicKey, oaepHash: 'sha256' }, Buffer.from(grant.token)).toString('base64')
      const next: Binding = { ...pair, endpoint: grant.socket, sealed }
      const path = this.path(grant.caller), temp = `${path}.${randomUUID()}`
      await writeFile(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
      try { guard(); await rename(temp, path) } finally { await rm(temp, { force: true }) }
    })
  }
  forget(caller: ShareClient) { return this.change(() => rm(this.path(caller), { force: true })) }
}
