export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number;
}

export interface SftpEntry {
  name: string;
  type: 'dir' | 'file' | 'link';
  size: number;
  mode: string;
  mtime: number;
}

export interface SftpListing {
  path: string;
  entries: SftpEntry[];
}

interface WylSsh {
  isLibssh2Ready(): boolean;
  version(): string;
  probeHostKey(host: string, port: number, timeoutSec: number): Uint8Array;
  connect(sessionId: string, host: string, port: number, user: string, auth: string, keyPath: string,
    secret: string, timeoutSec: number, expectedHostKey: Uint8Array): void;
  startShell(sessionId: string, cols: number, rows: number, onData: (data: string) => void, onExit: (reason: string) => void): void;
  write(sessionId: string, data: string): void;
  resize(sessionId: string, cols: number, rows: number): void;
  exec(sessionId: string, command: string, timeoutMs: number): ExecResult;
  checkZip(path: string): void;
  sftpList(sessionId: string, path: string): SftpListing;
  sftpMkdir(sessionId: string, path: string): void;
  sftpRename(sessionId: string, from: string, to: string): void;
  sftpRemove(sessionId: string, path: string, isDir: boolean): void;
  sftpUpload(sessionId: string, localPath: string, remotePath: string, conflict: string): void;
  sftpDownload(sessionId: string, remotePath: string, localPath: string): void;
  close(sessionId: string): void;
}

declare const wylSsh: WylSsh;
export default wylSsh;
