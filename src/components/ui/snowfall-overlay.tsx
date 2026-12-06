import { useEffect, useState, type CSSProperties } from 'react'
import { cn } from '@/lib/utils'

interface FlakeConfig {
  id: number
  left: number
  size: number
  duration: number
  delay: number
  drift: number
  opacity: number
  isSymbol?: boolean
  tone?: 'sky' | 'indigo'
}

const SNOW_FLAKES: FlakeConfig[] = [
  // Left edge zone (1% - 18%) — clearly visible without blocking main text
  { id: 1, left: 2, size: 7, duration: 10.5, delay: -1.5, drift: 12, opacity: 0.78, tone: 'sky' },
  { id: 2, left: 6, size: 15, duration: 13.5, delay: -6.2, drift: -14, opacity: 0.75, isSymbol: true, tone: 'indigo' },
  { id: 3, left: 10, size: 6, duration: 9.2, delay: -3.8, drift: 10, opacity: 0.72, tone: 'sky' },
  { id: 4, left: 14, size: 14, duration: 12.2, delay: -8.6, drift: -10, opacity: 0.68, isSymbol: true, tone: 'sky' },
  { id: 5, left: 17, size: 5, duration: 10.0, delay: -4.1, drift: 13, opacity: 0.65, tone: 'indigo' },
  { id: 6, left: 4, size: 13, duration: 14.5, delay: -10.5, drift: 15, opacity: 0.68, isSymbol: true, tone: 'sky' },
  { id: 7, left: 12, size: 6, duration: 11.8, delay: -2.1, drift: -12, opacity: 0.7, tone: 'indigo' },
  { id: 8, left: 8, size: 5, duration: 8.6, delay: -5.9, drift: 9, opacity: 0.66, tone: 'sky' },

  // Right edge zone (82% - 98%) — clearly visible
  { id: 9, left: 83, size: 7, duration: 11.4, delay: -2.3, drift: -12, opacity: 0.78, tone: 'sky' },
  { id: 10, left: 87, size: 15, duration: 14.8, delay: -7.8, drift: 14, opacity: 0.75, isSymbol: true, tone: 'indigo' },
  { id: 11, left: 91, size: 6, duration: 9.6, delay: -4.7, drift: -11, opacity: 0.72, tone: 'sky' },
  { id: 12, left: 95, size: 14, duration: 12.8, delay: -9.0, drift: 9, opacity: 0.7, isSymbol: true, tone: 'sky' },
  { id: 13, left: 97, size: 5, duration: 9.0, delay: -1.3, drift: -13, opacity: 0.66, tone: 'indigo' },
  { id: 14, left: 85, size: 6, duration: 13.6, delay: -11.4, drift: -14, opacity: 0.68, tone: 'indigo' },
  { id: 15, left: 93, size: 13, duration: 11.2, delay: -5.5, drift: 12, opacity: 0.7, isSymbol: true, tone: 'sky' },
  { id: 16, left: 89, size: 5, duration: 9.4, delay: -6.8, drift: -9, opacity: 0.66, tone: 'sky' },

  // Sparse gentle flakes across middle (low opacity so text stays 100% clear)
  { id: 17, left: 25, size: 5, duration: 12.5, delay: -4.0, drift: 10, opacity: 0.28, tone: 'sky' },
  { id: 18, left: 36, size: 12, duration: 14.5, delay: -9.5, drift: -10, opacity: 0.26, isSymbol: true, tone: 'indigo' },
  { id: 19, left: 48, size: 5, duration: 11.2, delay: -2.4, drift: 8, opacity: 0.24, tone: 'sky' },
  { id: 20, left: 60, size: 12, duration: 15.2, delay: -7.2, drift: -12, opacity: 0.26, isSymbol: true, tone: 'sky' },
  { id: 21, left: 72, size: 5, duration: 12.0, delay: -5.3, drift: 10, opacity: 0.28, tone: 'indigo' },
]

interface SnowfallOverlayProps {
  variant?: 'dark' | 'light'
  className?: string
}

export function SnowfallOverlay({ variant = 'dark', className }: SnowfallOverlayProps) {
  // Enable snowfall only on PC / Laptop viewports (768px and above); disabled on phones
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    return window.matchMedia('(min-width: 768px)').matches
  })

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)')
    const onChange = () => setIsDesktop(mq.matches)
    onChange()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  if (!isDesktop) return null

  return (
    <div
      aria-hidden="true"
      className={cn(
        'hidden md:block pointer-events-none select-none overflow-hidden inset-0',
        className
      )}
    >
      {SNOW_FLAKES.map((flake) => {
        const flakeStyle: CSSProperties = {
          left: `${flake.left}%`,
          top: 0,
          width: flake.isSymbol ? 'auto' : `${flake.size}px`,
          height: flake.isSymbol ? 'auto' : `${flake.size}px`,
          fontSize: flake.isSymbol ? `${flake.size}px` : undefined,
          animation: `skillflowSnowFall ${flake.duration}s linear ${flake.delay}s infinite`,
          willChange: 'transform, opacity',
          ['--snow-opacity' as string]: String(flake.opacity),
          ['--snow-drift' as string]: `${flake.drift}px`,
        }

        return (
          <span
            key={flake.id}
            style={flakeStyle}
            className={cn(
              'absolute leading-none block',
              flake.isSymbol
                ? variant === 'dark'
                  ? 'text-sky-100 drop-shadow-[0_0_6px_rgba(186,230,253,0.9)]'
                  : flake.tone === 'indigo'
                    ? 'text-[#454ADE] drop-shadow-[0_1px_3px_rgba(69,74,222,0.28)]'
                    : 'text-sky-500 drop-shadow-[0_1px_3px_rgba(14,165,233,0.35)]'
                : variant === 'dark'
                  ? 'rounded-full bg-white shadow-[0_0_8px_rgba(186,230,253,0.9)]'
                  : flake.tone === 'indigo'
                    ? 'rounded-full bg-[#454ADE]/80 ring-1 ring-[#454ADE]/25'
                    : 'rounded-full bg-sky-400/90 ring-1 ring-sky-200'
            )}
          >
            {flake.isSymbol ? '❄' : null}
          </span>
        )
      })}

      {/* Temporary Collected Snow Drift at the Bottom Edge (collects, rests, and gently melts) */}
      <div
        className="absolute inset-x-0 bottom-0 h-6 overflow-hidden pointer-events-none"
        style={{
          animation: 'skillflowSnowBank 18s ease-in-out infinite',
          transformOrigin: 'bottom center',
        }}
      >
        <svg
          viewBox="0 0 1440 48"
          preserveAspectRatio="none"
          className="w-full h-full block"
        >
          <path
            d="M0,26 C120,10 240,32 360,20 C480,8 600,30 720,18 C840,6 960,28 1080,16 C1200,4 1320,26 1440,14 L1440,48 L0,48 Z"
            fill={variant === 'dark' ? 'rgba(224, 242, 254, 0.28)' : 'rgba(125, 211, 252, 0.35)'}
          />
          <path
            d="M0,34 C160,20 300,38 460,26 C620,14 780,36 960,24 C1120,14 1280,34 1440,22 L1440,48 L0,48 Z"
            fill={variant === 'dark' ? 'rgba(255, 255, 255, 0.42)' : 'rgba(186, 230, 253, 0.55)'}
          />
        </svg>
      </div>
    </div>
  )
}
