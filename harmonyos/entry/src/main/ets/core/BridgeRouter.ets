import { common } from '@kit.AbilityKit';
import { fileIo } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import wylSsh from 'libwyl_ssh.so';
import { DirectoryBridge } from './DirectoryBridge';
import { DocumentBridge } from './DocumentBridge';
import { HostKeyStore } from './HostKeyStore';
import { NetworkDiagnostics } from './NetworkDiagnostics';
import { sanitizeStoreForDisk, SecretVault } from './SecretVault';
import { TelnetSession } from './TelnetSession';

type Payload = Record<string, Object>;
type EventEmitter = (payload: Payload) => void;

interface RpcRequest {
  id: string;
  method: string;
  params?: Record<string, Object>;
}

/**
 * Full HarmonyOS NEXT JSON-RPC Bridge matching `src/platform/bridge.ts`.
 */
export class BridgeRouter {
  private readonly context: common.UIAbilityContext;
  private readonly storePath: string;
  private readonly vault: SecretVault;
  private readonly hostKeys: HostKeyStore;
  private readonly directories: DirectoryBridge;
  private readonly docs: DocumentBridge;
  private readonly emit: EventEmitter;

  private readonly telnets: Map<string, TelnetSession> = new Map();
  private readonly sshSessions: Set<string> = new Set();
  private readonly pendingTrust: Map<string, (approved: boolean) => void> = new Map();

  constructor(context: common.UIAbilityContext, emit: EventEmitter) {
    this.context = context;
    this.storePath = `${context.filesDir}/wyl-ops-store.json`;
    this.vault = new SecretVault(context.filesDir);
    this.hostKeys = new HostKeyStore(context.filesDir);
    this.docs = new DocumentBridge(context);
    this.directories = new DirectoryBridge(context, this.docs);
    this.emit = emit;
  }

  handleIncoming(rawJson: string): void {
    let req: RpcRequest;
    try {
      req = JSON.parse(rawJson) as RpcRequest;
    } catch {
      return;
    }
    if (!req.id || !req.method) return;
    const params: Payload = req.params ?? {};
    this.invoke(req.method, params).then(
      (result) => {
        this.emit({ 'id': req.id, 'result': result ?? '' });
      },
      (err: Error) => {
        this.emit({ 'id': req.id, 'error': err?.message || String(err) });
      },
    );
  }

  private askHostTrust(host: string, port: number, fingerprint: string, keyType: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const requestId = util.generateRandomUUID(true);
      this.pendingTrust.set(requestId, resolve);
      this.emit({
        'event': 'host-trust-request',
        'requestId': requestId,
        'host': host,
        'port': port,
        'fingerprint': fingerprint,
        'keyType': keyType,
      });
    });
  }

  async invoke(method: string, params: Record<string, Object>): Promise<Object | null> {
    switch (method) {
      case 'appInfo':
        return {
          'platform': 'harmonyos',
          'osName': 'HarmonyOS NEXT',
          'version': '1.0.1',
          'homeDir': '',
          'downloadsDir': '鸿蒙系统文件选择器',
          'dataDir': this.context.filesDir,
          'openssh': {
            'available': wylSsh.isLibssh2Ready(),
            'path': 'NAPI libwyl_ssh.so',
            'version': wylSsh.version(),
            'error': wylSsh.isLibssh2Ready() ? '' : '请在 DevEco Studio 中放置 HarmonyOS arm64 libssh2 静态库以启用原生 SSH',
          } as Payload,
        } as Payload;

      case 'storeLoad': {
        try {
          if (!fileIo.accessSync(this.storePath)) return null;
          return JSON.parse(fileIo.readTextSync(this.storePath)) as Object;
        } catch {
          return null;
        }
      }

      case 'storeSave': {
        const clean = sanitizeStoreForDisk(params['state']);
        const f = fileIo.openSync(this.storePath, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
        try {
          fileIo.writeSync(f.fd, clean == null ? '{}' : JSON.stringify(clean));
        } finally {
          fileIo.closeSync(f);
        }
        return { 'saved': true } as Payload;
      }

      case 'secretSave':
        return { 'saved': await this.vault.save(String(params['profileId'] ?? ''), String(params['secret'] ?? '')) } as Payload;
      case 'secretDelete':
        return { 'removed': this.vault.remove(String(params['profileId'] ?? '')) } as Payload;
      case 'secretClearAll':
        return { 'cleared': this.vault.clearAll() } as Payload;
      case 'secretStatus':
        return this.vault.status();

      case 'knownHostsList':
        return this.hostKeys.listEntries();
      case 'knownHostsRemove':
        return this.hostKeys.removeEntry(String(params['id'] ?? ''));

      case 'respondHostTrust': {
        const reqId = String(params['requestId'] ?? '');
        const approved = Boolean(params['approved']);
        const fn = this.pendingTrust.get(reqId);
        if (fn) {
          this.pendingTrust.delete(reqId);
          fn(approved);
        }
        return { 'ok': true } as Payload;
      }

      case 'pickFile':
        return (await this.docs.pickFile(Boolean(params['inspect']))) as Object | null;

      case 'pickTransferDirectory':
        return await this.directories.pick(params['write'] === true);
      case 'directoryList':
        return this.directories.list(params);
      case 'directoryMkdir':
        this.directories.mkdir(params);
        return null;
      case 'directoryUpload':
      case 'directoryDownload':
      case 'directoryRelay':
        this.directories.transfer(method, params);
        return null;
      case 'directoryRelease':
        await this.directories.release(String(params['root']), params['completed'] === true);
        return null;

      case 'devices':
        return new Array<Object>();

      case 'diagTcp':
        return NetworkDiagnostics.tcpTest(
          String(params['host'] ?? ''),
          Number(params['port'] ?? 0),
          Number(params['timeoutMs'] ?? 3000),
        );
      case 'diagDns':
        return NetworkDiagnostics.dnsQuery(
          String(params['domain'] ?? ''),
          String(params['recordType'] ?? 'A+AAAA'),
        );
      case 'diagHttp':
        return NetworkDiagnostics.httpCheck(
          String(params['url'] ?? ''),
          String(params['method'] ?? 'GET'),
          Number(params['timeoutMs'] ?? 10000),
        );
      case 'diagTls':
        return NetworkDiagnostics.tlsCheck(
          String(params['host'] ?? ''),
          Number(params['port'] ?? 443),
          Number(params['timeoutMs'] ?? 8000),
        );
      case 'diagPing':
        return {
          'source': '本机',
          'target': String(params['host'] ?? ''),
          'protocol': 'ICMP',
          'status': 'icmp_unavailable',
          'statusText': '鸿蒙应用沙箱限制原始 ICMP，请改测 TCP 端口或从远端 Linux 主机发起 Ping',
          'transmitted': 0, 'received': 0, 'lossPercent': 0,
          'minMs': 0, 'avgMs': 0, 'maxMs': 0, 'samples': new Array<number>(),
          'rawOutput': 'HarmonyOS sandbox restricts raw ICMP sockets',
          'timestamp': new Date().toISOString(),
        } as Payload;

      case 'connect': {
        const proto = String(params['protocol'] ?? 'ssh').toLowerCase();
        const sid = util.generateRandomUUID(true);
        const started = Date.now();
        if (proto === 'telnet') {
          const t = await TelnetSession.connect(
            String(params['host'] ?? ''),
            Number(params['port'] ?? 23),
            String(params['terminalType'] ?? 'xterm-256color'),
            params['enableNaws'] !== false,
          );
          this.telnets.set(sid, t);
          return {
            'session': sid,
            'latencyMs': Math.max(1, Date.now() - started),
            'protocol': 'telnet',
            'negotiated': t.negotiated(),
          } as Payload;
        }
        if (proto === 'ssh') {
          const host = String(params['host'] ?? '').trim();
          const port = Number(params['port'] ?? 22);
          const user = String(params['username'] ?? '').trim();
          const auth = String(params['auth'] ?? 'password');
          let secret = String(params['secret'] ?? '');
          if (!secret && Boolean(params['useSavedSecret'])) {
            const stored = await this.vault.get(String(params['profileId'] ?? ''));
            if (stored !== null) secret = stored;
          }
          // Step 1: Probe host key via NAPI before sending credentials
          const timeoutSec = Number(params['connectTimeoutSec'] ?? 15);
          const pubKey = wylSsh.probeHostKey(host, port, timeoutSec);
          const check = await this.hostKeys.verify(host, port, 'SSH', pubKey, (addr, fp, kt) =>
            this.askHostTrust(addr, port, fp, kt),
          );
          if (check.status === 'rejected') {
            throw new Error('未信任该主机，已取消连接');
          }
          if (check.status === 'changed') {
            throw new Error('服务器主机密钥指纹发生变更，连接已阻断。请向管理员核实。');
          }
          wylSsh.connect(sid, host, port, user, auth, String(params['keyPath'] ?? ''), secret, timeoutSec, pubKey);
          this.sshSessions.add(sid);
          return { 'session': sid, 'latencyMs': Math.max(1, Date.now() - started), 'protocol': 'ssh' } as Payload;
        }
        throw new Error(`鸿蒙客户端暂不支持协议：${proto}`);
      }

      case 'shell': {
        const sid = String(params['session'] ?? '');
        const cols = Number(params['cols'] ?? 80);
        const rows = Number(params['rows'] ?? 24);
        const t = this.telnets.get(sid);
        if (t) {
          t.start(
            cols,
            rows,
            (data) => this.emit({ 'event': 'data', 'session': sid, 'data': data }),
            (reason) => this.emit({ 'event': 'exit', 'session': sid, 'data': reason }),
          );
          return { 'started': true } as Payload;
        }
        if (this.sshSessions.has(sid)) {
          wylSsh.startShell(
            sid,
            cols,
            rows,
            (data: string) => this.emit({ 'event': 'data', 'session': sid, 'data': data }),
            (reason: string) => this.emit({ 'event': 'exit', 'session': sid, 'data': reason }),
          );
          return { 'started': true } as Payload;
        }
        throw new Error('会话已关闭');
      }

      case 'write': {
        const sid = String(params['session'] ?? '');
        const data = String(params['data'] ?? '');
        const t = this.telnets.get(sid);
        if (t) { t.write(data); return null; }
        if (this.sshSessions.has(sid)) { wylSsh.write(sid, data); return null; }
        throw new Error('会话已关闭');
      }

      case 'resize': {
        const sid = String(params['session'] ?? '');
        const cols = Number(params['cols'] ?? 80);
        const rows = Number(params['rows'] ?? 24);
        const t = this.telnets.get(sid);
        if (t) { t.resize(cols, rows); return null; }
        if (this.sshSessions.has(sid)) { wylSsh.resize(sid, cols, rows); return null; }
        return null;
      }

      case 'exec': {
        const sid = String(params['session'] ?? '');
        if (!this.sshSessions.has(sid)) throw new Error('仅 SSH 会话支持命令执行');
        return wylSsh.exec(sid, String(params['command'] ?? ''), Number(params['timeoutMs'] ?? 60000));
      }

      case 'list':
        return wylSsh.sftpList(String(params['session'] ?? ''), String(params['path'] ?? '.'));
      case 'mkdir':
        wylSsh.sftpMkdir(String(params['session'] ?? ''), String(params['path'] ?? ''));
        return null;
      case 'rename':
        wylSsh.sftpRename(String(params['session'] ?? ''), String(params['path'] ?? ''), String(params['to'] ?? ''));
        return null;
      case 'remove':
        wylSsh.sftpRemove(String(params['session'] ?? ''), String(params['path'] ?? ''), Boolean(params['isDir']));
        return null;
      case 'upload':
        wylSsh.sftpUpload(
          String(params['session'] ?? ''),
          String(params['localPath'] ?? ''),
          String(params['remotePath'] ?? ''),
          String(params['conflict'] ?? 'error'),
        );
        return null;
      case 'download': {
        const remote = String(params['remotePath'] ?? '');
        const name = remote.split('/').pop() || 'download.bin';
        const tmpPath = `${this.context.cacheDir}/dl-${Date.now()}-${name}`;
        try {
          wylSsh.sftpDownload(String(params['session'] ?? ''), remote, tmpPath);
          return await this.docs.saveDownloadedFile(tmpPath, name);
        } finally {
          if (fileIo.accessSync(tmpPath)) fileIo.unlinkSync(tmpPath);
        }
      }

      case 'close': {
        const sid = String(params['session'] ?? '');
        const t = this.telnets.get(sid);
        if (t) { this.telnets.delete(sid); t.close(); }
        if (this.sshSessions.delete(sid)) { wylSsh.close(sid); }
        return null;
      }

      default:
        throw new Error(`鸿蒙原生桥接暂不支持的方法：${method}`);
    }
  }

  closeAll(): void {
    this.directories.clear();
    this.telnets.forEach((t) => t.close());
    this.telnets.clear();
    this.sshSessions.forEach((sid) => wylSsh.close(sid));
    this.sshSessions.clear();
  }
}
