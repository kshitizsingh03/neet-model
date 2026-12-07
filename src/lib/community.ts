import { supabase } from '@/lib/supabase'

export const REACTION_EMOJIS = ['❤️', '🔥', '👍', '👎', '👏', '🚀'] as const

export interface ReactionRecord {
  id?: string
  message_id: string
  user_id: string
  emoji: string
  reactor_name?: string
}

export interface ReactorInfo {
  userId: string
  name: string
}

export interface EmojiCount {
  emoji: string
  count: number
  reactedByMe: boolean
  reactors: ReactorInfo[]
}

export type ReactionsByMessage = Record<string, EmojiCount[]>

export interface MessageSegment {
  type: 'text' | 'link'
  value: string
  href?: string
}

export interface ExtractedLink {
  display: string
  href: string
}

const URL_REGEX = /(?:https?:\/\/|www\.)[^\s<>"'`]+/gi

function trimTrailingPunctuation(rawUrl: string): string {
  let url = rawUrl
  while (url.length > 0 && /[.,!?;:'"]$/.test(url)) {
    url = url.slice(0, -1)
  }
  // Balance trailing ')' if there's no matching '(' inside
  while (url.endsWith(')')) {
    const opens = (url.match(/\(/g) || []).length
    const closes = (url.match(/\)/g) || []).length
    if (closes > opens) {
      url = url.slice(0, -1)
    } else {
      break
    }
  }
  return url
}

export function normalizeUrlHref(rawUrl: string): string {
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl
  return `https://${rawUrl}`
}

export function parseMessageSegments(text: string): MessageSegment[] {
  if (!text) return []
  const segments: MessageSegment[] = []
  let lastIndex = 0
  const rx = new RegExp(URL_REGEX.source, 'gi')

  let match: RegExpExecArray | null
  while ((match = rx.exec(text)) !== null) {
    const rawMatched = match[0]
    const cleanUrl = trimTrailingPunctuation(rawMatched)
    if (!cleanUrl) continue

    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, match.index) })
    }

    segments.push({
      type: 'link',
      value: cleanUrl,
      href: normalizeUrlHref(cleanUrl),
    })

    const trailingLen = rawMatched.length - cleanUrl.length
    lastIndex = match.index + rawMatched.length - trailingLen
    rx.lastIndex = lastIndex
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) })
  }

  return segments
}

export function extractUrlsFromText(text: string): ExtractedLink[] {
  const seen = new Set<string>()
  const links: ExtractedLink[] = []
  for (const seg of parseMessageSegments(text)) {
    if (seg.type === 'link' && seg.href && !seen.has(seg.href)) {
      seen.add(seg.href)
      links.push({ display: seg.value, href: seg.href })
    }
  }
  return links
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.focus()
    textarea.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(textarea)
    return ok
  } catch {
    return false
  }
}

export function buildReactionsMap(
  records: ReactionRecord[],
  currentUserId?: string,
  currentUserName?: string
): ReactionsByMessage {
  const grouped: Record<
    string,
    Record<string, { count: number; reactedByMe: boolean; reactors: ReactorInfo[] }>
  > = {}

  for (const rec of records) {
    if (!grouped[rec.message_id]) grouped[rec.message_id] = {}
    if (!grouped[rec.message_id][rec.emoji]) {
      grouped[rec.message_id][rec.emoji] = { count: 0, reactedByMe: false, reactors: [] }
    }
    const isMe = Boolean(currentUserId && rec.user_id === currentUserId)
    const displayName =
      rec.reactor_name?.trim() ||
      (isMe ? currentUserName?.trim() || 'You' : 'Student')

    grouped[rec.message_id][rec.emoji].count += 1
    grouped[rec.message_id][rec.emoji].reactors.push({
      userId: rec.user_id,
      name: displayName,
    })
    if (isMe) {
      grouped[rec.message_id][rec.emoji].reactedByMe = true
    }
  }

  const result: ReactionsByMessage = {}
  for (const [msgId, emojiMap] of Object.entries(grouped)) {
    result[msgId] = Object.entries(emojiMap).map(([emoji, info]) => ({
      emoji,
      count: info.count,
      reactedByMe: info.reactedByMe,
      reactors: info.reactors,
    }))
  }
  return result
}

export function applyOptimisticReaction(
  prev: ReactionsByMessage,
  messageId: string,
  emoji: string,
  currentlyReacted: boolean,
  currentUserId?: string,
  currentUserName?: string
): ReactionsByMessage {
  const existing = prev[messageId] || []
  const found = existing.find(e => e.emoji === emoji)
  const myId = currentUserId || 'me'
  const myName = currentUserName?.trim() || 'You'
  let updated: EmojiCount[]

  if (currentlyReacted) {
    updated = existing
      .map(e =>
        e.emoji === emoji
          ? {
              ...e,
              count: Math.max(0, e.count - 1),
              reactedByMe: false,
              reactors: e.reactors.filter(r => r.userId !== myId),
            }
          : e
      )
      .filter(e => e.count > 0)
  } else if (found) {
    updated = existing.map(e =>
      e.emoji === emoji
        ? {
            ...e,
            count: e.count + 1,
            reactedByMe: true,
            reactors: [...e.reactors.filter(r => r.userId !== myId), { userId: myId, name: myName }],
          }
        : e
    )
  } else {
    updated = [
      ...existing,
      {
        emoji,
        count: 1,
        reactedByMe: true,
        reactors: [{ userId: myId, name: myName }],
      },
    ]
  }

  return { ...prev, [messageId]: updated }
}

const LOCAL_REACTIONS_KEY = 'skillflow_community_reactions_local'

function readLocalReactions(): ReactionRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_REACTIONS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeLocalReactions(records: ReactionRecord[]) {
  try {
    localStorage.setItem(LOCAL_REACTIONS_KEY, JSON.stringify(records))
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchCommunityReactions(
  messageIds: string[],
  currentUserId?: string,
  currentUserName?: string
): Promise<{ map: ReactionsByMessage; records: ReactionRecord[]; usingFallback: boolean }> {
  if (messageIds.length === 0) {
    return { map: {}, records: [], usingFallback: false }
  }

  // Prefer RPC that joins reactor names for all authenticated users
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    'get_community_reactions_with_names',
    { p_message_ids: messageIds }
  )

  if (!rpcError && Array.isArray(rpcData)) {
    const rows = rpcData as ReactionRecord[]
    return {
      map: buildReactionsMap(rows, currentUserId, currentUserName),
      records: rows,
      usingFallback: false,
    }
  }

  // Fallback to direct table select + optional profile join if RPC isn't installed yet
  const { data, error } = await supabase
    .from('community_reactions')
    .select('id, message_id, user_id, emoji, profiles(name, email)')
    .in('message_id', messageIds)

  if (!error && Array.isArray(data)) {
    const rows: ReactionRecord[] = data.map((row: any) => {
      const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles
      const nameFromProf =
        prof?.name?.trim() ||
        (prof?.email ? String(prof.email).split('@')[0] : undefined)
      return {
        id: row.id,
        message_id: row.message_id,
        user_id: row.user_id,
        emoji: row.emoji,
        reactor_name: nameFromProf,
      }
    })
    return {
      map: buildReactionsMap(rows, currentUserId, currentUserName),
      records: rows,
      usingFallback: false,
    }
  }

  // Plain select fallback if profiles relation blocked
  const { data: plainData, error: plainError } = await supabase
    .from('community_reactions')
    .select('id, message_id, user_id, emoji')
    .in('message_id', messageIds)

  if (!plainError && Array.isArray(plainData)) {
    const rows = plainData as ReactionRecord[]
    return {
      map: buildReactionsMap(rows, currentUserId, currentUserName),
      records: rows,
      usingFallback: false,
    }
  }

  const local = readLocalReactions().filter(r => messageIds.includes(r.message_id))
  return {
    map: buildReactionsMap(local, currentUserId, currentUserName),
    records: local,
    usingFallback: true,
  }
}

export async function toggleCommunityReaction(
  messageId: string,
  userId: string,
  emoji: string,
  currentlyReacted: boolean,
  reactorName?: string
): Promise<{ ok: boolean; usingFallback: boolean }> {
  if (currentlyReacted) {
    const { error } = await supabase
      .from('community_reactions')
      .delete()
      .eq('message_id', messageId)
      .eq('user_id', userId)
      .eq('emoji', emoji)

    if (!error) return { ok: true, usingFallback: false }
  } else {
    const { error } = await supabase.from('community_reactions').insert({
      message_id: messageId,
      user_id: userId,
      emoji,
    })

    if (!error) return { ok: true, usingFallback: false }
  }

  // Fallback to localStorage if table doesn't exist yet
  const local = readLocalReactions()
  const next = currentlyReacted
    ? local.filter(
        r => !(r.message_id === messageId && r.user_id === userId && r.emoji === emoji)
      )
    : [...local, { message_id: messageId, user_id: userId, emoji, reactor_name: reactorName }]
  writeLocalReactions(next)
  return { ok: true, usingFallback: true }
}

const lastSeenKey = (userId: string) => `community_last_seen_${userId}`

export function getCommunityLastSeen(userId: string): string | null {
  try {
    return localStorage.getItem(lastSeenKey(userId))
  } catch {
    return null
  }
}

export function setCommunityLastSeen(userId: string, isoTimestamp: string) {
  try {
    localStorage.setItem(lastSeenKey(userId), isoTimestamp)
  } catch {
    // ignore
  }
}

export function getUnreadCommunityMessages<T extends { id: string; created_at: string; sender_id?: string }>(
  messages: T[],
  lastSeenIso: string | null,
  currentUserId?: string
): T[] {
  const incoming = currentUserId
    ? messages.filter(m => m.sender_id !== currentUserId)
    : messages
  if (!lastSeenIso) return incoming
  const lastSeenMs = new Date(lastSeenIso).getTime()
  if (Number.isNaN(lastSeenMs)) return incoming
  return incoming.filter(m => new Date(m.created_at).getTime() > lastSeenMs)
}

export interface CommunityMessageRecord {
  id: string
  sender_id: string
  message: string
  created_at: string
  sender_name?: string
  sender_role?: 'admin' | 'student' | string
}

export async function fetchCommunityMessages(
  limit = 50,
  currentUserId?: string,
  currentUserName?: string,
  currentUserRole?: string
): Promise<CommunityMessageRecord[]> {
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    'get_community_messages_with_sender',
    { p_limit: limit }
  )

  if (!rpcError && Array.isArray(rpcData)) {
    return rpcData as CommunityMessageRecord[]
  }

  // Fallback with profiles join if migration RPC is not installed yet
  const { data: joinedData, error: joinedError } = await supabase
    .from('community_messages')
    .select('id, sender_id, message, created_at, profiles(name, email, role)')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (!joinedError && Array.isArray(joinedData)) {
    return joinedData.map((row: any) => {
      const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles
      const name =
        prof?.name?.trim() ||
        (prof?.email ? String(prof.email).split('@')[0] : undefined) ||
        (row.sender_id === currentUserId ? currentUserName?.trim() : undefined) ||
        'Member'
      return {
        id: row.id,
        sender_id: row.sender_id,
        message: row.message,
        created_at: row.created_at,
        sender_name: name,
        sender_role: prof?.role || (row.sender_id === currentUserId ? currentUserRole : 'student'),
      }
    })
  }

  // Plain fallback if profiles join is blocked by RLS
  const { data: plainData } = await supabase
    .from('community_messages')
    .select('id, sender_id, message, created_at')
    .order('created_at', { ascending: false })
    .limit(limit)

  return (plainData || []).map((row: any) => ({
    id: row.id,
    sender_id: row.sender_id,
    message: row.message,
    created_at: row.created_at,
    sender_name:
      row.sender_id === currentUserId
        ? currentUserName?.trim() || 'You'
        : 'Member',
    sender_role:
      row.sender_id === currentUserId
        ? currentUserRole || 'student'
        : 'student',
  }))
}

export async function sendCommunityMessage(
  senderId: string,
  text: string,
  senderName?: string,
  senderRole?: string
): Promise<CommunityMessageRecord> {
  const { data, error } = await supabase
    .from('community_messages')
    .insert({
      sender_id: senderId,
      message: text.trim(),
    })
    .select('id, sender_id, message, created_at')
    .single()

  if (error) throw error

  return {
    ...(data as CommunityMessageRecord),
    sender_name: senderName?.trim() || (senderRole === 'admin' ? 'Admin' : 'You'),
    sender_role: senderRole || 'student',
  }
}

export async function deleteCommunityMessage(messageId: string): Promise<void> {
  const { data: deletedRows, error } = await supabase
    .from('community_messages')
    .delete()
    .eq('id', messageId)
    .select('id')

  if (error) throw error
  if (!deletedRows || deletedRows.length === 0) {
    throw new Error('Delete blocked by database policy. Run supabase_two_way_community.sql in Supabase.')
  }
}

export function formatCommunitySenderLabel(
  msg: Pick<CommunityMessageRecord, 'sender_id' | 'sender_name' | 'sender_role'>,
  currentUserId?: string
): string {
  const isSelf = Boolean(currentUserId && msg.sender_id === currentUserId)
  if (msg.sender_role === 'admin') {
    const name = msg.sender_name?.trim()
    return name && name.toLowerCase() !== 'admin'
      ? `${name} (Admin)`
      : 'NEET Preparation Admin'
  }
  const baseName = msg.sender_name?.trim() || 'Student'
  return isSelf ? `${baseName} (You)` : baseName
}
