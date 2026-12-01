import { useCallback, useState } from 'react';
import { importFile, detectFormat, type ImportProgress } from '../services/importer';
import { useToast } from '../components/common/Toast';

export function useImporter() {
  const toast = useToast();
  const [jobs, setJobs] = useState<ImportProgress[]>([]);

  const importFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      for (const file of list) {
        if (!detectFormat(file)) {
          toast(`${file.name} isn't a PDF or EPUB, so it was skipped.`, 'error');
          continue;
        }
        const setJob = (p: ImportProgress) => setJobs((j) => [...j.filter((x) => x.fileName !== p.fileName), p]);
        try {
          const meta = await importFile(file, setJob);
          toast(meta.hasText ? `Added “${meta.title}” to your library.` : `Added “${meta.title}”. It has no text layer (likely scanned), so it opens as the original PDF and can't be narrated.`, meta.hasText ? 'success' : 'info');
        } catch (e) {
          setJob({ fileName: file.name, stage: 'error', fraction: 1, message: (e as Error).message });
          toast((e as Error).message || `Couldn't import ${file.name}.`, 'error');
        }
        setTimeout(() => setJobs((j) => j.filter((x) => x.fileName !== file.name)), 2500);
      }
    },
    [toast],
  );

  return { jobs, importFiles };
}
