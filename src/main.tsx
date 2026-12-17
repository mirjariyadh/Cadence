import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {ExternalAuthBridge} from './components/ExternalAuthBridge.tsx';
import './index.css';

const isExternalAuthBridge =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('cadenceAuthBridge') === '1';

if (
  !isExternalAuthBridge &&
  window.location.protocol !== 'file:' &&
  !window.cadenceDesktop?.isDesktop
) {
  registerSW({immediate: true});
}

createRoot(document.getElementById('root')!).render(
  isExternalAuthBridge ? <ExternalAuthBridge /> : <App />
);
