import type { MouseEvent, ReactNode } from 'react';
import { mailHref, telHref } from '../../lib/contactLinks';

interface ContactLinkProps {
  value: string | null | undefined;
  /** Třídy pro odkaz i pro obyčejný text (velikost, barva, zalamování). */
  className?: string;
  /** Třídy jen pro text hodnoty, např. `truncate` v úzké kartě. */
  textClassName?: string;
  /** Ikona nebo jiný obsah před hodnotou. */
  children?: ReactNode;
}

// Odkaz bývá uvnitř řádku nebo karty, která se celá dá otevřít. Klepnutí na
// číslo má jen volat, ne zároveň otevírat detail.
const stop = (e: MouseEvent) => e.stopPropagation();

const LINK = 'hover:text-blue-300 hover:underline underline-offset-2 transition-colors';

function ContactLink({ value, href, className = '', textClassName, children }: ContactLinkProps & { href: string | null }) {
  const text = (value ?? '').trim();
  if (!text) return null;
  const label = textClassName ? <span className={textClassName}>{text}</span> : text;
  if (!href) return <span className={className}>{children}{label}</span>;
  return (
    <a href={href} onClick={stop} className={`${className} ${LINK}`}>
      {children}{label}
    </a>
  );
}

/** Telefonní číslo jako odkaz `tel:`; když text číslo není, vypíše se jen text. */
export function PhoneLink(props: ContactLinkProps) {
  return <ContactLink {...props} href={telHref(props.value)} />;
}

/** E-mail jako odkaz `mailto:`; když text adresa není, vypíše se jen text. */
export function EmailLink(props: ContactLinkProps) {
  return <ContactLink {...props} href={mailHref(props.value)} />;
}
