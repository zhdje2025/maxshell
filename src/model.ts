export interface Profile {
  id: string
  name: string
  host: string
  user: string
  port: number
  identity: string
  group: string
}
export type Status = 'pending' | 'ready' | 'closed'
export interface Tab {
  id: string
  profile: Profile | null
  status: Status
}
export interface Preferences {
  fontSize: number
  cursorBlink: boolean
  scrollback: number
}
export const defaults: Preferences = { fontSize: 14, cursorBlink: true, scrollback: 5000 }
export const mac = navigator.platform.includes('Mac')
export const mod = mac ? '⌘' : 'Ctrl + Shift + '
export const uid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('')
export const blank = (): Profile => ({
  id: uid(),
  name: '',
  host: '',
  user: '',
  port: 22,
  identity: '',
  group: '',
})
export function quickProfile(text: string, port: number): Profile {
  const match = /^(?:ssh:\/\/)?([\w.][\w.-]*)@(\[[\da-f:]+\]|[\w.][\w.-]*)(?::(\d+))?$/i.exec(
    text.trim(),
  )
  if (!match) throw new Error('请填写 用户名@主机地址，例如 dev@192.168.1.10')
  const host = match[2].replace(/[\[\]]/g, '')
  if (match[3]) port = Number(match[3])
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口必须在 1 到 65535 之间')
  return { ...blank(), name: host, user: match[1], host, port }
}
export function address(p: Profile) {
  return p.user + '@' + (p.host.includes(':') ? '[' + p.host + ']' : p.host) + ':' + p.port
}
