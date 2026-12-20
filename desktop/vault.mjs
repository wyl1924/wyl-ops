import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

/**
 * Local encrypted credential vault for opt-in "Remember Password / Passphrase".
 *
 * Security design:
 * - Never writes plaintext passwords to disk, store.json, localStorage, logs, or exports.
 * - Uses Electron safeStorage (Windows DPAPI / signed OS keyring) when explicitly enabled
 *   and available, or authenticated AES-256-GCM with a separate 0600 random 256-bit key file
 *   inside the OS private userData directory so unsigned macOS dev builds remain encrypted
 *   without triggering repeated macOS Keychain prompts on every rebuild.
 * - Uses atomic temp-file + rename writes with strict 0600 permissions.
 */
export function createSecretVault(dir, { safeStorage = null, useOsKeychain = false } = {}) {
  const vaultPath = path.join(dir, 'vault.enc.json')
  const keyPath = path.join(dir, '.vault.key')

  async function ensureDir() {
    await mkdir(dir, { recursive: true, mode: 0o700 })
  }

  function canUseSafeStorage() {
    if (!useOsKeychain || !safeStorage) return false
    try {
      return typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()
    } catch {
      return false
    }
  }

  async function loadOrCreateAesKey() {
    await ensureDir()
    try {
      const hex = (await readFile(keyPath, 'utf8')).trim()
      const buf = Buffer.from(hex, 'hex')
      if (buf.length === 32) return buf
    } catch {
      // create fresh 256-bit key
    }
    const fresh = randomBytes(32)
    const tmp = `${keyPath}.tmp-${process.pid}-${Date.now()}`
    await writeFile(tmp, fresh.toString('hex') + '\n', { mode: 0o600 })
    await chmod(tmp, 0o600).catch(() => {})
    await rename(tmp, keyPath)
    return fresh
  }

  async function readVaultFile() {
    try {
      const raw = await readFile(vaultPath, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object') {
        return parsed
      }
    } catch {
      // missing or corrupted vault starts empty
    }
    return { version: 1, entries: {} }
  }

  async function writeVaultFile(data) {
    await ensureDir()
    const tmp = `${vaultPath}.tmp-${process.pid}-${Date.now()}`
    await writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
    await chmod(tmp, 0o600).catch(() => {})
    await rename(tmp, vaultPath)
  }

  async function encrypt(secret) {
    if (canUseSafeStorage()) {
      try {
        const cipher = safeStorage.encryptString(secret)
        return { mode: 'safeStorage', payload: cipher.toString('base64') }
      } catch {
        // fall through to AES-256-GCM
      }
    }
    const key = await loadOrCreateAesKey()
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const enc = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return {
      mode: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      payload: enc.toString('base64'),
    }
  }

  async function decrypt(record) {
    if (!record || typeof record !== 'object') return null
    if (record.mode === 'safeStorage') {
      if (!safeStorage || typeof safeStorage.decryptString !== 'function') return null
      try {
        return safeStorage.decryptString(Buffer.from(record.payload, 'base64'))
      } catch {
        return null
      }
    }
    if (record.mode === 'aes-256-gcm' && record.iv && record.tag && record.payload) {
      const key = await loadOrCreateAesKey()
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(record.iv, 'base64'))
      decipher.setAuthTag(Buffer.from(record.tag, 'base64'))
      const dec = Buffer.concat([
        decipher.update(Buffer.from(record.payload, 'base64')),
        decipher.final(),
      ])
      return dec.toString('utf8')
    }
    return null
  }

  function validId(id) {
    if (typeof id !== 'string' || !id.trim() || id.length > 128) throw new Error('无效的主机凭据标识')
    return id.trim()
  }

  return {
    async save(profileId, secret) {
      const id = validId(profileId)
      if (typeof secret !== 'string' || !secret.length) throw new Error('凭据内容不能为空')
      const vault = await readVaultFile()
      vault.entries[id] = await encrypt(secret)
      await writeVaultFile(vault)
      return { saved: true }
    },

    async get(profileId) {
      const id = validId(profileId)
      const vault = await readVaultFile()
      const rec = vault.entries[id]
      if (!rec) return null
      try {
        return await decrypt(rec)
      } catch {
        return null
      }
    },

    async has(profileId) {
      const id = validId(profileId)
      const vault = await readVaultFile()
      return Boolean(vault.entries[id])
    },

    async remove(profileId) {
      const id = validId(profileId)
      const vault = await readVaultFile()
      if (vault.entries[id]) {
        delete vault.entries[id]
        await writeVaultFile(vault)
      }
      return { removed: true }
    },

    async clearAll() {
      await rm(vaultPath, { force: true }).catch(() => {})
      return { cleared: true }
    },

    async status() {
      const vault = await readVaultFile()
      const ids = Object.keys(vault.entries)
      return {
        backend: canUseSafeStorage() ? (process.platform === 'win32' ? 'Windows DPAPI' : '系统安全钥匙串') : '本地 AES-256-GCM 加密保险库',
        count: ids.length,
        ids,
      }
    },
  }
}
