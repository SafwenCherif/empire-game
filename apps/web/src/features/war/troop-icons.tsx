export type TroopKind = 'INFANTRY' | 'ARCHERS' | 'CAVALRY' | 'CANNON' | 'KING';

const PATHS: Record<TroopKind, string> = {
  // Shield and spear
  INFANTRY:
    'M4 4h9v7c0 4-3 6-4.5 7C7 17 4 15 4 11zM18 2l2 4h-1.2v16h-1.6V6H16z',
  // Bow and arrow
  ARCHERS:
    'M5 2c8 2 13 9 14 19l-1.6.3C16.500 12.500 12 6 4.600 3.600zM4 3l15 17-.9.8L3.200 3.700zM3 21l7-7-1-1 5-2-2 5-1-1-7 7z',
  // Horse head
  CAVALRY: 'M7 22c0-4 1-6 3-8-2 1-4 1-5 0l-1-2 5-6 1-4 3 3c5 1 7 6 7 17z',
  // Gun on its wheel
  CANNON:
    'M2 9l14-4 1.200 4.200L9 11.600A5 5 0 1 1 4 13zM8 13.500a2.500 2.500 0 1 0 .010 0zM19 4l3 1-1 3-2.500-.6z',
  // Crown
  KING: 'M3 7l4.500 4L12 4l4.500 7L21 7l-2 11H5zM5 20h14v2H5z',
};

export function TroopIcon({ kind }: { kind: TroopKind }) {
  return (
    <svg viewBox="0 0 24 24" className="troop-icon" aria-hidden="true">
      <path d={PATHS[kind]} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}
