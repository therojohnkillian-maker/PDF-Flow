export function LogoMark({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <span aria-hidden className={`relative inline-block shrink-0 rounded-lg bg-primary ${className}`}>
      <span className="absolute left-[25%] right-[25%] top-[32%] h-[7%] rounded bg-accent" />
      <span className="absolute left-[25%] right-[40%] top-[54%] h-[7%] rounded bg-accent" />
    </span>
  );
}

export function Logo() {
  return (
    <span className="flex items-center gap-2.5 px-2 font-serif text-[19px] font-semibold text-primary">
      <LogoMark />
      PageFlow
    </span>
  );
}
