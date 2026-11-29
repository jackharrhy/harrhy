import type { Lab, NodeName } from './unlab.ts'

export const actions = [
  { id: 'cut', label: 'Cut client link' },
  { id: 'reconnect', label: 'Reconnect' },
  { id: 'revoke', label: 'Revoke grant' },
  { id: 'apply', label: 'Apply revocation' },
  { id: 'expire', label: 'Wait for lease expiry' },
] as const
export type Action = (typeof actions)[number]['id']
export type Trace = { source: string; title: string; detail: string }

const entry = '/opt/clank/guest.mjs'
const titles: Record<string, string> = {
  'lease-issued': 'Lease issued',
  'access-before-revoke': 'Access before revocation',
  'revocation-committed': 'Revocation committed at authority',
  'access-after-commit': 'Access after commit',
  'revocation-enforced': 'Revocation applied at provider',
  'access-after-enforcement': 'Access after enforcement',
  'access-probed': 'Access check',
  'lease-expired': 'Lease expired',
  complete: 'Guest checks complete',
}

async function startListener(lab: Lab, name: NodeName, role: 'authority' | 'provider', ip: string, port: number) {
  const log = `/tmp/clank-${port}.log`
  const result = await lab.exec(name, `node ${entry} ${role} ${ip} ${port} /tmp/clank-${port}.sqlite </dev/null >${log} 2>&1 & for i in 1 2 3 4 5 6 7 8 9 10; do grep -q '^CLANK_READY ' ${log} && break; sleep 1; done; cat ${log}`)
  if (result.exitCode !== 0 || !result.output.includes('CLANK_READY ')) {
    throw new Error(`${name} ${role} did not start: ${result.output.trim()}`)
  }
}

export async function prepareScenario(lab: Lab, record: (event: Trace) => void) {
  await Promise.all([
    (async () => {
      await startListener(lab, 'node1', 'authority', '10.88.0.11', 8080)
      await startListener(lab, 'node1', 'provider', '10.88.0.11', 8081)
    })(),
    startListener(lab, 'node3', 'provider', '10.88.0.13', 8081),
  ])
  record({ source: 'Guest processes', title: 'Listeners ready', detail: 'node1: authority and provider 1. node3: provider 2.' })

  async function client(action: 'baseline' | 'probe' | 'revoke' | 'apply' | 'expire', probeTitle = 'Access check') {
    const run = await lab.exec('node2', `timeout 35 node ${entry} client ${action} /tmp/clank-client.sqlite ws://10.88.0.11:8080 ws://10.88.0.11:8081 ws://10.88.0.13:8081`)
    let count = 0
    for (const line of run.output.split('\n')) {
      if (!line.startsWith('CLANK_EVIDENCE ')) continue
      const { step, ...facts } = JSON.parse(line.slice('CLANK_EVIDENCE '.length))
      if (typeof step !== 'string' || !Object.hasOwn(titles, step)) throw new Error(`Unrecognized guest evidence: ${line}`)
      const { provider, allowed, ...rest } = facts
      const detail = Object.entries(rest).map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
      if (typeof allowed === 'boolean') detail.unshift(allowed ? 'Allowed' : 'Denied')
      record({ source: provider ? `Provider ${provider} via node2` : 'Guest client · node2', title: step === 'access-probed' ? probeTitle : titles[step], detail: detail.join(' · ') })
      count++
    }
    if (run.exitCode !== 0 || !count) throw new Error(`Guest ${action} failed (exit ${run.exitCode}): ${run.output.trim()}`)
  }

  await client('baseline')
  let linked = true
  let revocation: 'none' | 'committed' | 'applied' = 'none'
  let expiryObserved = false
  return {
    canRun(action: Action) {
      switch (action) {
        case 'cut': return linked
        case 'reconnect': return !linked
        case 'revoke': return linked && revocation === 'none'
        case 'apply': return linked && revocation === 'committed'
        case 'expire': return linked && !expiryObserved
      }
    },
    async run(action: Action) {
      switch (action) {
        case 'cut': {
          await lab.link(false)
          linked = false
          record({ source: 'unLAB switch0', title: 'Client link cut', detail: 'node2 / eth0' })
          const probe = await lab.exec('node2', 'ping -c 1 -W 2 10.88.0.11')
          const summary = probe.output.split('\n').find((line) => line.includes('packet loss')) ?? probe.output.trim()
          record({ source: 'Guest client · node2', title: 'ICMP result with client link cut', detail: `${summary} (exit ${probe.exitCode})` })
          break
        }
        case 'reconnect':
          await lab.link(true)
          linked = true
          record({ source: 'unLAB switch0', title: 'Client link restored', detail: 'node2 / eth0. Checking access using the existing grant.' })
          await client('probe', 'Access after reconnect')
          break
        case 'revoke':
          await client('revoke')
          revocation = 'committed'
          await client('probe', 'Access after commit')
          break
        case 'apply':
          await client('apply')
          revocation = 'applied'
          break
        case 'expire':
          await client('expire')
          expiryObserved = true
          break
      }
    },
  }
}
