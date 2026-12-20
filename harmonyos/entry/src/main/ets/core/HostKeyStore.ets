import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { fileIo } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';

export interface KnownHostRecord {
  id: string;
  lineIndex: number;
  host: string;
  keyType: string;
  fingerprint: string;
}

interface StoredHostEntry {
  keyType: string;
  fingerprint: string;
}

export type HostKeyVerifyStatus = 'ok' | 'rejected' | 'changed';

export interface HostKeyVerifyResult {
  status: HostKeyVerifyStatus;
  fingerprint: string;
  expected?: string;
}

export class HostKeyStore {
  private readonly filePath: string;
  private readonly base64 = new util.Base64Helper();

  constructor(filesDir: string) {
    this.filePath = `${filesDir}/wyl_ops_known_hosts.json`;
  }

  static canonicalAddress(host: string, port: number): string {
    const h = host.trim().toLowerCase();
    return port === 22 ? h : `[${h}]:${port}`;
  }

  async sha256Fingerprint(publicKeyBytes: Uint8Array): Promise<string> {
    const md = cryptoFramework.createMd('SHA256');
    await md.update({ data: publicKeyBytes });
    const digest = await md.digest();
    const b64 = this.base64.encodeToStringSync(digest.data).replace(new RegExp('=+$'), '');
    return `SHA256:${b64}`;
  }

  private readAll(): Record<string, StoredHostEntry> {
    try {
      if (!fileIo.accessSync(this.filePath)) return {};
      return JSON.parse(fileIo.readTextSync(this.filePath)) as Record<string, StoredHostEntry>;
    } catch {
      return {};
    }
  }

  private writeAll(map: Record<string, StoredHostEntry>): void {
    const f = fileIo.openSync(this.filePath, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
    try {
      fileIo.writeSync(f.fd, JSON.stringify(map));
    } finally {
      fileIo.closeSync(f);
    }
  }

  async verify(
    host: string,
    port: number,
    keyType: string,
    publicKeyBytes: Uint8Array,
    approver: (address: string, fingerprint: string, keyType: string) => Promise<boolean>,
  ): Promise<HostKeyVerifyResult> {
    const address = HostKeyStore.canonicalAddress(host, port);
    const actualFp = await this.sha256Fingerprint(publicKeyBytes);
    const map = this.readAll();
    const existing = map[address];
    if (existing) {
      if (existing.fingerprint === actualFp) {
        return { status: 'ok', fingerprint: actualFp };
      }
      return { status: 'changed', fingerprint: actualFp, expected: existing.fingerprint };
    }
    const approved = await approver(address, actualFp, keyType || 'SSH');
    if (!approved) {
      return { status: 'rejected', fingerprint: actualFp };
    }
    map[address] = { keyType: keyType || 'SSH', fingerprint: actualFp };
    this.writeAll(map);
    return { status: 'ok', fingerprint: actualFp };
  }

  listEntries(): KnownHostRecord[] {
    const map = this.readAll();
    return Object.keys(map).sort().map((key: string, idx: number): KnownHostRecord => ({
      id: key,
      lineIndex: idx,
      host: key,
      keyType: map[key].keyType,
      fingerprint: map[key].fingerprint,
    }));
  }

  removeEntry(id: string): KnownHostRecord[] {
    const map = this.readAll();
    const retained: Record<string, StoredHostEntry> = {};
    for (const key of Object.keys(map)) {
      if (key !== id) retained[key] = map[key];
    }
    this.writeAll(retained);
    return this.listEntries();
  }
}
