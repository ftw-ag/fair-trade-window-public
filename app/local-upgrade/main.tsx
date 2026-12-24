import { createRoot } from 'react-dom/client';
import { WalletProvider } from '../src/lib/wallet';
import SafeUpgradeConsole from './SafeUpgradeConsole';

createRoot(document.getElementById('root')!).render(
  <WalletProvider><SafeUpgradeConsole /></WalletProvider>,
);
