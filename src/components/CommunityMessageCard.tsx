import { useState, useRef, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Copy, Check, Link2, SmilePlus, Trash2, Loader2 } from 'lucide-react'
import {
  REACTION_EMOJIS,
  parseMessageSegments,
  extractUrlsFromText,
  copyToClipboard,
  type EmojiCount,
} from '@/lib/community'

interface BurstParticle {
  id: number
  emoji: string
  x: number
  y: number
  rotate: number
  scale: number
}

interface CommunityMessageCardProps {
  id: string
  message: string
  createdAt: string
  bgClass?: string
  senderLabel?: string
  senderRole?: string
  isSelf?: boolean
  isNew?: boolean
  reactions?: EmojiCount[]
  canReact?: boolean
  onToggleReaction?: (messageId: string, emoji: string, currentlyReacted: boolean) => void
  onDelete?: (messageId: string) => void
  deleting?: boolean
}

const BURST_OFFSETS = [
  { x: -20, y: -42, rotate: -22, scale: 1.15 },
  { x: -6, y: -56, rotate: 10, scale: 1.3 },
  { x: 10, y: -48, rotate: -12, scale: 1.2 },
  { x: 22, y: -36, rotate: 24, scale: 1.05 },
  { x: 0, y: -32, rotate: 0, scale: 0.95 },
]

export function CommunityMessageCard({
  id,
  message,
  createdAt,
  bgClass = 'bg-[#454ADE]/15',
  senderLabel = 'NEET Preparation Admin',
  senderRole = 'admin',
  isSelf = false,
  isNew = false,
  reactions = [],
  canReact = true,
  onToggleReaction,
  onDelete,
  deleting = false,
}: CommunityMessageCardProps) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [reactorsOpen, setReactorsOpen] = useState(false)
  const [copiedLinks, setCopiedLinks] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [burstByEmoji, setBurstByEmoji] = useState<Record<string, BurstParticle[]>>({})
  const [poppingEmoji, setPoppingEmoji] = useState<string | null>(null)
  const pickerWrapRef = useRef<HTMLDivElement | null>(null)
  const reactorsWrapRef = useRef<HTMLDivElement | null>(null)

  const segments = parseMessageSegments(message)
  const links = extractUrlsFromText(message)

  useEffect(() => {
    if (!pickerOpen && !reactorsOpen) return
    const onDocPointerDown = (e: MouseEvent) => {
      if (pickerOpen && pickerWrapRef.current && !pickerWrapRef.current.contains(e.target as Node)) {
        setPickerOpen(false)
      }
      if (reactorsOpen && reactorsWrapRef.current && !reactorsWrapRef.current.contains(e.target as Node)) {
        setReactorsOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocPointerDown)
    return () => document.removeEventListener('mousedown', onDocPointerDown)
  }, [pickerOpen, reactorsOpen])

  const reactionMap = new Map<string, EmojiCount>(
    reactions.map(r => [r.emoji, r])
  )
  const visibleCountPills = reactions.filter(r => r.count > 0)
  const totalReactions = visibleCountPills.reduce((sum, r) => sum + r.count, 0)

  const handleCopyAllLinks = async () => {
    if (links.length === 0) return
    const payload = links.map(l => l.href).join('\n')
    const ok = await copyToClipboard(payload)
    if (ok) {
      setCopiedLinks(true)
      setTimeout(() => setCopiedLinks(false), 2000)
    }
  }

  const handleReactClick = (emoji: string, closeAfter = false) => {
    if (!canReact || !onToggleReaction) return
    const info = reactionMap.get(emoji)
    const currentlyReacted = Boolean(info?.reactedByMe)

    onToggleReaction(id, emoji, currentlyReacted)
    if (closeAfter) setPickerOpen(false)

    if (!currentlyReacted) {
      const seed = Date.now()
      const particles: BurstParticle[] = BURST_OFFSETS.map((off, idx) => ({
        id: seed + idx,
        emoji,
        x: off.x,
        y: off.y,
        rotate: off.rotate,
        scale: off.scale,
      }))

      setPoppingEmoji(emoji)
      setBurstByEmoji(prev => ({ ...prev, [emoji]: particles }))

      setTimeout(() => {
        setPoppingEmoji(prev => (prev === emoji ? null : prev))
      }, 420)

      setTimeout(() => {
        setBurstByEmoji(prev => {
          const next = { ...prev }
          delete next[emoji]
          return next
        })
      }, 800)
    }
  }

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className={`rounded-2xl p-4 sm:p-5 flex flex-col gap-3 transition-shadow duration-200 hover:shadow-[-6px_6px_32px_8px_rgba(192,192,192,0.22)] ${bgClass}`}
    >
      {/* Top Row: Sender + NEW Badge + Timestamp */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`-rotate-2 text-[11px] font-semibold px-3.5 py-1 rounded-full uppercase tracking-wider ${
              senderRole === 'admin'
                ? 'bg-[#0A0A0A]/90 text-white'
                : isSelf
                  ? 'bg-[#439775] text-white'
                  : 'bg-[#454ADE] text-white'
            }`}
          >
            {senderLabel}
          </span>
          {isNew && (
            <motion.span
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="px-2.5 py-0.5 rounded-full bg-[#FF3040] text-white text-[10px] font-bold tracking-wide uppercase shadow-xs"
            >
              New
            </motion.span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-medium text-[#222222]/60 shrink-0">
            {new Date(createdAt).toLocaleString([], {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>

          {onDelete && (
            confirmDelete ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => onDelete(id)}
                  className="px-2.5 py-1 rounded-full bg-[#FF0F67] hover:opacity-90 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                >
                  {deleting ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Confirm'}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                  className="px-2 py-1 rounded-full bg-white/85 hover:bg-white text-[#0A0A0A] text-[10px] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                title="Delete message"
                aria-label="Delete message"
                className="w-7 h-7 rounded-full bg-white/80 hover:bg-[#FF0F67]/15 text-[#FF0F67] flex items-center justify-center cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )
          )}
        </div>
      </div>

      {/* Message Body with Clickable Links */}
      <p className="text-sm md:text-base text-[#0A0A0A] leading-relaxed whitespace-pre-wrap font-medium break-words select-text">
        {segments.map((seg, i) =>
          seg.type === 'link' && seg.href ? (
            <a
              key={i}
              href={seg.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#454ADE] underline underline-offset-2 decoration-[#454ADE]/50 hover:decoration-[#454ADE] font-semibold break-all"
            >
              {seg.value}
            </a>
          ) : (
            <span key={i}>{seg.value}</span>
          )
        )}
      </p>

      {/* Bottom Action Bar: Single React Icon (opens 5 emojis) + Active Reaction Counts + Compact Link Count & Copy */}
      <div className="pt-2 border-t border-[#0A0A0A]/8 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Single React Trigger Button + 5-Emoji Popover */}
          <div ref={pickerWrapRef} className="relative inline-flex">
            <motion.button
              type="button"
              disabled={!canReact}
              whileTap={canReact ? { scale: 0.9 } : undefined}
              onClick={() => canReact && setPickerOpen(prev => !prev)}
              aria-label="React to message"
              title="React"
              className={`inline-flex items-center justify-center w-8 h-8 rounded-full transition-all select-none ${
                canReact ? 'cursor-pointer' : 'cursor-default opacity-60'
              } ${
                pickerOpen
                  ? 'bg-[#0A0A0A] text-white shadow-sm'
                  : 'bg-white/85 hover:bg-white text-[#0A0A0A]/80 border border-[#0A0A0A]/12'
              }`}
            >
              <SmilePlus className="w-4 h-4" />
            </motion.button>

            <AnimatePresence>
              {pickerOpen && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.85, y: 6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.85, y: 6 }}
                  transition={{ type: 'spring', stiffness: 450, damping: 26 }}
                  className="absolute bottom-full left-0 mb-2 z-30 flex items-center gap-1 px-2 py-1.5 rounded-full bg-white shadow-[0_10px_30px_rgba(10,10,10,0.16)] border border-[#0A0A0A]/10"
                >
                  {REACTION_EMOJIS.map((emoji) => {
                    const reactedByMe = Boolean(reactionMap.get(emoji)?.reactedByMe)
                    return (
                      <motion.button
                        key={emoji}
                        type="button"
                        whileHover={{ scale: 1.25, y: -2 }}
                        whileTap={{ scale: 0.85 }}
                        onClick={() => handleReactClick(emoji, true)}
                        aria-label={`React with ${emoji}`}
                        className={`w-8 h-8 rounded-full flex items-center justify-center text-base cursor-pointer transition-colors ${
                          reactedByMe
                            ? 'bg-[#FF3040]/15 ring-2 ring-[#FF3040]/70'
                            : 'hover:bg-[#f2f2f2]'
                        }`}
                      >
                        {emoji}
                      </motion.button>
                    )
                  })}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Only show emojis that have count > 0 */}
          {visibleCountPills.map((item) => {
            const bursts = burstByEmoji[item.emoji] || []
            const isPopping = poppingEmoji === item.emoji

            return (
              <div key={item.emoji} className="relative inline-flex">
                <AnimatePresence>
                  {bursts.map((particle) => (
                    <motion.span
                      key={particle.id}
                      initial={{ opacity: 1, x: 0, y: 0, scale: 0.4, rotate: 0 }}
                      animate={{
                        opacity: [1, 1, 0],
                        x: particle.x,
                        y: particle.y,
                        scale: [0.6, particle.scale, 0.85],
                        rotate: particle.rotate,
                      }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.72, ease: 'easeOut' }}
                      className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 text-base select-none z-20"
                    >
                      {particle.emoji}
                    </motion.span>
                  ))}
                </AnimatePresence>

                <AnimatePresence>
                  {isPopping && (
                    <motion.span
                      initial={{ scale: 0.85, opacity: 0.7 }}
                      animate={{ scale: 1.75, opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.42, ease: 'easeOut' }}
                      className="pointer-events-none absolute inset-0 rounded-full border-2 border-[#FF3040]"
                    />
                  )}
                </AnimatePresence>

                <motion.button
                  type="button"
                  disabled={!canReact}
                  whileTap={canReact ? { scale: 0.86 } : undefined}
                  animate={
                    isPopping
                      ? { scale: [1, 1.28, 0.92, 1.06, 1] }
                      : { scale: 1 }
                  }
                  transition={{ duration: 0.38 }}
                  onClick={() => handleReactClick(item.emoji)}
                  aria-label={`Toggle ${item.emoji} reaction`}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold transition-all select-none ${
                    canReact ? 'cursor-pointer' : 'cursor-default'
                  } ${
                    item.reactedByMe
                      ? 'bg-[#FF3040]/15 text-[#0A0A0A] ring-2 ring-[#FF3040]/70 shadow-xs'
                      : 'bg-white/90 hover:bg-white text-[#0A0A0A] border border-[#0A0A0A]/12'
                  }`}
                >
                  <span className="text-sm leading-none">{item.emoji}</span>
                  <span
                    className={`text-[11px] font-bold tabular-nums ${
                      item.reactedByMe ? 'text-[#FF3040]' : 'text-[#0A0A0A]'
                    }`}
                  >
                    {item.count}
                  </span>
                </motion.button>
              </div>
            )
          })}
        </div>

        {/* Right Side: Clickable Reactors Count (opens names) + Compact Link Count & Copy Button */}
        <div className="flex items-center gap-2 ml-auto">
          {totalReactions > 0 && (
            <div ref={reactorsWrapRef} className="relative inline-flex">
              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                onClick={() => setReactorsOpen(prev => !prev)}
                title="Tap to see who reacted"
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-bold tabular-nums shadow-2xs cursor-pointer transition-colors ${
                  reactorsOpen
                    ? 'bg-[#0A0A0A] text-white border-[#0A0A0A]'
                    : 'bg-white/90 hover:bg-white text-[#0A0A0A] border-[#0A0A0A]/12'
                }`}
              >
                <span>{totalReactions}</span>
                <span className={reactorsOpen ? 'text-white/80 font-semibold' : 'text-[#222222]/65 font-semibold'}>
                  reacted
                </span>
              </motion.button>

              <AnimatePresence>
                {reactorsOpen && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.9, y: 6 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.9, y: 6 }}
                    transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                    className="absolute bottom-full right-0 mb-2 z-30 w-56 rounded-2xl bg-white shadow-[0_12px_32px_rgba(10,10,10,0.18)] border border-[#0A0A0A]/10 p-3 flex flex-col gap-2"
                  >
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#222222]/55 border-b border-[#0A0A0A]/8 pb-1.5 flex items-center justify-between">
                      <span>Reacted by</span>
                      <span className="text-[#0A0A0A]">{totalReactions}</span>
                    </div>
                    <div className="flex flex-col gap-1.5 max-h-44 overflow-y-auto pr-0.5">
                      {visibleCountPills.flatMap(item =>
                        item.reactors.map((reactor, rIdx) => (
                          <div
                            key={`${item.emoji}-${reactor.userId}-${rIdx}`}
                            className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-[#f6f6f6] text-xs"
                          >
                            <span className="font-semibold text-[#0A0A0A] truncate">{reactor.name}</span>
                            <span className="text-sm leading-none shrink-0">{item.emoji}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {links.length > 0 && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={handleCopyAllLinks}
              title={`Copy ${links.length} link${links.length === 1 ? '' : 's'}`}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-bold cursor-pointer transition-colors ${
                copiedLinks
                  ? 'bg-[#439775] text-white'
                  : 'bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white'
              }`}
            >
              {copiedLinks ? (
                <>
                  <Check className="w-3 h-3" />
                  <span>Copied!</span>
                </>
              ) : (
                <>
                  <Link2 className="w-3 h-3" />
                  <span>Copy Link</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-white/20 text-[10px] font-bold tabular-nums">
                    {links.length}
                  </span>
                  <Copy className="w-3 h-3 opacity-80" />
                </>
              )}
            </motion.button>
          )}
        </div>
      </div>
    </motion.div>
  )
}
