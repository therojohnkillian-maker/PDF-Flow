import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { useImporter } from '../../hooks/useImporter';
import { ProgressBar } from '../common/ProgressBar';

export function ImportZone({ large = false }: { large?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const { jobs, importFiles } = useImporter();

  return (
    <div>
      <div
        role="region"
        aria-label="Import documents"
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (e.dataTransfer.files.length) void importFiles(e.dataTransfer.files);
        }}
        className={`flex flex-wrap items-center gap-5 rounded-xl2 border-[1.5px] border-dashed p-6 transition-colors ${over ? 'border-primary bg-accent/50' : 'border-secondary bg-accent/20'} ${large ? 'flex-col py-14 text-center' : ''}`}
      >
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] bg-primary text-onprimary">
          <Upload size={22} strokeWidth={1.8} aria-hidden />
        </span>
        <div className={large ? '' : 'min-w-[200px] flex-1'}>
          <h3 className="text-[15px] font-semibold">{large ? 'Your library is empty' : 'Drop a PDF or EPUB here'}</h3>
          <p className="mt-1 text-[13px] text-muted">{large ? 'Drop a PDF or EPUB here, or choose a file. Books stay on this device and nothing is uploaded.' : 'Files stay on this device. Nothing is uploaded.'}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-line px-2 py-0.5 text-[11px] font-semibold">PDF</span>
          <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-primary">EPUB</span>
          <button className="btn-primary ml-1" onClick={() => input.current?.click()}>
            Choose file
          </button>
        </div>
        <input ref={input} type="file" accept=".pdf,.epub,application/pdf,application/epub+zip" multiple className="sr-only" onChange={(e) => e.target.files && importFiles(e.target.files).finally(() => (e.target.value = ''))} />
      </div>
      {jobs.length > 0 && (
        <ul className="mt-3 flex flex-col gap-2" aria-live="polite">
          {jobs.map((j) => (
            <li key={j.fileName} className="card flex flex-col gap-2 px-4 py-3 text-sm">
              <div className="flex justify-between gap-4">
                <span className="truncate font-medium">{j.fileName}</span>
                <span className={j.stage === 'error' ? 'text-danger' : 'text-muted'}>{j.message}</span>
              </div>
              {j.stage !== 'error' && <ProgressBar value={j.fraction} label={`Importing ${j.fileName}`} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
