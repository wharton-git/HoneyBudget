import { component$ } from '@builder.io/qwik';
import { useI18n, t } from '../../i18n/context';
import { SvgIcon } from '../icons/SvgIcon';
import { HoneyMascotSvg } from '../illustrations/HoneyMascotSvg';

interface HeaderProps {
  isOnline?: boolean;
  isAuthenticated?: boolean;
  hasPendingSync?: boolean;
  isAutoSyncing?: boolean;
}

export const Header = component$<HeaderProps>(
  ({ isOnline = true, isAuthenticated = false, hasPendingSync = false, isAutoSyncing = false }) => {
    const { lang } = useI18n();

    const syncLabel = !isOnline
      ? lang === 'fr'
        ? 'Hors-ligne'
        : 'Offline'
      : isAutoSyncing
      ? t(lang, 'sync.syncing')
      : hasPendingSync
      ? lang === 'fr'
        ? 'Synchro en attente'
        : 'Pending sync'
      : isAuthenticated
      ? lang === 'fr'
        ? 'Synchronisé'
        : 'Synced'
      : lang === 'fr'
      ? 'Local'
      : 'Local';

    return (
      <header class="sticky top-0 z-40 bg-amber-50/95 backdrop-blur-md border-b border-amber-200/80 px-4 py-2.5">
        <div class="max-w-4xl mx-auto flex items-center justify-between gap-3">
          {/* Brand */}
          <a
            href="/"
            class="flex items-center gap-2.5 group rounded-2xl py-1 pr-2 min-h-11"
          >
            <div
              aria-hidden="true"
              class="w-10 h-10 rounded-2xl bg-amber-100 border border-amber-300/80 flex items-center justify-center shadow-xs motion-safe:group-hover:scale-105 transition-transform"
            >
              <HoneyMascotSvg size={30} />
            </div>
            <span class="text-lg font-extrabold tracking-tight text-amber-950">
              HoneyBudget
            </span>
          </a>

          {/* Right actions: Sync Status & Settings */}
          <div class="flex items-center gap-2">
            <a
              href="/settings/#sync"
              class={`min-h-11 px-3 py-2 rounded-full border text-xs font-bold flex items-center gap-2 transition-colors ${
                !isOnline
                  ? 'bg-amber-100 border-amber-400 text-amber-950'
                  : hasPendingSync
                  ? 'bg-amber-100 border-amber-400 text-amber-950'
                  : isAuthenticated
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-white border-amber-300 text-amber-950 hover:bg-amber-100/60'
              }`}
              aria-label={`${t(lang, 'sync.title')} : ${syncLabel}`}
            >
              <span
                aria-hidden="true"
                class={`w-2 h-2 rounded-full shrink-0 ${
                  !isOnline
                    ? 'bg-amber-600'
                    : isAutoSyncing
                    ? 'bg-amber-500 animate-pulse'
                    : hasPendingSync
                    ? 'bg-amber-600'
                    : isAuthenticated
                    ? 'bg-emerald-600'
                    : 'bg-stone-500'
                }`}
              />
              <SvgIcon name="cloud" size={16} aria-hidden="true" />
              <span class="hidden sm:inline">{syncLabel}</span>
            </a>

            <a
              href="/settings/"
              aria-label={t(lang, 'nav.settings')}
              title={t(lang, 'nav.settings')}
              class="min-h-11 min-w-11 flex items-center justify-center rounded-full bg-white border border-amber-300 text-amber-950 hover:bg-amber-100 transition-colors"
            >
              <SvgIcon name="settings" size={18} aria-hidden="true" />
            </a>
          </div>
        </div>
      </header>
    );
  }
);
