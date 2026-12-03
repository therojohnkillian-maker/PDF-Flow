import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/index.css';
import { BenchApp } from './BenchApp';

createRoot(document.getElementById('bench-root')!).render(
  <StrictMode>
    <BenchApp />
  </StrictMode>,
);
