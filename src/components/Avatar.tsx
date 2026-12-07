import type { Profile } from '../lib/types';

export function Avatar({ profile, size = 2.4 }: { profile?: Profile; size?: number }) {
  const initial = (profile?.name || '?').trim()[0]?.toUpperCase() || '?';
  return (
    <span className="avatar" style={{ width: `${size}rem`, height: `${size}rem`, fontSize: `${size * 0.45}rem`, background: `linear-gradient(145deg, color-mix(in srgb, ${profile?.color || '#555'} 38%, #3a3d44) 0%, #25272c 100%)` }}>
      {initial}
    </span>
  );
}
