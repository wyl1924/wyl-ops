import { common } from '@kit.AbilityKit';
import { BusinessError, zlib } from '@kit.BasicServicesKit';
import { fileIo as fs, picker, statfs } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import wylSsh from 'libwyl_ssh.so';
import { DocumentBridge, PickedFileResult } from './DocumentBridge';

type Payload = Record<string, Object>;

interface Grant {
  path: string;
  write: boolean;
  staged: string;
}

function child(name: string): string {
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\0')) {
    throw new Error('文件夹包含无效名称');
  }
  return name;
}

function requireDir(path: string): void {
  if (!fs.lstatSync(path).isDirectory()) throw new Error('不是普通目录或路径包含符号链接');
}

function validateRemote(value: Object): string {
  const path = String(value ?? '');
  if (!path.startsWith('/') || path.length > 16384) throw new Error('无效的远端文件路径');
  for (const part of path.substring(1).split('/')) child(part);
  return path;
}

function checkDestination(path: string, conflict: string): void {
  let stat: fs.Stat;
  try {
    stat = fs.lstatSync(path);
  } catch (err) {
    if ((err as BusinessError).code === 13900002) return;
    throw err as Error;
  }
  if (!stat.isFile()) throw new Error('目标不是普通文件，已阻止覆盖');
  if (conflict !== 'overwrite') throw new Error('目标文件已存在');
}

function cleanup(path: string): void {
  if (fs.accessSync(path)) fs.unlinkSync(path);
}

export class DirectoryBridge {
  private readonly context: common.UIAbilityContext;
  private readonly documents: DocumentBridge;
  private readonly grants: Map<string, Grant> = new Map();

  constructor(context: common.UIAbilityContext, documents: DocumentBridge) {
    this.context = context;
    this.documents = documents;
  }

  // A token is scoped to this page and one transfer direction. No picker URI or
  // private staging location is sent to the web client.
  async pick(write: boolean): Promise<PickedFileResult | null> {
    const token = util.generateRandomUUID(true);
    const pickerUI = new picker.DocumentViewPicker(this.context);
    const options = new picker.DocumentSelectOptions();
    options.maxSelectNumber = 1;
    if (canIUse('SystemCapability.FileManagement.UserFileService.FolderSelection')) {
      options.selectMode = picker.DocumentSelectMode.FOLDER;
      const folders = await pickerUI.select(options);
      if (!folders.length) return null;
      const folder = fs.openSync(folders[0], fs.OpenMode.READ_ONLY | fs.OpenMode.DIR | fs.OpenMode.NOFOLLOW);
      try {
        const path = folder.path;
        const name = child(folder.name);
        requireDir(path);
        this.grants.set(token, { path, write, staged: '' });
        return { path: token, name };
      } finally {
        fs.closeSync(folder);
      }
    }

    // Phones without FolderSelection grant individual files only. Import or
    // export a ZIP while keeping all intermediate data in the app cache.
    const staged = this.context.cacheDir + '/folder-' + token;
    fs.mkdirSync(staged);
    try {
      let path = staged;
      let name = 'ZIP';
      if (!write) {
        options.fileSuffixFilters = ['ZIP|.zip'];
        const files = await pickerUI.select(options);
        if (!files.length) return null;
        const archive = staged + '.zip';
        try {
          const input = fs.openSync(files[0], fs.OpenMode.READ_ONLY);
          try {
            name = child(input.name.replace(/\.zip$/i, ''));
            fs.copyFileSync(input.fd, archive);
          } finally {
            fs.closeSync(input);
          }
          wylSsh.checkZip(archive);
          const bytes = await zlib.getOriginalSize(archive);
          if (bytes > statfs.getFreeSizeSync(staged)) throw new Error('解压 ZIP 所需空间不足');
          await zlib.decompressFile(archive, staged);
          const entries = fs.listFileSync(staged);
          if (entries.length === 1 && fs.lstatSync(staged + '/' + entries[0]).isDirectory()) {
            name = child(entries[0]);
            path += '/' + name;
          }
        } finally {
          cleanup(archive);
        }
      }
      this.grants.set(token, { path, write, staged });
      return { path: token, name };
    } finally {
      if (!this.grants.has(token)) fs.rmdirSync(staged);
    }
  }

  async release(token: string, completed: boolean): Promise<void> {
    const grant = this.grants.get(token);
    if (!grant) return;
    if (grant.staged && grant.write && completed) {
      const entries = fs.listFileSync(grant.staged);
      if (entries.length !== 1) throw new Error('未找到可导出的下载文件夹');
      const name = child(entries[0]);
      const path = grant.staged + '/' + name;
      requireDir(path);
      const archive = grant.staged + '.zip';
      try {
        await zlib.compressFile(path, archive, {});
        if (!await this.documents.saveDownloadedFile(archive, name + '.zip')) {
          throw new Error('尚未保存 ZIP，请继续任务以再次导出');
        }
      } finally {
        cleanup(archive);
      }
    }
    if (grant.staged) fs.rmdirSync(grant.staged);
    this.grants.delete(token);
  }

  clear(): void {
    this.grants.forEach((grant) => {
      if (grant.staged) {
        try { fs.rmdirSync(grant.staged); } catch { /* OS can reclaim cache. */ }
      }
    });
    this.grants.clear();
  }

  private local(params: Payload, list: boolean, write: boolean): string {
    const grant = this.grants.get(String(params['root']));
    if (!grant || (!list && grant.write !== write)) throw new Error('文件夹授权无效，请重新选择');
    const relative = String(params['path'] ?? '');
    if (!list && !relative) throw new Error('请选择文件夹内的路径');
    const parts = relative ? relative.split('/') : [];
    let path = grant.path;
    requireDir(path);
    for (let i = 0; i < parts.length; i++) {
      path += '/' + child(parts[i]);
      if (list || i < parts.length - 1) requireDir(path);
    }
    return path;
  }

  list(params: Payload): Payload {
    const path = this.local(params, true, false);
    const names = fs.listFileSync(path);
    if (names.length > 50000) throw new Error('单个文件夹超过 50000 项');
    const entries = new Array<Payload>();
    for (const name of names) {
      const info = fs.lstatSync(path + '/' + child(name));
      const type = info.isDirectory() ? 'dir' : info.isFile() ? 'file' : 'link';
      entries.push({ 'name': name, 'type': type, 'size': info.size, 'mtime': info.mtime });
    }
    return { 'entries': entries };
  }

  mkdir(params: Payload): void {
    fs.mkdirSync(this.local(params, false, true));
  }

  transfer(method: string, params: Payload): void {
    const conflict = String(params['conflict'] ?? 'error');
    if (conflict !== 'error' && conflict !== 'overwrite') throw new Error('无效的文件冲突策略');
    const session = String(params['session']);
    const tempName = '.wyl-' + util.generateRandomUUID(true) + '.part';
    if (method === 'directoryRelay') {
      const staged = this.context.cacheDir + '/' + tempName;
      try {
        wylSsh.sftpDownload(String(params['sourceSession']), validateRemote(params['sourcePath']), staged);
        wylSsh.sftpUpload(String(params['targetSession']), staged, validateRemote(params['targetPath']), conflict);
      } finally {
        cleanup(staged);
      }
      return;
    }
    const remote = validateRemote(params['remotePath']);
    if (method === 'directoryUpload') {
      const source = this.local(params, false, false);
      if (!fs.lstatSync(source).isFile()) throw new Error('只能上传普通文件');
      wylSsh.sftpUpload(session, source, remote, conflict);
      return;
    }
    const target = this.local(params, false, true);
    checkDestination(target, conflict);
    const staged = target.substring(0, target.lastIndexOf('/') + 1) + tempName;
    try {
      wylSsh.sftpDownload(session, remote, staged);
      this.local(params, false, true);
      checkDestination(target, conflict);
      fs.renameSync(staged, target);
    } finally {
      cleanup(staged);
    }
  }
}
