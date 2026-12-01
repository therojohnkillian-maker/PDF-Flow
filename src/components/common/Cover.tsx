import type { BookMeta } from '../../types';

const PALETTES = [
  ['#183C32', '#2E5A4B', '#F4F1E6'],
  ['#C6D4A7', '#A8B9A0', '#183C32'],
  ['#2B2F2A', '#3C443D', '#F4F1E6'],
  ['#EFE9D8', '#D9D1B8', '#183C32'],
  ['#3E5C50', '#5F7D6E', '#F4F1E6'],
];

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

interface Props {
  book: Pick<BookMeta, 'id' | 'title' | 'author' | 'coverUrl'>;
  className?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

/** Real cover when the file has one, otherwise a typographic cover in the PageFlow palette. */
export function Cover({ book, className = '', size = 'md' }: Props) {
  const base = `relative aspect-[2/3] overflow-hidden rounded-[4px_8px_8px_4px] shadow-cover shrink-0 ${className}`;
  const spine = <span aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white/15 via-transparent to-transparent" />;
  if (book.coverUrl) {
    return (
      <div className={base}>
        <img src={book.coverUrl} alt="" className="h-full w-full object-cover" loading="lazy" draggable={false} />
        {spine}
        <span aria-hidden className="absolute inset-y-0 left-0 w-[5%] bg-black/10" />
      </div>
    );
  }
  const [a, b, fg] = PALETTES[hash(book.id) % PALETTES.length];
  const titleSize = { xs: 'text-[5px]', sm: 'text-[11px]', md: 'text-[15px]', lg: 'text-[24px]' }[size];
  const authorSize = { xs: 'hidden', sm: 'text-[7px]', md: 'text-[9px]', lg: 'text-[11px]' }[size];
  const pad = { xs: 'p-1', sm: 'p-2', md: 'p-3', lg: 'p-5' }[size];
  return (
    <div className={`${base} flex flex-col justify-between ${pad}`} style={{ background: `linear-gradient(160deg, ${a}, ${b})`, color: fg }}>
      <span className={`font-serif font-semibold leading-tight ${titleSize}`} style={{ textWrap: 'balance' } as React.CSSProperties}>
        {book.title}
      </span>
      <span className={`uppercase tracking-[0.08em] opacity-85 ${authorSize}`}>{book.author}</span>
      {spine}
      <span aria-hidden className="absolute inset-y-0 left-0 w-[5%] bg-black/10" />
    </div>
  );
}
