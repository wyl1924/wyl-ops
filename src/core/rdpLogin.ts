import type { HostProfile } from './types.ts'

export interface RdpCredentials {
  secret: string
  useSavedSecret: boolean
  rememberOnSuccess: boolean
}

type RdpIdentity = Pick<HostProfile, 'host' | 'port' | 'username' | 'rdpDomain' | 'rdpGatewayMode' | 'rdpGatewayProfileId' | 'rdpGatewayTunnelId'>

// A vault entry belongs to one destination and account. An empty domain stays
// empty. Never derive a domain from the client machine or try alternate names.
export function sameRdpLogin(a: RdpIdentity, b: RdpIdentity): boolean {
  const mode = a.rdpGatewayMode || 'direct'
  return a.host.trim().toLowerCase() === b.host.trim().toLowerCase()
    && a.port === b.port && a.username.trim() === b.username.trim()
    && (a.rdpDomain || '').trim() === (b.rdpDomain || '').trim()
    && mode === (b.rdpGatewayMode || 'direct')
    && (mode !== 'ssh' || a.rdpGatewayProfileId === b.rdpGatewayProfileId)
    && (mode !== 'tunnel' || a.rdpGatewayTunnelId === b.rdpGatewayTunnelId)
}

export function canUseRdpPassword(saved: HostProfile | undefined, target: RdpIdentity): boolean {
  return Boolean(saved && saved.protocol === 'rdp' && saved.hasSavedSecret
    && !saved.rdpRequirePassword && sameRdpLogin(saved, target))
}
