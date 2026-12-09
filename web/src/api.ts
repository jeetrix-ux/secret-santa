// Typed client for the `api` Edge Function. VITE_API_URL=local runs the real
// handler in the browser on PGlite (no backend needed) for trying things out.

export const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'local'
export const IS_LOCAL = API_URL === 'local'

export class ApiErr extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function call<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  if (IS_LOCAL) {
    const { localCall } = await import('./devBackend')
    return (await localCall(action, params)) as T
  }
  let res: Response
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...params, action }),
    })
  } catch {
    throw new ApiErr(0, "Couldn't reach the server. Check your connection and try again.")
  }
  const data = await res.json().catch(() => ({ error: 'The server sent back something unreadable. Try again.' }))
  if (!res.ok) throw new ApiErr(res.status, data.error ?? `Request failed (${res.status})`)
  return data as T
}

export interface EventPublic {
  id: string
  name: string
  exchangeDate: string
  revealAt: string
  budget: string | null
  location: string | null
  message: string | null
  reminderDays: number
  status: 'draft' | 'drawn' | 'revealed'
  revealed: boolean
}

export interface WishItem {
  id: string
  title: string
  url: string | null
  note: string | null
  price: string | null
  priority: number
}

export interface ChatMsg {
  mine: boolean
  body: string
  at: string
}

export interface MeResponse {
  event: EventPublic
  me: { name: string; bought: boolean; isOrganizer: boolean }
  myWishlist: WishItem[]
  groupSize: number
  boughtCount: number
  giftee?: { name: string; wishlist: WishItem[] }
  toGiftee?: ChatMsg[]
  fromSanta?: ChatMsg[]
  reveal?: { mySanta: string | null; chain: { santa: string; giftee: string }[] }
}

export interface AdminParticipant {
  id: string
  name: string
  email: string
  isOrganizer: boolean
  bought: boolean
  emailStatus: 'pending' | 'sent' | 'failed'
  emailError: string | null
  lastEmailedAt: string | null
  wishlistCount: number
}

export interface AdminResponse {
  event: EventPublic
  participants: AdminParticipant[]
  boughtCount: number
  myPageUrl: string | null
  revealUrl: string
}

export interface RevealResponse {
  name: string
  locked: boolean
  revealAt?: string
  status?: string
  chain?: { santa: string; giftee: string }[]
  boughtCount?: number
  groupSize?: number
}

export interface EventInput {
  name: string
  exchangeDate: string
  revealAt?: string
  budget?: string
  location?: string
  message?: string
  reminderDays?: number
}
