import { menuItemClass, useMenu } from '@vuzon/panel'
import { Check, ChevronDown, LoaderCircle, Plus, ShoppingCart, Trash2 } from 'lucide-react'
import { useEffect, useId } from 'react'

import { useCloudI18n } from '../i18n'
import type { ManagedZone } from '../lib/cloud-api'

/**
 * Domain switcher in the panel header, and the menu for everything domain-related: the domains on
 * top; "Add", "Buy" and "Remove {domain}" below. The account menu keeps the account items.
 * Keyboard and focus handling come from @vuzon/panel's `useMenu` (WAI-ARIA menu pattern), and the
 * rows are those of its menus (`menuItemClass`: 44 px on touch screens).
 *
 * On a phone the menu is `fixed` full width, with 12 px on each side: anchored to the button, a
 * long name overflowed on the right at 390 px. The `fixed` is measured against the header (its
 * `backdrop-filter` makes it the containing block), which spans the full width from the top.
 */

/**
 * Domain just picked in the menu. Each zone has its own `Dashboard` (Panel gives it
 * `key={zone.id}`), so when the switch completes this switcher unmounts with the old panel and
 * focus, which `close` had left on the button, fell to `<body>`: keyboard users had to tab through
 * the page from the top again. The new panel's switcher picks it up on mount.
 */
let focusAfterSwitch: string | null = null

export function ZoneSwitcher({
  zones,
  current,
  switchingTo,
  onSelect,
  onAdd,
  onBuy,
  onRemove,
}: {
  zones: ManagedZone[]
  current: ManagedZone
  /** Id of the zone being opened: the button announces it and waits. */
  switchingTo: string | null
  onSelect: (zone: ManagedZone) => void
  onAdd: () => void
  onBuy: () => void
  onRemove: () => void
}) {
  const { tc } = useCloudI18n()
  const menuId = useId()
  const { open, toggle, onTriggerKeyDown, close, containerRef, triggerRef, menuRef } = useMenu({
    // Opens on the current domain, like the language menu opens on the active language.
    initialFocus: () => zones.findIndex((zone) => zone.id === current.id),
  })
  const target = switchingTo ? zones.find((zone) => zone.id === switchingTo) : undefined

  useEffect(() => {
    const pending = focusAfterSwitch
    focusAfterSwitch = null
    // Only if focus was lost with the old panel: never steal it from something the user already chose.
    if (pending === current.id && (document.activeElement === null || document.activeElement === document.body)) {
      triggerRef.current?.focus()
    }
    // Only on mount: it is the new panel's switcher that picks up focus.
  }, [])

  /** Closes (focus returns to the button) and then acts: the action may unmount the panel. */
  const pick = (action: () => void) => {
    close()
    action()
  }

  const rowClass = `${menuItemClass} text-cream/80 hover:text-cream`

  return (
    <div ref={containerRef} className="relative flex min-w-0">
      <button
        ref={triggerRef}
        type="button"
        data-testid="zone-switcher"
        data-zone={current.id}
        // aria-disabled rather than disabled: focus stays on the button (`close` left it there) while opening.
        onClick={() => target === undefined && toggle()}
        onKeyDown={(event) => target === undefined && onTriggerKeyDown(event)}
        aria-disabled={target !== undefined}
        aria-busy={target !== undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={tc('cloud.zones.current', { domain: current.name })}
        className="flex min-w-0 max-w-[14rem] cursor-pointer items-center gap-1.5 rounded-full border border-cream/20 bg-white/[0.03] py-1.5 pl-3 pr-2 font-mono text-[12.5px] text-cream transition-colors duration-200 hover:border-cream/40 aria-disabled:cursor-wait pointer-coarse:min-h-11"
      >
        <span className="truncate">{target?.name ?? current.name}</span>
        {target ? (
          <LoaderCircle size={14} aria-hidden className="flex-none text-accent motion-safe:animate-spin" />
        ) : (
          <ChevronDown size={14} aria-hidden className={`flex-none text-cream/70 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
        )}
      </button>
      <span role="status" className="sr-only">
        {target ? tc('cloud.zones.switching', { domain: target.name }) : ''}
      </span>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={tc('cloud.zones.label')}
          className="glass glass-menu fade-in absolute left-0 top-11 z-50 w-max min-w-56 max-w-[min(20rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-panel py-1 max-sm:fixed max-sm:inset-x-3 max-sm:top-[calc(3.75rem+env(safe-area-inset-top))] max-sm:max-h-[calc(100dvh-5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] max-sm:w-auto max-sm:max-w-none"
        >
          {zones.map((zone) => {
            const active = zone.id === current.id
            return (
              <button
                key={zone.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() =>
                  pick(() => {
                    if (active) return
                    focusAfterSwitch = zone.id
                    onSelect(zone)
                  })
                }
                className={`${menuItemClass} ${active ? 'text-accent' : 'text-cream/80 hover:text-cream'}`}
              >
                <span className="flex size-3.5 flex-none items-center justify-center">{active && <Check size={13} aria-hidden />}</span>
                <span className="truncate font-mono text-[12.5px]">{zone.name}</span>
              </button>
            )
          })}
          <div role="separator" className="my-1 h-px bg-white/[0.08]" />
          <button type="button" role="menuitem" onClick={() => pick(onAdd)} className={rowClass}>
            <Plus size={15} strokeWidth={1.8} aria-hidden className="flex-none opacity-80" />
            {tc('cloud.zones.add')}
          </button>
          <button type="button" role="menuitem" onClick={() => pick(onBuy)} className={rowClass}>
            <ShoppingCart size={15} strokeWidth={1.8} aria-hidden className="flex-none opacity-80" />
            {tc('cloud.zones.buy')}
          </button>
          <div role="separator" className="my-1 h-px bg-white/[0.08]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => pick(onRemove)}
            className={`${menuItemClass} text-accent-dark hover:text-accent`}
          >
            <Trash2 size={15} strokeWidth={1.8} aria-hidden className="flex-none opacity-80" />
            <span className="min-w-0 truncate">{tc('cloud.zones.remove', { domain: current.name })}</span>
          </button>
        </div>
      )}
    </div>
  )
}
