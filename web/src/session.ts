// Per-device sign-in: one session token per event, kept in localStorage.

export interface MyEvent {
  code: string
  eventName: string
  name: string
}

const key = (code: string) => `santa-session-${code}`

export function getSession(code: string): string | null {
  return localStorage.getItem(key(code))
}

export function setSession(code: string, session: string) {
  localStorage.setItem(key(code), session)
}

export function clearSession(code: string) {
  localStorage.removeItem(key(code))
  localStorage.setItem('santa-my-joins', JSON.stringify(myEvents().filter((e) => e.code !== code)))
}

export function myEvents(): MyEvent[] {
  try {
    return JSON.parse(localStorage.getItem('santa-my-joins') ?? '[]')
  } catch {
    return []
  }
}

export function rememberEvent(e: MyEvent) {
  const rest = myEvents().filter((x) => x.code !== e.code)
  localStorage.setItem('santa-my-joins', JSON.stringify([e, ...rest].slice(0, 10)))
}
