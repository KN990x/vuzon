import { ConfirmDialog } from '@vuzon/panel'

import { useCloudI18n } from '../i18n'

/** Confirmation for "Delete my account" (panel account menu and the Reconnect screen). */
export function DeleteAccountDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const { tc } = useCloudI18n()
  return (
    <ConfirmDialog
      title={tc('cloud.account.deleteTitle')}
      message={tc('cloud.account.deleteMessage')}
      confirmLabel={tc('cloud.account.deleteConfirm')}
      destructive
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  )
}
