export function AspectIcon({ icon, size = 16 }: { icon?: string; size?: number }) {
  let w = 12;
  let h = 12;
  switch (icon) {
    case "portrait":
      w = 10;
      h = 14;
      break;
    case "landscape":
      w = 14;
      h = 10;
      break;
    case "tall":
      w = 8;
      h = 14;
      break;
    case "wide":
      w = 15;
      h = 9;
      break;
    case "ultrawide":
      w = 16;
      h = 7;
      break;
    default:
      w = 12;
      h = 12;
  }
  const x = (18 - w) / 2;
  const y = (18 - h) / 2;
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx="2"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
