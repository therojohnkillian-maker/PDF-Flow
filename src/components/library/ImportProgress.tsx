import { AlertCircle, Check, ChevronDown, ChevronUp, Loader2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { cancelImport, dismissJob, isActive, setImportNotifier, useImportJobs, type ImportJob } from '../../services/importQueue';
import { usePlayer, useMediaQuery } from '../../hooks/useStores';
import { useToast } from '../common/Toast';
import { ProgressBar } from '../common/ProgressBar';
import { formatBytes } from '../../utils/format';

const pct = (j: ImportJob) => Math.round(j.fraction * 100);
const baseName = (name: string) => name.replace(/\.(pdf|epub)$/i, '');

function JobAction({ job, size = 16 }: { job: ImportJob; size?: number }) {
  if (isActive(job))
    return (
      <button className="btn-icon h-8 w-8 shrink-0 text-muted" aria-label={`Cancel import of ${job.fileName}`} onClick={() => cancelImport(job.id)}>
        <X size={size} />
      </button>
    );
  if (job.stage === 'error')
    return (
      <button className="btn-icon h-8 w-8 shrink-0 text-muted" aria-label={`Dismiss ${job.fileName}`} onClick={() => dismissJob(job.id)}>
        <X size={size} />
      </button>
    );
  return null;
}

/** Placeholder tile shown in library grids while a book is importing. */
export function PendingBookTile({ job }: { job: ImportJob }) {
  const failed = job.stage === 'error';
  const done = job.stage === 'done';
  const cancelled = job.stage === 'cancelled';
  return (
    <div className="flex min-w-0 flex-col gap-2.5" data-import-tile={job.fileName} aria-busy={isActive(job)}>
      <div className={`relative flex aspect-[2/3] w-full flex-col justify-between overflow-hidden rounded-[4px_8px_8px_4px] p-3 ${failed ? 'border border-danger/30 bg-surface' : isActive(job) ? 'skeleton' : 'bg-line'}`}>
        <span className={`self-start rounded-full px-2 py-0.5 text-[11px] font-semibold ${job.format === 'epub' ? 'bg-accent text-primary' : 'bg-surface text-ink'}`}>{job.format.toUpperCase()}</span>
        <div className="grid place-items-center text-center">
          {failed ? (
            <AlertCircle size={26} className="text-danger" aria-hidden />
          ) : done ? (
            <span className="grid h-10 w-10 place-items-center rounded-full bg-primary text-onprimary">
              <Check size={20} aria-hidden />
            </span>
          ) : cancelled ? (
            <span className="text-[13px] font-medium text-muted">Cancelled</span>
          ) : job.stage === 'queued' ? (
            <span className="text-[13px] font-medium text-muted">Waiting…</span>
          ) : (
            <span className="font-serif text-[28px] font-medium tabular-nums text-primary">{pct(job)}%</span>
          )}
        </div>
        {!failed && !cancelled && <ProgressBar value={job.stage === 'queued' ? 0 : job.fraction} className="h-[4px] bg-surface/70" label={`Importing ${job.fileName}`} />}
      </div>
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <h4 className="line-clamp-2 font-serif text-sm font-semibold leading-snug">{done && job.book ? job.book.title : baseName(job.fileName)}</h4>
          <p className={`mt-1 line-clamp-2 text-xs ${failed ? 'text-danger' : 'text-muted'}`} aria-live="polite">
            {job.message}
          </p>
        </div>
        <JobAction job={job} />
      </div>
    </div>
  );
}

/** Jobs to show as tiles at the start of a library grid. */
export function usePendingTiles() {
  return useImportJobs().filter((j) => j.stage !== 'done' || !j.book);
}

function TrayRow({ job }: { job: ImportJob }) {
  const failed = job.stage === 'error';
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-bg text-muted">
        {failed ? <AlertCircle size={16} className="text-danger" /> : job.stage === 'done' ? <Check size={16} className="text-primary" /> : <Loader2 size={16} className={isActive(job) && job.stage !== 'queued' ? 'animate-spin' : ''} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3 text-[13px]">
          <span className="truncate font-medium">{job.book?.title ?? baseName(job.fileName)}</span>
          {isActive(job) && job.stage !== 'queued' && <span className="shrink-0 tabular-nums text-muted">{pct(job)}%</span>}
        </div>
        <div className={`truncate text-[11.5px] ${failed ? 'text-danger' : 'text-muted'}`}>
          {job.stage === 'done' && job.book ? (
            <Link to={`/read/${job.book.id}`} className="font-medium text-primary hover:underline">
              Open book
            </Link>
          ) : (
            <>
              {job.message}
              {job.stage === 'queued' && ` · ${formatBytes(job.size)}`}
            </>
          )}
        </div>
        {isActive(job) && <ProgressBar value={job.stage === 'queued' ? 0 : job.fraction} className="mt-1.5 h-[3px]" label={`Importing ${job.fileName}`} />}
      </div>
      <JobAction job={job} size={15} />
    </li>
  );
}

/**
 * Floating import progress for pages without a library grid. It also owns the import notifications,
 * so it is mounted once for the whole app.
 */
export function ImportTray() {
  const toast = useToast();
  const jobs = useImportJobs();
  const { pathname } = useLocation();
  const { book } = usePlayer();
  const desktop = useMediaQuery('(min-width: 768px)');
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => setImportNotifier((n) => toast(n.message, n.tone)), [toast]);

  const onGridPage = pathname === '/' || pathname === '/library';
  const visible = jobs.filter((j) => j.stage !== 'cancelled');
  if (onGridPage || visible.length === 0) return null;

  const active = visible.filter(isActive);
  // Once everything has finished, don't cover the book the user is reading (the toast already announced it).
  if (pathname.startsWith('/read/') && active.length === 0 && !visible.some((j) => j.stage === 'error')) return null;
  const overall = active.length ? active.reduce((n, j) => n + j.fraction, 0) / active.length : 1;
  const immersive = pathname.startsWith('/read/');
  const playerShown = !!book && !pathname.startsWith('/listen/');
  const bottom = `calc(${desktop || immersive ? '1.25rem' : '5.25rem + env(safe-area-inset-bottom)'} + ${playerShown ? (desktop ? '5.5rem' : '4.5rem') : '0rem'})`;
  const title = active.length ? `Importing ${active.length === 1 ? '1 book' : `${active.length} books`}` : 'Import finished';

  return (
    <section aria-label="Imports" className="fixed right-3 z-[45] w-[min(22rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl2 border border-line bg-surface shadow-soft md:right-6" style={{ bottom }}>
      <button className="flex w-full items-center gap-3 px-4 py-3 text-left" aria-expanded={!collapsed} onClick={() => setCollapsed((c) => !c)}>
        <span className="flex-1">
          <span className="block text-[13.5px] font-semibold">{title}</span>
          {collapsed && active.length > 0 && <ProgressBar value={overall} className="mt-1.5 h-[3px]" label="Overall import progress" />}
        </span>
        {collapsed ? <ChevronUp size={16} className="text-muted" /> : <ChevronDown size={16} className="text-muted" />}
      </button>
      {!collapsed && (
        <ul className="max-h-[40vh] divide-y divide-line overflow-y-auto border-t border-line" aria-live="polite">
          {visible.map((j) => (
            <TrayRow key={j.id} job={j} />
          ))}
        </ul>
      )}
    </section>
  );
}
