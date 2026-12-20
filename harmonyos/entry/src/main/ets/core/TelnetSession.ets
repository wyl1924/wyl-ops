import { socket } from '@kit.NetworkKit';
import { util } from '@kit.ArkTS';

const IAC = 255;
const DONT = 254;
const DO = 253;
const WONT = 252;
const WILL = 251;
const SB = 250;
const SE = 240;

const OPT_ECHO = 1;
const OPT_SGA = 3;
const OPT_TTYPE = 24;
const OPT_NAWS = 31;

export interface TelnetNegotiated {
  remoteEcho: boolean;
  sgaAgreed: boolean;
  nawsAgreed: boolean;
  terminalType: string;
}

/**
 * Full RFC 854 / RFC 1073 Telnet client over HarmonyOS @kit.NetworkKit TCPSocket.
 */
export class TelnetSession {
  private readonly tcp: socket.TCPSocket;
  private readonly decoder = util.TextDecoder.create('utf-8');
  private readonly encoder = new util.TextEncoder();
  private readonly terminalType: string;
  private readonly enableNaws: boolean;

  private cols = 80;
  private rows = 24;
  private remoteEcho = false;
  private sgaAgreed = false;
  private nawsAgreed = false;
  private closed = false;
  private parseState: 'text' | 'iac' | 'will' | 'wont' | 'do' | 'dont' | 'sb' | 'sbIac' = 'text';
  private sbBuf: number[] = [];
  private onDataCb: ((data: string) => void) | null = null;
  private onExitCb: ((reason: string) => void) | null = null;

  private constructor(tcp: socket.TCPSocket, terminalType: string, enableNaws: boolean) {
    this.tcp = tcp;
    this.terminalType = terminalType;
    this.enableNaws = enableNaws;
  }

  static async connect(
    host: string,
    port: number,
    terminalType = 'xterm-256color',
    enableNaws = true,
    timeoutMs = 10000,
  ): Promise<TelnetSession> {
    const clean = host.trim();
    if (!clean || port < 1 || port > 65535) {
      throw new Error('请输入有效的 Telnet 主机与端口');
    }
    const tcp = socket.constructTCPSocketInstance();
    await tcp.connect({ address: { address: clean, port, family: 1 }, timeout: timeoutMs });
    return new TelnetSession(tcp, terminalType, enableNaws);
  }

  negotiated(): TelnetNegotiated {
    return {
      remoteEcho: this.remoteEcho,
      sgaAgreed: this.sgaAgreed,
      nawsAgreed: this.nawsAgreed,
      terminalType: this.terminalType,
    };
  }

  start(cols: number, rows: number, onData: (text: string) => void, onExit: (reason: string) => void): void {
    this.cols = Math.max(20, Math.min(500, cols));
    this.rows = Math.max(10, Math.min(200, rows));
    this.onDataCb = onData;
    this.onExitCb = onExit;

    this.tcp.on('message', (value: socket.SocketMessageInfo) => {
      if (this.closed) return;
      this.processIncoming(new Uint8Array(value.message));
    });
    this.tcp.on('close', () => this.finish('对端已关闭 Telnet 连接'));
    this.tcp.on('error', () => this.finish('Telnet 通道异常中断'));
  }

  write(data: string): void {
    if (this.closed) return;
    const raw = this.encoder.encodeInto(data);
    const out: number[] = [];
    for (let i = 0; i < raw.length; i++) {
      out.push(raw[i]);
      if (raw[i] === IAC) out.push(IAC);
    }
    void this.tcp.send({ data: new Uint8Array(out).buffer }).catch(() => {});
  }

  resize(cols: number, rows: number): void {
    this.cols = Math.max(20, Math.min(500, cols));
    this.rows = Math.max(10, Math.min(200, rows));
    if (this.nawsAgreed && !this.closed) {
      this.sendNaws();
    }
  }

  close(): void {
    this.finish('已手动断开 Telnet 连接');
  }

  private sendRaw(bytes: number[]): void {
    void this.tcp.send({ data: new Uint8Array(bytes).buffer }).catch(() => {});
  }

  private sendNaws(): void {
    const payload = [
      (this.cols >> 8) & 0xff,
      this.cols & 0xff,
      (this.rows >> 8) & 0xff,
      this.rows & 0xff,
    ];
    const frame: number[] = [IAC, SB, OPT_NAWS];
    for (const b of payload) {
      frame.push(b);
      if (b === IAC) frame.push(IAC);
    }
    frame.push(IAC, SE);
    this.sendRaw(frame);
  }

  private processIncoming(bytes: Uint8Array): void {
    const plain: number[] = [];
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      switch (this.parseState) {
        case 'text':
          if (b === IAC) this.parseState = 'iac';
          else plain.push(b);
          break;
        case 'iac':
          if (b === IAC) { plain.push(IAC); this.parseState = 'text'; }
          else if (b === WILL) this.parseState = 'will';
          else if (b === WONT) this.parseState = 'wont';
          else if (b === DO) this.parseState = 'do';
          else if (b === DONT) this.parseState = 'dont';
          else if (b === SB) { this.sbBuf = []; this.parseState = 'sb'; }
          else this.parseState = 'text';
          break;
        case 'will':
          this.parseState = 'text';
          if (b === OPT_ECHO) { this.remoteEcho = true; this.sendRaw([IAC, DO, b]); }
          else if (b === OPT_SGA) { this.sgaAgreed = true; this.sendRaw([IAC, DO, b]); }
          else this.sendRaw([IAC, DONT, b]);
          break;
        case 'wont':
          this.parseState = 'text';
          if (b === OPT_ECHO) this.remoteEcho = false;
          this.sendRaw([IAC, DONT, b]);
          break;
        case 'do':
          this.parseState = 'text';
          if (b === OPT_NAWS && this.enableNaws) {
            this.nawsAgreed = true;
            this.sendRaw([IAC, WILL, b]);
            this.sendNaws();
          } else if (b === OPT_TTYPE || b === OPT_SGA) {
            this.sendRaw([IAC, WILL, b]);
          } else {
            this.sendRaw([IAC, WONT, b]);
          }
          break;
        case 'dont':
          this.parseState = 'text';
          if (b === OPT_NAWS) this.nawsAgreed = false;
          this.sendRaw([IAC, WONT, b]);
          break;
        case 'sb':
          if (b === IAC) this.parseState = 'sbIac';
          else if (this.sbBuf.length < 256) this.sbBuf.push(b);
          break;
        case 'sbIac':
          if (b === SE) {
            if (this.sbBuf.length >= 2 && this.sbBuf[0] === OPT_TTYPE && this.sbBuf[1] === 1) {
              const tt = this.encoder.encodeInto(this.terminalType);
              const resp: number[] = [IAC, SB, OPT_TTYPE, 0];
              for (let k = 0; k < tt.length; k++) resp.push(tt[k]);
              resp.push(IAC, SE);
              this.sendRaw(resp);
            }
            this.sbBuf = [];
            this.parseState = 'text';
          } else {
            if (b === IAC && this.sbBuf.length < 256) this.sbBuf.push(IAC);
            this.parseState = 'sb';
          }
          break;
      }
    }
    if (plain.length > 0 && this.onDataCb) {
      this.onDataCb(this.decoder.decodeToString(new Uint8Array(plain)));
    }
  }

  private finish(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    const cb = this.onExitCb;
    this.onExitCb = null;
    this.onDataCb = null;
    void this.tcp.close().catch(() => {});
    if (cb) cb(reason);
  }
}
