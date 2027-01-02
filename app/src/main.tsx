import { createRoot } from 'react-dom/client';
import { WalletProvider } from './lib/wallet';
import './lib/walletPopup';
import { I18nProvider } from './lib/i18n';
import { SignInProvider } from './lib/signIn';
import { initTheme } from './lib/theme';
import './styles.css';
import App from './App';

initTheme();

// Slush's web wallet is how Chrome/Safari connect on mobile. The native
// in-app browser also injects the same wallet. Register it everywhere.


createRoot(document.getElementById('root')!).render(
    <WalletProvider>
      <I18nProvider>
        <SignInProvider>
          <App />
        </SignInProvider>
      </I18nProvider>
    </WalletProvider>
);
