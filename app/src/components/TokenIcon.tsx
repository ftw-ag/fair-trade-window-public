const ICONS: Record<string, string> = {
  SUI: '/tokens/sui.svg',
  USDC: '/tokens/usdc.svg',
};

export default function TokenIcon({ symbol, verified = true }: { symbol: string; verified?: boolean }) {
  const normalized = symbol.trim().toUpperCase();
  const src = verified ? ICONS[normalized] : undefined;
  if (src) {
    return (
      <span className="token-card-icon token-card-icon-image">
        <img src={src} alt="" />
      </span>
    );
  }
  return <span className="token-card-icon">{symbol.slice(0, 2)}</span>;
}
