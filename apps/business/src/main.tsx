import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './styles.css';
import { initI18n } from './i18n';

// Languages (7.1): the catalogue loads before any screen module runs, so text in module-level constants is
// translated too. Everything with text is imported after it.
async function start() {
  await initI18n();
  const { BusinessApp } = await import('./BusinessApp');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <BusinessApp />
      </BrowserRouter>
    </StrictMode>,
  );
}

void start();
