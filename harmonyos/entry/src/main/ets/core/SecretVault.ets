import { huks } from '@kit.UniversalKeystoreKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { fileIo } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';

const KEY_ALIAS = 'cn.wyl.ops.vault.aes256';
const FORBIDDEN_KEYS: Set<string> = new Set([
  'password', 'secret', 'passphrase', 'privateKey', 'privateKeyContent',
]);

export interface VaultStatus {
  backend: string;
  count: number;
  ids: string[];
}

export function sanitizeStoreForDisk(value: Object | null | undefined): Object | null | undefined {
  if (Array.isArray(value)) {
    return value.map((item: Object) => sanitizeStoreForDisk(item) as Object);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, Object> = {};
    const src = value as Record<string, Object>;
    for (const key of Object.keys(src)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      out[key] = sanitizeStoreForDisk(src[key]) as Object;
    }
    return out;
  }
  return value;
}

/**
 * Hardware-backed HarmonyOS Universal Keystore (HUKS) AES-256-GCM secret vault.
 * Plaintext credentials never touch store.json, preferences, logs, or exports.
 */
export class SecretVault {
  private readonly vaultFile: string;
  private readonly base64 = new util.Base64Helper();
  private readonly textEncoder = new util.TextEncoder();
  private readonly textDecoder = util.TextDecoder.create('utf-8');

  constructor(filesDir: string) {
    this.vaultFile = `${filesDir}/vault.enc.json`;
  }

  private async ensureHuksKey(): Promise<void> {
    const exists = await huks.isKeyItemExist(KEY_ALIAS, { properties: [] }).catch(() => false);
    if (exists) return;
    const props: huks.HuksParam[] = [
      { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_AES },
      { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: huks.HuksKeySize.HUKS_AES_KEY_SIZE_256 },
      { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_ENCRYPT | huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_DECRYPT },
      { tag: huks.HuksTag.HUKS_TAG_BLOCK_MODE, value: huks.HuksCipherMode.HUKS_MODE_GCM },
      { tag: huks.HuksTag.HUKS_TAG_PADDING, value: huks.HuksKeyPadding.HUKS_PADDING_NONE },
    ];
    await huks.generateKeyItem(KEY_ALIAS, { properties: props });
  }

  private readMap(): Record<string, string> {
    try {
      if (!fileIo.accessSync(this.vaultFile)) return {};
      const text = fileIo.readTextSync(this.vaultFile);
      return JSON.parse(text) as Record<string, string>;
    } catch {
      return {};
    }
  }

  private writeMap(map: Record<string, string>): void {
    const file = fileIo.openSync(this.vaultFile, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
    try {
      fileIo.writeSync(file.fd, JSON.stringify(map));
    } finally {
      fileIo.closeSync(file);
    }
  }

  async save(profileId: string, secret: string): Promise<boolean> {
    const id = profileId.trim();
    if (!id || !secret) return false;
    await this.ensureHuksKey();
    const rand = cryptoFramework.createRandom();
    const ivBlob = await rand.generateRandom(12);
    const props: huks.HuksParam[] = [
      { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_AES },
      { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: huks.HuksKeySize.HUKS_AES_KEY_SIZE_256 },
      { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_ENCRYPT },
      { tag: huks.HuksTag.HUKS_TAG_BLOCK_MODE, value: huks.HuksCipherMode.HUKS_MODE_GCM },
      { tag: huks.HuksTag.HUKS_TAG_PADDING, value: huks.HuksKeyPadding.HUKS_PADDING_NONE },
      { tag: huks.HuksTag.HUKS_TAG_NONCE, value: ivBlob.data },
    ];
    const init = await huks.initSession(KEY_ALIAS, { properties: props });
    const plain = this.textEncoder.encodeInto(secret);
    const finished = await huks.finishSession(init.handle, { properties: props, inData: plain });
    const cipher = finished.outData ?? new Uint8Array(0);
    const combined = new Uint8Array(12 + cipher.length);
    combined.set(ivBlob.data, 0);
    combined.set(cipher, 12);
    const map = this.readMap();
    map[id] = this.base64.encodeToStringSync(combined);
    this.writeMap(map);
    return true;
  }

  async get(profileId: string): Promise<string | null> {
    const id = profileId.trim();
    const map = this.readMap();
    const b64 = map[id];
    if (!b64) return null;
    await this.ensureHuksKey();
    const raw = this.base64.decodeSync(b64);
    if (raw.length <= 28) return null;
    const iv = raw.slice(0, 12);
    const cipherWithTag = raw.slice(12);
    const cipherOnly = cipherWithTag.slice(0, cipherWithTag.length - 16);
    const aeadTag = cipherWithTag.slice(cipherWithTag.length - 16);
    const props: huks.HuksParam[] = [
      { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_AES },
      { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: huks.HuksKeySize.HUKS_AES_KEY_SIZE_256 },
      { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_DECRYPT },
      { tag: huks.HuksTag.HUKS_TAG_BLOCK_MODE, value: huks.HuksCipherMode.HUKS_MODE_GCM },
      { tag: huks.HuksTag.HUKS_TAG_PADDING, value: huks.HuksKeyPadding.HUKS_PADDING_NONE },
      { tag: huks.HuksTag.HUKS_TAG_NONCE, value: iv },
      { tag: huks.HuksTag.HUKS_TAG_AE_TAG, value: aeadTag },
    ];
    const init = await huks.initSession(KEY_ALIAS, { properties: props });
    const finished = await huks.finishSession(init.handle, { properties: props, inData: cipherOnly });
    return this.textDecoder.decodeToString(finished.outData ?? new Uint8Array(0));
  }

  remove(profileId: string): boolean {
    const map = this.readMap();
    const id = profileId.trim();
    const retained: Record<string, string> = {};
    for (const key of Object.keys(map)) {
      if (key !== id) retained[key] = map[key];
    }
    this.writeMap(retained);
    return true;
  }

  clearAll(): boolean {
    this.writeMap({});
    return true;
  }

  status(): VaultStatus {
    const ids = Object.keys(this.readMap()).sort();
    return { backend: 'HarmonyOS HUKS 硬件加密密钥库', count: ids.length, ids };
  }
}
