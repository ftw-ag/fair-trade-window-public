export default function BeakerIcon({
  size = 20,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M9 3h6" />
      <path d="M10 3v6.2L5.2 18a2.1 2.1 0 0 0 1.9 3h9.8a2.1 2.1 0 0 0 1.9-3L14 9.2V3" />
      <path d="M8.1 15h7.8" />
      <path d="M10.2 18.2h3.6" />
      <circle cx="11.5" cy="16.6" r=".55" fill="currentColor" stroke="none" />
    </svg>
  );
}
