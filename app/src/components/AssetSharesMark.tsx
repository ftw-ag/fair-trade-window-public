export default function AssetSharesMark({
  label = 'Asset Shares',
  sublabel,
  size = 48,
  compact = false,
  className = '',
}: {
  label?: string;
  sublabel?: string;
  size?: number;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div className={`vc-product-mark${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`.trim()}>
      <img
        src="/brand/ftw-asset-shares-seal.svg"
        alt=""
        width={size}
        height={size}
        aria-hidden="true"
      />
      <div>
        <span>{label}</span>
        {sublabel && <small>{sublabel}</small>}
      </div>
    </div>
  );
}
