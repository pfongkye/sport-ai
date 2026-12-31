import { getT } from '@/lib/i18n/server'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { DeleteAccountForm } from './delete-account-form'
import type { DictKey } from '@/lib/i18n/dictionaries/en'

const ITEMS = [
  'profile',
  'activities',
  'plans',
  'chats',
  'nutrition',
  'recipes',
  'health',
  'strava',
] as const

/**
 * "Delete account" section at the bottom of Settings (spec account-deletion, Req 1.1, 2, 7).
 * Server component: it renders the static text (what is deleted, permanence, the AI provider notice)
 * and the export link. The confirmation word, the dialog and the request are in `DeleteAccountForm`.
 * `isAdmin` comes from the session email on the server: an administrator account is refused by the
 * API (Req 1.3), so the form shows the reason up front and renders no delete button.
 */
export async function DeleteAccountSection({ isAdmin }: { isAdmin: boolean }) {
  const { t, locale } = await getT()
  const word = locale === 'fr' ? 'SUPPRIMER' : 'DELETE'

  return (
    <section
      id="delete-account"
      data-testid="delete-account"
      aria-labelledby="delete-account-title"
      className="scroll-mt-4 space-y-4 rounded-lg border border-[var(--destructive)]/50 p-4"
    >
      <h2
        id="delete-account-title"
        className="text-sm font-semibold tracking-wide text-[var(--destructive)] uppercase"
      >
        {t('accountDelete.title')}
      </h2>
      <p className="text-sm text-[var(--foreground)]">{t('accountDelete.intro')}</p>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">
          {t('accountDelete.listTitle')}
        </h3>
        <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--muted-foreground)]">
          {ITEMS.map((item) => (
            <li key={item}>{t(`accountDelete.item.${item}` as DictKey)}</li>
          ))}
        </ul>
      </div>

      <div className="space-y-1 text-sm text-[var(--foreground)]">
        <p className="font-medium">{t('accountDelete.permanent')}</p>
        <p>{t('accountDelete.comeBack')}</p>
        <p className="text-[var(--muted-foreground)]">{t('accountDelete.aiNotice')}</p>
      </div>

      <div className="space-y-2 border-t border-[var(--border)] pt-4">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">
          {t('accountDelete.export.title')}
        </h3>
        <p className="text-xs text-[var(--muted-foreground)]">{t('accountDelete.export.body')}</p>
        <a
          href="/api/account/export"
          download
          data-testid="delete-account-export"
          className={cn(
            buttonVariants({ variant: 'outline' }),
            'min-h-11 w-full whitespace-normal sm:w-auto'
          )}
        >
          {t('accountDelete.export.button')}
        </a>
      </div>

      <DeleteAccountForm word={word} isAdmin={isAdmin} />
    </section>
  )
}
