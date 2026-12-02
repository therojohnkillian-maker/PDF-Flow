import { enqueueImports, useImportJobs } from '../services/importQueue';

/** Import files into the library. Progress lives in the app-wide queue, so it survives navigation. */
export function useImporter() {
  const jobs = useImportJobs();
  return { jobs, importFiles: async (files: FileList | File[]) => enqueueImports(files) };
}
