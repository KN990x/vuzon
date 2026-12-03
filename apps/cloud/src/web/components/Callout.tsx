import { CircleAlert, Info, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'

type Tone = 'info' | 'warning' | 'error'

const toneClass: Record<Tone, string> = {
  info: 'border-cream/15 bg-white/[0.04] text-cream/85',
  warning: 'border-accent/35 bg-accent/[0.08] text-cream',
  error: 'border-accent-dark/40 bg-accent-dark/10 text-cream',
}

const toneIcon: Record<Tone, ReactNode> = {
  info: <Info size={15} aria-hidden className="mt-px flex-none text-cream/70" />,
  warning: <TriangleAlert size={15} aria-hidden className="mt-px flex-none text-accent" />,
  error: <CircleAlert size={15} aria-hidden className="mt-px flex-none text-accent-dark" />,
}

/**
 * Boxed notice: info, warning or error, with its icon. For what the user has to read before
 * continuing (a missing permission, who charges for the domain); API errors still go through
 * `ApiErrorLine`.
 */
export function Callout({
  tone = 'info',
  role,
  testId,
  className = '',
  children,
}: {
  tone?: Tone
  role?: 'alert' | 'status'
  testId?: string
  className?: string
  children: ReactNode
}) {
  return (
    <div
      role={role}
      data-testid={testId}
      className={`flex gap-2.5 rounded-[12px] border px-3.5 py-3 text-[12.5px] leading-relaxed ${toneClass[tone]} ${className}`}
    >
      {toneIcon[tone]}
      <div className="min-w-0">{children}</div>
    </div>
  )
}
