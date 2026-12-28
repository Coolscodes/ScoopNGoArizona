'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase';
import { cn } from './utils';

// Six tabs. A tab that covers more than one page shows them in a second row.
interface NavPage {
  label: string;
  href: string;
}
const NAV: { label: string; pages: NavPage[] }[] = [
  { label: 'Today', pages: [{ label: 'Today', href: '/dashboard' }] },
  { label: 'Route', pages: [{ label: 'Route', href: '/route' }] },
  {
    label: 'Clients',
    pages: [
      { label: 'All clients', href: '/clients' },
      { label: 'Sign up', href: '/signup' },
    ],
  },
  {
    label: 'Leads',
    pages: [
      { label: 'Requests', href: '/leads' },
      { label: 'Quotes', href: '/quotes' },
    ],
  },
  {
    label: 'Money',
    pages: [
      { label: 'Invoices', href: '/invoices' },
      { label: 'Reports', href: '/reports' },
    ],
  },
  {
    label: 'More',
    pages: [
      { label: 'Assistant', href: '/assistant' },
      { label: 'Briefings', href: '/briefings' },
      { label: 'Automations', href: '/automations' },
    ],
  },
];

export function NavBar({ name }: { name?: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const isOn = (page: NavPage) => pathname === page.href || pathname.startsWith(page.href + '/');
  const current = NAV.find((group) => group.pages.some(isOn));

  async function signOut() {
    await supabaseBrowser().auth.signOut();
    router.push('/login');
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-40">
      <div className="bg-brand-dark text-white h-[60px] px-6 flex items-center justify-between">
        <span className="font-heading font-black text-[1.1rem]">Scoop N Go HQ</span>
        <div className="flex items-center gap-4">
          {name && <span className="text-sm text-white/80 hidden sm:inline">{name}</span>}
          <button
            onClick={signOut}
            className="bg-white/15 border border-white/30 text-white px-3 py-1.5 rounded-md text-[0.82rem] font-heading font-bold hover:bg-white/25"
          >
            Log out
          </button>
        </div>
      </div>
      <nav aria-label="Main" className="bg-white border-b-2 border-line sm:px-6 flex">
        {NAV.map((group) => {
          const active = group === current;
          return (
            <Link
              key={group.label}
              href={group.pages[0].href}
              aria-current={active ? 'true' : undefined}
              className={cn(
                'flex-1 sm:flex-none text-center px-1 sm:px-5 py-4 font-heading text-[0.82rem] sm:text-[0.88rem] font-bold whitespace-nowrap border-b-[3px] -mb-0.5 transition-colors',
                active
                  ? 'text-brand-dark border-brand-dark'
                  : 'text-muted border-transparent hover:text-brand'
              )}
            >
              {group.label}
            </Link>
          );
        })}
      </nav>
      {current && current.pages.length > 1 && (
        <nav aria-label={current.label} className="bg-white border-b border-line px-4 sm:px-6 py-1.5 flex gap-1.5">
          {current.pages.map((page) => (
            <Link
              key={page.href}
              href={page.href}
              aria-current={isOn(page) ? 'page' : undefined}
              className={cn(
                'px-4 py-2.5 rounded-full font-heading text-[0.82rem] font-bold whitespace-nowrap transition-colors',
                isOn(page) ? 'bg-brand-dark text-white' : 'text-muted hover:bg-black/5'
              )}
            >
              {page.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}
