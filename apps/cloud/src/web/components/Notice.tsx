import { X } from 'lucide-react'

import { useCloudI18n } from '../i18n'

/**
 * Floating notice at the bottom, styled like the panel toast (`.toast` in theme.css), but it stays
 * until closed: what it says (the account was deleted, authorization failed) must be readable
 * without hurry. `.toast` sets the vertical position (above the installed app's home indicator)
 * and the close button is 44 px on touch screens.
 */
export function Notice({
  message,
  tone = 'status',
  testId,
  onClose,
}: {
  message: string
  tone?: 'status' | 'alert'
  testId?: string
  onClose: () => void
}) {
  const { tc } = useCloudI18n()
  return (
    <div
      role={tone}
      data-testid={testId}
      data-visible="true"
      className="toast glass fixed left-1/2 z-50 flex w-max max-w-[calc(100vw-2rem-env(safe-area-inset-left)-env(safe-area-inset-right))] items-start gap-3 rounded-[16px] py-2.5 pl-5 pr-2.5 text-[12.5px] leading-relaxed text-cream/90 sm:max-w-md"
    >
      <span className="py-0.5">{message}</span>
      <button
        type="button"
        onClick={onClose}
        aria-label={tc('cloud.notice.close')}
        className="flex size-7 flex-none pointer-coarse:size-11 cursor-pointer items-center justify-center rounded-full text-cream/65 transition-colors duration-200 hover:bg-white/[0.06] hover:text-cream"
      >
        <X size={14} aria-hidden />
      </button>
    </div>
  )
}
