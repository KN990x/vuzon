/**
 * English catalogue — the SOURCE OF TRUTH for every string the user reads.
 *
 * `es.ts` is typed against this object (`satisfies Messages`), so a key added here and
 * forgotten there is a compile error, not a blank label at runtime. That compile-time
 * guarantee is why the panel carries no i18n library: the bundle budget is deliberate.
 *
 * Placeholders are `{name}` and are filled by `interpolate` in locale.ts.
 * Keys ending in `.one` / `.other` are plural forms resolved by `tn`.
 */
export const en = {
  'app.loading': 'Loading…',
  'app.sessionCheckFailed': 'Could not check the session. Check the connection to the server.',
  'app.renderFailed': 'Something went wrong on this screen. Reload to continue.',
  'app.retry': 'Retry',
  'app.skipToContent': 'Skip to content',

  'header.refresh': 'Refresh',
  'header.account': 'Account',
  'header.logout': 'Sign out',
  'header.language': 'Language',
  'header.languageCurrent': 'Language: {language}',

  'language.en': 'English',
  'language.es': 'Español',

  'login.title': 'Sign in to the panel',
  'login.username': 'Username',
  'login.password': 'Password',
  'login.submit': 'Sign in',
  'login.submitting': 'Signing in…',
  'login.error.generic': 'Could not sign in',

  // Transport-level failures, shared by every auth screen (see lib/login-error.ts).
  'auth.error.server': 'Server error. Please try again.',
  'auth.error.http': 'The server answered with an error (HTTP {status})',
  'auth.error.network': 'Could not reach the server. Check your connection.',

  'setup.title': 'Set up your panel',
  'setup.intro':
    'Choose the username and password you will use to sign in. They are stored on your '
    + 'server, hashed — not in any configuration file.',
  'setup.username': 'Username',
  'setup.password': 'Password',
  'setup.passwordHint': 'At least 12 characters.',
  'setup.passwordConfirm': 'Repeat the password',
  'setup.submit': 'Create account',
  'setup.submitting': 'Creating…',
  'setup.error.generic': 'Could not complete the setup',
  'setup.warning':
    'There is no password recovery: write it down somewhere safe.',

  'account.notice': 'Any other session that is open will be signed out.',
  'account.cancel': 'Cancel',
  'account.username.title': 'Change username',
  'account.username.current': 'Current username: {username}',
  'account.username.new': 'New username',
  'account.username.currentPassword': 'Current password',
  'account.username.submit': 'Change username',
  'account.username.submitting': 'Changing…',
  'account.username.error.generic': 'Could not change the username',
  'account.username.done': 'Username changed',
  'account.password.title': 'Change password',
  'account.password.current': 'Current password',
  'account.password.new': 'New password',
  'account.password.confirm': 'Repeat the new password',
  'account.password.submit': 'Change password',
  'account.password.submitting': 'Changing…',
  'account.password.error.generic': 'Could not change the password',
  'account.password.done': 'Password changed',

  // Confirmation modal (ConfirmDialog.tsx), which replaced window.confirm.
  'confirm.accept': 'Continue',
  'confirm.cancel': 'Cancel',
  'confirm.dismiss': 'Got it',
  'confirm.delete': 'Delete',
  'confirm.deleteAlias.title': 'Delete alias',
  'confirm.deleteDest.title': 'Delete destination',
  'confirm.deleteDestInUse.title': 'This destination is in use',
  'confirm.catchAllDisable.title': 'Pause the catch-all',
  'confirm.replaceAction.title': 'Replace the current action',

  'dashboard.eyebrow': 'Routing panel',
  // No {count}: the figure is rendered as its own element beside the label.
  'dashboard.activeAliases.one': 'active alias',
  'dashboard.activeAliases.other': 'active aliases',
  'dashboard.catchAll': 'catch-all',
  'dashboard.resource.rules': 'rules',
  'dashboard.resource.addresses': 'destinations',
  'dashboard.resource.catchAll': 'catch-all',
  'dashboard.status.partialLoad': 'Partial load: {details}',
  'dashboard.status.profileError': 'profile: {message}',
  'dashboard.status.error': 'Error: {message}',
  'dashboard.status.aliasCreated': 'Alias created',
  'dashboard.status.aliasUpdated': 'Alias updated',
  'dashboard.status.aliasPausedCatchAll':
    'Alias paused, but the catch-all now takes its mail. To cut it off, set the alias to Discard.',
  'dashboard.status.aliasDeleted': 'Alias deleted',
  'dashboard.status.destUpdated': 'Destination updated',
  'dashboard.status.catchAllUpdated': 'Catch-all updated',
  'dashboard.status.destAdded': 'Added. Check your inbox to verify it.',
  'dashboard.status.destDeleted': 'Destination deleted',
  'dashboard.status.copyFailed': 'Could not copy (are you using HTTPS?)',
  'dashboard.status.noChanges': 'No changes to save',
  'dashboard.confirm.deleteAlias': 'Delete this alias permanently?',
  'dashboard.confirm.deleteAliasUnknown':
    'This rule uses an action the panel cannot read, so it cannot show you what it currently does. '
    + 'Delete it permanently anyway?',
  'dashboard.confirm.deleteAliasCatchAll':
    'The catch-all will then take the mail sent to this address. To cut it off, keep the alias and set it to Discard.',
  'dashboard.confirm.deleteDest':
    'Delete this destination from your Cloudflare account? Rules that use it on any other domain will stop working.',
  'dashboard.confirm.deleteDestInUse':
    'This destination is used by: {aliases}. Remove or re-point those rules before deleting it.',

  'aliases.title': 'Aliases',
  'aliases.search.placeholder': 'search alias',
  'aliases.search.label': 'Search aliases',
  'aliases.count.one': '{count} rule',
  'aliases.count.other': '{count} rules',
  'aliases.countFiltered': '{shown} of {total}',
  'aliases.empty.noResults': 'No aliases found.',
  'aliases.empty.onlyCatchAll': 'No custom aliases; only the catch-all applies.',
  'aliases.empty.none': 'No aliases created yet.',
  'aliases.empty.loading': 'Loading aliases…',
  'aliases.row.fallbackName': 'alias',
  // A rule whose matcher the panel cannot read still has to be named in the list of rules
  // blocking a destination deletion.
  'aliases.row.unknownAlias': 'an unnamed rule',
  'aliases.row.nameLabel': '{name}',
  'aliases.row.badge.worker': 'Worker',
  'aliases.row.badge.fanout': 'Several destinations',
  'aliases.row.badge.readOnly': 'Read-only',
  'aliases.row.destLabel': 'Destination of {alias}',
  'aliases.row.active': 'active',
  'aliases.row.paused': 'paused',
  'aliases.row.pause': 'Pause alias',
  'aliases.row.enable': 'Enable alias',
  'aliases.row.delete': 'Delete alias',
  'aliases.row.deleteNamed': 'Delete {alias}',
  'aliases.new.placeholder': 'new-alias',
  'aliases.new.label': 'Local part of the new alias',
  'aliases.new.generate': 'Generate a random alias',
  'aliases.new.copy': 'Copy {address}',
  'aliases.new.destLabel': 'Destination of the new alias',
  'aliases.new.noVerifiedDests': 'no verified destinations',
  'aliases.new.discard': 'Discard the mail',
  'aliases.new.submit': 'Add alias',
  'aliases.row.edit': 'Edit alias',
  'aliases.row.editNamed': 'Edit {alias}',

  // Inline editor (RuleEditor.tsx), shared by an alias row and the catch-all card.
  'rules.editor.actionLabel': 'What happens to the mail',
  'rules.editor.action.keep': 'Keep current',
  'rules.editor.action.forward': 'Forward it',
  'rules.editor.action.drop': 'Discard it',
  'rules.editor.destLabel': 'Destination',
  'rules.editor.nameLabel': 'Name',
  'rules.editor.namePlaceholder': 'optional label',
  'rules.editor.save': 'Save',
  'rules.editor.cancel': 'Cancel',
  'rules.editor.noVerifiedDests':
    'Add and verify a destination before forwarding mail to it.',
  'rules.editor.workerNotice': 'This rule is handled by the Email Worker {name}.',
  'rules.editor.workerNoticeDefault': 'This rule is handled by an Email Worker.',
  'rules.editor.fanoutNotice': 'This rule forwards to several addresses: {addresses}.',
  'rules.editor.unknownNotice':
    'This rule uses an action the panel does not understand, so it can only be edited in Cloudflare.',
  'rules.editor.replaceWarning':
    'Saving another action replaces the current one. vuzon cannot restore it — you would have to set it up again in Cloudflare.',
  'rules.editor.confirmReplace':
    'This replaces the rule\'s current action, which vuzon cannot restore. Continue?',

  'dests.title': 'Destinations',
  'dests.verified': 'Verified',
  'dests.pending': 'Pending',
  'dests.delete': 'Delete destination',
  'dests.deleteNamed': 'Delete {email}',
  'dests.empty': 'No destinations yet.',
  'dests.loading': 'Loading destinations…',
  'dests.new.placeholder': 'you@email.com',
  'dests.new.label': 'New destination',
  'dests.new.submit': 'Add',

  'catchAll.title': 'Catch-all',
  'catchAll.state.unavailable': 'unavailable',
  'catchAll.state.loading': 'loading',
  'catchAll.state.active': 'active',
  'catchAll.state.paused': 'paused',
  'catchAll.description':
    'Any mail sent to an address without an alias of its own is handled by this rule. '
    + 'It always matches every address — only what it does with the mail can be changed.',
  'catchAll.loadError': 'Could not load the catch-all rule',
  'catchAll.noAction': 'No action configured',
  'catchAll.toggle.enable': 'Enable the catch-all',
  'catchAll.toggle.pause': 'Pause the catch-all',
  'catchAll.edit': 'Edit the catch-all',
  'catchAll.confirmDisable':
    'With the catch-all paused, mail sent to an address with no alias will be rejected. Continue?',

  // The footer control opens the Ko-fi widget in a modal (KofiDialog.tsx) rather than
  // navigating away, which is what the aria-label spells out — the visible label is the
  // invitation, and a button that reads like a link owes a screen reader the difference.
  'footer.kofi': 'Buy me a coffee',
  'footer.kofi.aria': 'Buy me a coffee on Ko-fi (opens a dialog)',
  'footer.github': 'GitHub',
  'footer.github.aria': 'vuzon source code on GitHub (opens in a new tab)',

  // Ko-fi support dialog.
  'kofi.title': 'Support vuzon',
  'kofi.subtitle': 'Ko-fi handles the payment — this panel sends nothing.',
  'kofi.frameTitle': 'Ko-fi support panel',
  'kofi.loading': 'Loading Ko-fi…',
  'kofi.blocked': 'The widget did not load. A content blocker or an offline host will do that.',
  'kofi.openExternal': 'Open on ko-fi.com',
  'kofi.close': 'Close',

  // How a rule's action is rendered in the list (see lib/rules.ts).
  'rule.action.drop': 'Discard',
  'rule.action.worker': 'Worker: {value}',
  'rule.action.workerDefault': 'Email Worker',

  // Server error codes (@vuzon/core `http/error-codes.js`) and the ones the client raises
  // itself. Every code MUST have an entry: tests/architecture/error-codes-guard.test.js
  // fails CI otherwise.
  'error.unknown': 'Something went wrong',
  'error.auth.setup_required': 'The panel has not been set up yet.',
  'error.auth.invalid_credentials': 'Invalid credentials',
  'error.auth.current_password_invalid': 'The current password is not correct',
  'error.auth.unauthorized': 'Session expired',
  'error.auth.reconnect_required': 'Reconnect your Cloudflare account to continue.',
  'error.setup.already_done':
    'This panel is already set up. Sign in with the credentials you chose.',
  'error.setup.host_not_allowed':
    'For safety, the panel can only be set up from its IP address or a local name. Open it that way, or add this address to VUZON_ALLOWED_HOSTS and restart it.',
  'error.rate_limit.login': 'Too many sign-in attempts. Wait a moment and try again.',
  'error.rate_limit.credential': 'Too many attempts. Wait a moment and try again.',
  'error.rate_limit.api': 'Too many requests. Wait a moment and try again.',
  'error.validation.invalid': 'Invalid data',
  'error.request.malformed': 'The request body is not valid JSON.',
  'error.request.too_large': 'The request body is too large.',
  'error.rules.catch_all_readonly':
    'The catch-all rule cannot be modified or deleted from this API.',
  'error.rules.not_editable':
    'This rule uses an action the panel does not understand, so it cannot be edited here.',
  'error.rules.duplicate_alias': 'The alias {alias} already exists.',
  'error.dest.unknown':
    '{email} is not in the account\'s destination list. Add it as a destination first.',
  'error.dest.unverified':
    'The destination {email} is not verified in Cloudflare. '
    + 'Check its inbox and confirm the address before creating the alias.',
  'error.dest.in_use':
    'Cannot delete {email}: it is still used by {aliases}. '
    + 'Remove or re-point those rules first.',
  'error.dest.not_found': 'That destination no longer exists. Refresh the panel.',
  'error.dest.duplicate': '{email} is already one of your destinations.',
  'error.dest.usage_check_failed':
    'Could not verify whether this destination is still in use. Try again later.',
  'error.csrf.blocked': 'Cross-origin request blocked.',
  'error.zone.not_found': 'That domain is not in your vuzon.',
  'error.zone.lost_access': 'Your Cloudflare account no longer has access to this domain.',
  'error.routing.foreign_mx':
    'This domain already receives mail through {hosts}. Delete those MX records in Cloudflare before enabling Email Routing.',
  'error.registrar.unavailable': 'That domain is not available.',
  'error.registrar.tld_unsupported': 'Cloudflare does not register that extension through its API.',
  'error.registrar.premium_unsupported': 'Premium domains cannot be bought from the panel.',
  'error.registrar.price_changed': 'The price changed. Check the new price before buying.',
  'error.registrar.payment_method_missing':
    'Your Cloudflare account has no default payment method. Add one in Cloudflare and try again.',
  'error.registrar.payment_failed': 'The payment was declined. Check the payment method in Cloudflare.',
  'error.registrar.contact_missing':
    'Your Cloudflare account has no default registrant contact. Add one in Cloudflare and try again.',
  'error.registrar.agreement_required':
    'Accept the domain registration agreement in Cloudflare and try again.',
  'error.registrar.in_progress': 'A registration for that domain is already in progress.',
  'error.registrar.failed': 'The registration failed. Nothing was charged for a failed registration.',
  'error.registrar.status_unknown': 'The registration status is not known yet. Check again in a moment.',
  'error.registrar.scope_missing':
    'The Cloudflare authorisation does not include domain registration. Grant it to buy domains.',
  'error.cloudflare.generic':
    'Could not complete the operation with Cloudflare. Check the configuration or try again later.',
  'error.server.internal': 'Internal server error',
  'error.server.not_found': 'Not found',
  'error.client.non_json': 'Unexpected response from the server (HTTP {status})',
  'error.client.invalid_json': 'Invalid JSON response from the server (HTTP {status})',
  'error.client.network': 'Could not reach the server. Check your connection.',
  'error.client.timeout': 'The server took too long to answer. Check the connection and retry.',

  // Field labels and per-issue slugs of a `validation.invalid` response.
  'error.field.email': 'Email',
  'error.field.localPart': 'Alias',
  'error.field.action': 'Action',
  'error.field.name': 'Name',
  'error.field.username': 'Username',
  'error.field.password': 'Password',
  'error.field.passwordConfirm': 'Password confirmation',
  'error.field.currentPassword': 'Current password',
  'error.field.newUsername': 'New username',
  'error.field.newPassword': 'New password',
  'error.field.newPasswordConfirm': 'New password confirmation',
  'error.field.domain': 'Domain',
  'error.field.domains': 'Domains',
  'error.field.q': 'Search',
  'error.field.expectedPrice': 'Price',
  'error.issue.email.invalid': 'invalid email format',
  'error.issue.alias.empty': 'the alias cannot be empty',
  'error.issue.alias.too_long': 'the alias is too long',
  'error.issue.alias.charset':
    'only lowercase letters, digits, dots, underscores and hyphens; must start and end with a letter or digit; no consecutive separators',
  'error.issue.dest_email.invalid': 'invalid destination email',
  'error.issue.action.type': 'the action must be "forward" or "drop"',
  'error.issue.action.forward_single': 'a forward action takes exactly one destination address',
  'error.issue.rule_name.too_long': 'the name is too long',
  'error.issue.rule_name.invalid': 'the name must be text',
  'error.issue.enabled.invalid': 'the enabled flag must be true or false',
  'error.issue.rule_update.empty': 'nothing to update',
  'error.issue.username.required': 'username required',
  'error.issue.username.invalid': 'invalid username',
  'error.issue.username.too_long': 'username too long',
  'error.issue.password.required': 'password required',
  'error.issue.password.invalid': 'invalid password',
  'error.issue.password.too_long': 'password too long',
  // The number is written out instead of interpolated: a validation issue is rendered
  // without params (see i18n/api-errors.ts). tests/architecture/password-policy-guard
  // keeps it in step with MIN_PASSWORD_LENGTH.
  'error.issue.password.too_short': 'the password must be at least 12 characters long',
  'error.issue.password.mismatch': 'the two passwords do not match',
  'error.issue.password.unchanged': 'the new password must be different from the current one',
  'error.issue.password.current_required': 'current password required',
  'error.issue.id.empty': 'invalid identifier',
  'error.issue.id.too_long': 'identifier too long',
  'error.issue.id.charset': 'identifier contains characters that are not allowed',
  'error.issue.domain.invalid': 'invalid domain name',
  'error.issue.domain_query.invalid': 'enter a name to search for',
  'error.issue.domain_check.count': 'check between 1 and 20 domains at a time',
  'error.issue.price.invalid': 'invalid price',
};

export type Messages = typeof en;
export type MessageKey = keyof Messages;
