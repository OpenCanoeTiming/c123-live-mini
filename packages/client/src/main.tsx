import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClockProvider, ThemeProvider } from '@czechcanoe/rvp-design-system';
import '@czechcanoe/rvp-design-system/styles';
import App from './App';
import { applyProposal158 } from './proposal158';
import './proposal158.css';
import { appClock } from './clock';

applyProposal158(window.location.search);

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element not found');
}

createRoot(rootElement).render(
  <StrictMode>
    <ThemeProvider defaultTheme="light">
      <ClockProvider clock={appClock}>
        <App />
      </ClockProvider>
    </ThemeProvider>
  </StrictMode>
);
