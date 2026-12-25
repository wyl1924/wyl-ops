import { fileIo, picker } from '@kit.CoreFileKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { common } from '@kit.AbilityKit';

export interface PickedFileResult {
  path: string;
  name: string;
  size?: number;
  sha256?: string;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Bridges HarmonyOS system DocumentViewPicker (@kit.CoreFileKit) to WYL Ops
 * for SSH private key import, software package SHA-256 verification, and SFTP upload/download.
 */
export class DocumentBridge {
  private readonly context: common.UIAbilityContext;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  async pickFile(inspect: boolean): Promise<PickedFileResult | null> {
    const docPicker = new picker.DocumentViewPicker(this.context);
    const selectOpts = new picker.DocumentSelectOptions();
    selectOpts.maxSelectNumber = 1;
    const uris = await docPicker.select(selectOpts);
    if (!uris || uris.length === 0) return null;

    const uri = uris[0];
    const parts = decodeURIComponent(uri).split('/');
    const name = parts[parts.length - 1] || 'selected-file';

    // Stage a sandbox copy so native NAPI libssh2 & streaming SHA-256 can read via standard POSIX path
    const stageDir = `${this.context.cacheDir}/staged`;
    if (!fileIo.accessSync(stageDir)) {
      fileIo.mkdirSync(stageDir);
    }
    const localCopyPath = `${stageDir}/${Date.now()}-${name}`;
    const src = fileIo.openSync(uri, fileIo.OpenMode.READ_ONLY);
    const dst = fileIo.openSync(localCopyPath, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
    let totalSize = 0;
    const md = inspect ? cryptoFramework.createMd('SHA256') : null;
    try {
      const buf = new ArrayBuffer(256 * 1024);
      while (true) {
        const readLen = fileIo.readSync(src.fd, buf);
        if (readLen <= 0) break;
        totalSize += readLen;
        fileIo.writeSync(dst.fd, buf, { length: readLen });
        if (md) {
          await md.update({ data: new Uint8Array(buf, 0, readLen) });
        }
      }
    } finally {
      fileIo.closeSync(src);
      fileIo.closeSync(dst);
    }

    if (!inspect || !md) {
      return { path: localCopyPath, name };
    }
    const digest = await md.digest();
    return {
      path: localCopyPath,
      name,
      size: totalSize,
      sha256: bytesToHex(digest.data),
    };
  }

  async saveDownloadedFile(tempSandboxPath: string, suggestedName: string): Promise<boolean> {
    const docPicker = new picker.DocumentViewPicker(this.context);
    const saveOpts = new picker.DocumentSaveOptions();
    saveOpts.newFileNames = [suggestedName];
    const uris = await docPicker.save(saveOpts);
    if (!uris || uris.length === 0) return false;

    const src = fileIo.openSync(tempSandboxPath, fileIo.OpenMode.READ_ONLY);
    const dst = fileIo.openSync(uris[0], fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
    try {
      const buf = new ArrayBuffer(256 * 1024);
      while (true) {
        const n = fileIo.readSync(src.fd, buf);
        if (n <= 0) break;
        if (fileIo.writeSync(dst.fd, buf, { length: n }) !== n) throw new Error('文件未完整保存');
      }
      return true;
    } finally {
      fileIo.closeSync(src);
      fileIo.closeSync(dst);
    }
  }
}
