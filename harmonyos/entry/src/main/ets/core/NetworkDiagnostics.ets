import { connection, http, socket } from '@kit.NetworkKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';

function bytesToColonHex(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    parts.push(bytes[i].toString(16).padStart(2, '0').toUpperCase());
  }
  return parts.join(':');
}

export class NetworkDiagnostics {
  static async tcpTest(host: string, port: number, timeoutMs = 3000): Promise<Record<string, Object>> {
    const target = host.trim();
    const started = Date.now();
    const iso = new Date().toISOString();
    if (!target || port < 1 || port > 65535) {
      return {
        'source': '本机', 'target': target, 'resolvedIp': '', 'port': port, 'protocol': 'TCP',
        'ok': false, 'status': 'error', 'statusText': '参数无效', 'latencyMs': 0,
        'rawError': '请输入有效的主机与端口', 'timestamp': iso,
      };
    }

    let resolvedIp = target;
    try {
      const addrs = await connection.getAddressesByName(target);
      if (addrs.length > 0) resolvedIp = addrs[0].address;
    } catch (err) {
      return {
        'source': '本机', 'target': target, 'resolvedIp': '', 'port': port, 'protocol': 'TCP',
        'ok': false, 'status': 'dns_failed', 'statusText': '域名解析失败',
        'latencyMs': Date.now() - started, 'rawError': String(err), 'timestamp': iso,
      };
    }

    const tcp = socket.constructTCPSocketInstance();
    const connectStart = Date.now();
    try {
      await tcp.connect({
        address: { address: resolvedIp, port, family: resolvedIp.includes(':') ? 2 : 1 },
        timeout: Math.max(500, Math.min(30000, timeoutMs)),
      });
      const ms = Math.max(1, Date.now() - connectStart);
      await tcp.close().catch(() => {});
      return {
        'source': '本机', 'target': target, 'resolvedIp': resolvedIp, 'port': port, 'protocol': 'TCP',
        'ok': true, 'status': 'connected', 'statusText': '连接成功',
        'latencyMs': ms, 'rawError': '', 'timestamp': iso,
      };
    } catch (err) {
      const ms = Math.max(1, Date.now() - connectStart);
      await tcp.close().catch(() => {});
      const msg = String(err);
      const isTimeout = new RegExp('timeout|110|timed', 'i').test(msg);
      const isRefused = new RegExp('refused|111', 'i').test(msg);
      return {
        'source': '本机', 'target': target, 'resolvedIp': resolvedIp, 'port': port, 'protocol': 'TCP',
        'ok': false,
        'status': isTimeout ? 'timeout' : isRefused ? 'refused' : 'error',
        'statusText': isTimeout ? '等待超时' : isRefused ? '连接被拒绝' : '连接失败',
        'latencyMs': ms, 'rawError': msg, 'timestamp': iso,
      };
    }
  }

  static async dnsQuery(domain: string, recordType = 'A+AAAA'): Promise<Record<string, Object>> {
    const host = domain.trim();
    const started = Date.now();
    const iso = new Date().toISOString();
    const wantTypes = recordType === 'A' ? ['A'] : recordType === 'AAAA' ? ['AAAA'] : ['A', 'AAAA'];
    const records: Array<Record<string, Object>> = [];

    try {
      const addrs = await connection.getAddressesByName(host);
      const ms = Math.max(1, Date.now() - started);
      for (const t of wantTypes) {
        const vals = addrs
          .filter(a => (t === 'AAAA' ? a.address.includes(':') : !a.address.includes(':')))
          .map(a => a.address);
        records.push({
          'type': t,
          'status': vals.length > 0 ? 'resolved' : 'nodata',
          'statusText': vals.length > 0 ? '已解析' : '无记录',
          'values': vals,
          'ttl': 0,
          'latencyMs': ms,
          'code': vals.length > 0 ? 'NOERROR' : 'NODATA',
        });
      }
    } catch (err) {
      const ms = Math.max(1, Date.now() - started);
      for (const t of wantTypes) {
        records.push({
          'type': t,
          'status': 'nxdomain',
          'statusText': '域名不存在或解析失败',
          'values': new Array<string>(),
          'ttl': 0,
          'latencyMs': ms,
          'code': 'NXDOMAIN',
          'rawError': String(err),
        });
      }
    }

    return {
      'source': '本机',
      'domain': host,
      'resolver': 'HarmonyOS 系统解析器',
      'protocol': 'DNS',
      'records': records,
      'timestamp': iso,
    };
  }

  static async httpCheck(url: string, method = 'GET', timeoutMs = 10000): Promise<Record<string, Object>> {
    const iso = new Date().toISOString();
    const cleanUrl = url.trim();
    const req = http.createHttp();
    const started = Date.now();
    try {
      const resp = await req.request(cleanUrl, {
        method: method.toUpperCase() === 'HEAD' ? http.RequestMethod.HEAD : http.RequestMethod.GET,
        connectTimeout: Math.max(1000, timeoutMs),
        readTimeout: Math.max(1000, timeoutMs),
      });
      const totalMs = Math.max(1, Date.now() - started);
      const bodyStr = typeof resp.result === 'string' ? resp.result.slice(0, 512) : '';
      return {
        'source': '本机',
        'url': cleanUrl,
        'protocol': cleanUrl.startsWith('https') ? 'HTTPS' : 'HTTP',
        'statusCode': resp.responseCode,
        'statusMessage': `HTTP ${resp.responseCode}`,
        'redirects': 0,
        'httpVersion': 'HTTP/1.1',
        'timings': { 'dnsMs': 0, 'tcpMs': 0, 'tlsMs': 0, 'ttfbMs': totalMs, 'totalMs': totalMs } as Record<string, number>,
        'bodySnippet': bodyStr,
        'error': '',
        'timestamp': iso,
      };
    } catch (err) {
      const totalMs = Math.max(1, Date.now() - started);
      return {
        'source': '本机',
        'url': cleanUrl,
        'protocol': cleanUrl.startsWith('https') ? 'HTTPS' : 'HTTP',
        'statusCode': 0,
        'statusMessage': '请求失败',
        'redirects': 0,
        'httpVersion': '',
        'timings': { 'dnsMs': 0, 'tcpMs': 0, 'tlsMs': 0, 'ttfbMs': 0, 'totalMs': totalMs } as Record<string, number>,
        'bodySnippet': '',
        'error': String(err),
        'timestamp': iso,
      };
    } finally {
      req.destroy();
    }
  }

  static async tlsCheck(host: string, port = 443, timeoutMs = 8000): Promise<Record<string, Object>> {
    const target = host.trim();
    const iso = new Date().toISOString();
    const started = Date.now();
    const tlsSock = socket.constructTLSSocketInstance();
    try {
      await tlsSock.connect({
        address: { address: target, port, family: target.includes(':') ? 2 : 1 },
        secureOptions: { useRemoteCipherPrefer: true },
      });
      const cert = await tlsSock.getRemoteCertificate();
      const md = cryptoFramework.createMd('SHA256');
      await md.update({ data: new Uint8Array(cert.data) });
      const digest = await md.digest();
      const fp = bytesToColonHex(digest.data);
      const ms = Math.max(1, Date.now() - started);
      await tlsSock.close().catch(() => {});
      return {
        'source': '本机', 'host': target, 'port': port, 'ok': true, 'authorized': true, 'authError': '',
        'subject': target, 'issuer': '', 'san': '', 'validFrom': '', 'validTo': '', 'daysRemaining': 0,
        'protocol': 'TLS', 'cipher': '', 'fingerprint256': fp, 'latencyMs': ms, 'timestamp': iso,
      };
    } catch (err) {
      const ms = Math.max(1, Date.now() - started);
      await tlsSock.close().catch(() => {});
      return {
        'source': '本机', 'host': target, 'port': port, 'ok': false, 'authorized': false, 'authError': String(err),
        'subject': '', 'issuer': '', 'san': '', 'validFrom': '', 'validTo': '', 'daysRemaining': 0,
        'protocol': 'TLS', 'cipher': '', 'fingerprint256': '', 'latencyMs': ms, 'timestamp': iso,
      };
    }
  }
}
