import { component$ } from '@builder.io/qwik';
import { useLocation } from '@builder.io/qwik-city';
import { useI18n, t } from '../../i18n/context';
import { SvgIcon } from '../icons/SvgIcon';
import type { Translations } from '../../i18n/types';

export const Navbar = component$(() => {
  const loc = useLocation();
  const { lang } = useI18n();

  const leftLinks: { href: string; labelKey: keyof Translations; icon: string }[] = [
    { href: '/', labelKey: 'nav.dashboard', icon: 'home' },
    { href: '/transactions/', labelKey: 'nav.transactions', icon: 'arrow-transfer' },
  ];

  const rightLinks: { href: string; labelKey: keyof Translations; icon: string }[] = [
    { href: '/categories/', labelKey: 'nav.categories', icon: 'pie-chart' },
    { href: '/reports/', labelKey: 'nav.reports', icon: 'bar-chart' },
  ];

  const isActive = (href: string) => {
    if (href === '/') {
      return loc.url.pathname === '/' || loc.url.pathname === '';
    }
    if (href === '/transactions/' && loc.url.pathname.startsWith('/transactions/new')) {
      return false;
    }
    return loc.url.pathname.startsWith(href);
  };

  const renderLink = (item: { href: string; labelKey: keyof Translations; icon: string }) => {
    const active = isActive(item.href);
    return (
      <a
        key={item.href}
        href={item.href}
        aria-current={active ? 'page' : undefined}
        class={`flex-1 min-h-11 flex flex-col items-center justify-center py-1.5 px-2 rounded-full transition-colors ${
          active
            ? 'bg-amber-400 text-amber-950 font-bold shadow-xs'
            : 'text-[#5C4938] hover:text-amber-950 hover:bg-amber-100/70 font-semibold'
        }`}
      >
        <SvgIcon name={item.icon} size={18} class={active ? 'stroke-[2.4]' : 'stroke-[2]'} />
        <span class="text-[11px] tracking-tight mt-0.5 leading-none truncate max-w-full">
          {t(lang, item.labelKey)}
        </span>
      </a>
    );
  };

  return (
    <nav
      aria-label={lang === 'fr' ? 'Navigation principale' : 'Main navigation'}
      class="fixed bottom-3 left-0 right-0 z-40 px-3 pointer-events-none"
    >
      <div class="max-w-lg mx-auto pointer-events-auto bg-white/95 backdrop-blur-lg border border-amber-200/90 shadow-[0_10px_30px_rgba(120,53,15,0.14)] rounded-full px-2 py-1.5 flex items-center gap-1">
        {leftLinks.map(renderLink)}

        <a
          href="/transactions/new/"
          aria-label={t(lang, 'dashboard.quick_add')}
          title={t(lang, 'dashboard.quick_add')}
          aria-current={loc.url.pathname.startsWith('/transactions/new') ? 'page' : undefined}
          class="mx-1 shrink-0 min-h-12 min-w-12 px-4 rounded-full bg-amber-400 hover:bg-amber-500 text-amber-950 font-extrabold shadow-md border border-amber-500/40 flex items-center justify-center gap-1.5 transition-colors motion-safe:active:scale-95"
        >
          <SvgIcon name="plus" size={20} class="stroke-[2.6]" />
          <span class="hidden sm:inline text-xs">
            {lang === 'fr' ? 'Ajouter' : 'Add'}
          </span>
        </a>

        {rightLinks.map(renderLink)}
      </div>
    </nav>
  );
});
