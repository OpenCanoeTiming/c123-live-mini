import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@czechcanoe/rvp-design-system/styles';
import App from './App';
import { appClock } from './clock';
import { Providers } from './Providers';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element not found');
}

createRoot(rootElement).render(
  <StrictMode>
    <Providers clock={appClock}>
      <App />
    </Providers>
  </StrictMode>
);
