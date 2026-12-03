import { ConfirmDialog, createHttpPanelApi, Dashboard, useI18n } from '@vuzon/panel'
import type { AccountMenuItem, DashboardHandle } from '@vuzon/panel'
import { BookOpen, Download, FileText, Heart, Info, LogOut, Mail, Shield, Trash2, Unplug } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'

import { DeleteAccountDialog } from '../components/DeleteAccountDialog'
import { ZoneSwitcher } from '../components/ZoneSwitcher'
import { useCloudI18n } from '../i18n'
import { zoneBase } from '../lib/cloud-api'
import type { ManagedZone } from '../lib/cloud-api'
import { promptInstall, useInstallOption } from '../lib/install'
import { siteLinks, SUPPORT_MAIL } from '../lib/links'

type Pending = 'remove' | 'disconnect' | 'delete' | 'install-ios' | null

/**
 * The @vuzon/panel panel (the same as vuzon self-hosted) for one zone, with the contract at
 * /api/zones/:zoneId. The hosted service adds the domain picker (with the domain actions) and its
 * account menu: help, app, legal and session, with "Delete my account" set apart and in red.
 */
export function Panel({
  zone,
  zones,
  switchingTo,
  onSelectZone,
  onAddZone,
  onBuyDomain,
  onRemoveZone,
  onSignOut,
  onDisconnect,
  onDeleteAccount,
  onUnauthorized,
}: {
  zone: ManagedZone
  zones: ManagedZone[]
  /** Zone being opened (the current panel stays visible meanwhile). */
  switchingTo?: string | null
  onSelectZone: (zone: ManagedZone) => void
  onAddZone: () => void
  onBuyDomain: () => void
  onRemoveZone: (zone: ManagedZone) => void
  onSignOut: () => void
  onDisconnect: () => void
  onDeleteAccount: () => void
  onUnauthorized: (code?: string) => void
}) {
  const { tc } = useCloudI18n()
  const { locale } = useI18n()
  const [pending, setPending] = useState<Pending>(null)
  const dashboardRef = useRef<DashboardHandle>(null)
  const install = useInstallOption()
  const api = useMemo(() => createHttpPanelApi({ base: zoneBase(zone.id) }), [zone.id])

  const help = tc('cloud.menu.help')
  const app = tc('cloud.menu.app')
  const legal = tc('cloud.menu.legal')
  const session = tc('cloud.menu.session')

  const installItem: AccountMenuItem[] = install
    ? [
        {
          key: 'install',
          group: app,
          icon: Download,
          label: tc('cloud.menu.install'),
          onSelect: () => (install === 'prompt' ? void promptInstall() : setPending('install-ios')),
        },
      ]
    : []

  const items: AccountMenuItem[] = [
    { key: 'guide', group: help, icon: BookOpen, label: tc('cloud.menu.guide'), href: siteLinks.panelGuide(locale) },
    { key: 'how-it-works', group: help, icon: Info, label: tc('cloud.menu.howItWorks'), href: siteLinks.howItWorks(locale) },
    { key: 'support', group: help, icon: Mail, label: tc('cloud.menu.support'), href: SUPPORT_MAIL },
    ...installItem,
    { key: 'kofi', group: app, icon: Heart, label: tc('cloud.menu.kofi'), onSelect: () => dashboardRef.current?.openSupport() },
    { key: 'privacy', group: legal, icon: Shield, label: tc('cloud.menu.privacy'), href: siteLinks.privacy(locale) },
    { key: 'terms', group: legal, icon: FileText, label: tc('cloud.menu.terms'), href: siteLinks.terms(locale) },
    { key: 'disconnect', group: session, icon: Unplug, label: tc('cloud.account.disconnect'), onSelect: () => setPending('disconnect') },
    { key: 'sign-out', group: session, icon: LogOut, label: tc('cloud.account.signOut'), onSelect: onSignOut },
    {
      key: 'delete-account',
      icon: Trash2,
      tone: 'danger',
      label: tc('cloud.account.delete'),
      onSelect: () => setPending('delete'),
      separatorBefore: true,
    },
  ]

  return (
    <>
      <Dashboard
        // Another zone, another panel: nothing left over from the previous one (lists, forms, errors).
        key={zone.id}
        ref={dashboardRef}
        api={api}
        profile={{ rootDomain: zone.name }}
        slots={{
          headerStart: (
            <ZoneSwitcher
              zones={zones}
              current={zone}
              switchingTo={switchingTo ?? null}
              onSelect={onSelectZone}
              onAdd={onAddZone}
              onBuy={onBuyDomain}
              onRemove={() => setPending('remove')}
            />
          ),
          accountMenuItems: items,
          accountSummary: tc('cloud.menu.summary'),
          accountMenuFooter: tc('cloud.menu.version', { version: import.meta.env.VUZON_PANEL_VERSION }),
        }}
        onUnauthorized={onUnauthorized}
      />
      {pending === 'remove' && (
        <ConfirmDialog
          title={tc('cloud.zones.removeTitle', { domain: zone.name })}
          message={tc('cloud.zones.removeMessage')}
          confirmLabel={tc('cloud.zones.removeConfirm')}
          destructive
          onCancel={() => setPending(null)}
          onConfirm={() => {
            setPending(null)
            onRemoveZone(zone)
          }}
        />
      )}
      {pending === 'disconnect' && (
        <ConfirmDialog
          title={tc('cloud.account.disconnectTitle')}
          message={tc('cloud.account.disconnectMessage')}
          confirmLabel={tc('cloud.account.disconnectConfirm')}
          destructive
          onCancel={() => setPending(null)}
          onConfirm={() => {
            setPending(null)
            onDisconnect()
          }}
        />
      )}
      {pending === 'install-ios' && (
        <ConfirmDialog
          title={tc('cloud.install.iosTitle')}
          message={tc('cloud.install.iosMessage')}
          informational
          onCancel={() => setPending(null)}
          onConfirm={() => setPending(null)}
        />
      )}
      {pending === 'delete' && (
        <DeleteAccountDialog
          onCancel={() => setPending(null)}
          onConfirm={() => {
            setPending(null)
            onDeleteAccount()
          }}
        />
      )}
    </>
  )
}
