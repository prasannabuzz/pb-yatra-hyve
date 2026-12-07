/**
 * Original generated artwork (no photography, no third-party assets): layered SVG landscapes
 * used wherever a photo would sit in the final product. Each scene has its own palette.
 */
import { useId } from 'react';
import { cx } from './ui';

export type Motif = 'peaks' | 'lake' | 'temple' | 'jungle' | 'hills' | 'city' | 'desert' | 'beach' | 'stupa' | 'road';

const PAL: Record<Motif, [string, string, string]> = {
  peaks: ['#0B3F52', '#5B8FB0', '#F2C27A'],
  lake: ['#0B5D5B', '#7CC3BC', '#FAD98F'],
  temple: ['#7A2E1E', '#D9824B', '#FCE3B4'],
  jungle: ['#123D2A', '#4E8F5A', '#E8D7A0'],
  hills: ['#2A4D3B', '#8DB48A', '#F5E1B0'],
  city: ['#1D2A44', '#4C6A9E', '#F7C65E'],
  desert: ['#7A4A1E', '#D9A15B', '#FDEBC5'],
  beach: ['#0F5875', '#45A6C6', '#FFE4B0'],
  stupa: ['#3A3396', '#8C86E5', '#FAD98F'],
  road: ['#3D2B1F', '#A07A5A', '#F7D8A8'],
};

export function Scene({ motif, className, sun = true, label }: { motif: Motif; className?: string; sun?: boolean; label?: string }) {
  const id = `sc-${useId().replace(/:/g, '')}`;
  const [deep, mid, glow] = PAL[motif];
  return (
    <svg viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice" className={cx('block', className)} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={mid} />
          <stop offset="0.75" stopColor={glow} />
        </linearGradient>
        <linearGradient id={`${id}-fade`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={deep} stopOpacity="0.2" />
          <stop offset="1" stopColor={deep} />
        </linearGradient>
      </defs>
      <rect width="400" height="260" fill={`url(#${id}-sky)`} />
      {sun && <><circle cx="300" cy="84" r="44" fill="#fff" opacity="0.18" /><circle cx="300" cy="84" r="24" fill="#FFF6E0" opacity="0.85" /></>}
      {motif === 'peaks' || motif === 'lake' ? (
        <>
          <path d="M0 170 L60 118 L95 140 L165 52 L215 110 L250 88 L320 150 L360 120 L400 150 V260 H0Z" fill="#fff" opacity="0.55" />
          <path d="M165 52 L186 80 L172 76 L158 86 Z M250 88 L266 108 L252 104 Z" fill="#fff" />
          <path d="M0 196 L70 150 L130 182 L210 128 L290 186 L350 160 L400 180 V260 H0Z" fill={deep} opacity="0.55" />
          {motif === 'lake' ? (
            <>
              <rect y="208" width="400" height="52" fill={deep} opacity="0.85" />
              {[222, 234, 246].map((yy, i) => <path key={yy} d={`M${40 + i * 50} ${yy} h${120 - i * 20}`} stroke="#fff" strokeWidth="2" opacity="0.3" strokeLinecap="round" />)}
              <path d="M120 214 l26 0 l-6 6 l-14 0z" fill="#FAD98F" />
              <path d="M133 214 l0 -16 l10 14z" fill="#fff" opacity="0.9" />
            </>
          ) : (
            <path d="M0 226 L90 196 L180 222 L290 190 L400 214 V260 H0Z" fill={`url(#${id}-fade)`} />
          )}
        </>
      ) : motif === 'temple' || motif === 'stupa' ? (
        <>
          <path d="M0 200 Q100 186 200 196 T400 192 V260 H0Z" fill={deep} opacity="0.5" />
          {motif === 'temple' ? (
            <g fill={deep}>
              <rect x="170" y="150" width="60" height="56" />
              <path d="M156 152 L200 126 L244 152Z" />
              <path d="M166 128 L200 104 L234 128Z" />
              <path d="M178 106 L200 86 L222 106Z" />
              <rect x="198" y="70" width="4" height="18" />
              <rect x="192" y="176" width="16" height="30" fill={glow} opacity="0.9" />
              <path d="M70 206 V176 H100 V206Z M62 178 L85 160 L108 178Z" opacity="0.7" />
              <path d="M300 206 V182 H326 V206Z M292 184 L313 168 L334 184Z" opacity="0.6" />
            </g>
          ) : (
            <g>
              <ellipse cx="200" cy="200" rx="74" ry="34" fill="#fff" opacity="0.92" />
              <rect x="180" y="140" width="40" height="34" fill={glow} />
              <path d="M188 155 q6 -4 12 0 q6 -4 12 0" stroke={deep} strokeWidth="3" fill="none" />
              <path d="M184 140 L200 82 L216 140Z" fill={glow} />
              {[100, 110, 120, 130].map((yy) => <rect key={yy} x={190 + (yy - 100) / 6} y={yy} width={20 - (yy - 100) / 3} height="3" fill={deep} opacity="0.5" />)}
              {[-1, 1].map((s) => <path key={s} d={`M200 86 L${200 + s * 120} 150`} stroke="#fff" strokeWidth="1" opacity="0.7" />)}
              {Array.from({ length: 9 }, (_, i) => <rect key={i} x={200 + (i - 4) * 26 - 4} y={118 + Math.abs(i - 4) * 7} width="8" height="9" fill={['#D23B48', '#F4B43C', '#2F8FC4', '#23935B', '#fff'][i % 5]} opacity="0.9" />)}
            </g>
          )}
          <rect y="226" width="400" height="34" fill={deep} />
        </>
      ) : motif === 'jungle' || motif === 'hills' ? (
        <>
          <path d="M0 160 Q90 110 190 150 T400 130 V260 H0Z" fill="#fff" opacity="0.3" />
          <path d="M0 196 Q120 150 240 192 T400 178 V260 H0Z" fill={mid} />
          {motif === 'hills'
            ? Array.from({ length: 10 }, (_, i) => <path key={i} d={`M-10 ${206 + i * 6} Q100 ${186 + i * 6} 210 ${204 + i * 6} T410 ${196 + i * 6}`} stroke={deep} strokeWidth="2.4" fill="none" opacity={0.25 + i * 0.05} />)
            : [30, 80, 140, 250, 310, 370].map((xx, i) => (
                <g key={xx} fill={deep} opacity={0.9 - i * 0.06}>
                  <rect x={xx - 3} y={160 - (i % 3) * 10} width="6" height={110} />
                  <circle cx={xx} cy={152 - (i % 3) * 10} r={24 - (i % 2) * 6} />
                </g>
              ))}
          {motif === 'jungle' && <path d="M160 214 q20 -18 46 -10 q10 -10 22 -2 l-4 14 h-60z" fill="#2b2b2b" opacity="0.75" />}
          <rect y="236" width="400" height="24" fill={deep} />
        </>
      ) : motif === 'city' ? (
        <>
          {[[20, 120], [60, 90], [100, 140], [135, 70], [180, 110], [220, 60], [262, 130], [300, 96], [340, 120], [372, 80]].map(([xx, h], i) => (
            <rect key={i} x={xx} y={260 - h - 40} width={i % 2 ? 34 : 28} height={h + 40} fill={deep} opacity={0.6 + (i % 3) * 0.12} />
          ))}
          {Array.from({ length: 40 }, (_, i) => <rect key={i} x={26 + (i * 37) % 360} y={150 + ((i * 53) % 80)} width="4" height="5" fill={glow} opacity="0.85" />)}
          <rect y="236" width="400" height="24" fill={deep} />
        </>
      ) : motif === 'desert' ? (
        <>
          <path d="M0 190 Q100 150 200 186 T400 170 V260 H0Z" fill={mid} />
          <path d="M0 226 Q140 186 260 220 T400 214 V260 H0Z" fill={deep} />
          <path d="M260 186 l20 -60 l20 60z" fill={deep} opacity="0.6" />
        </>
      ) : motif === 'beach' ? (
        <>
          <rect y="160" width="400" height="60" fill={deep} opacity="0.8" />
          {[176, 192, 206].map((yy) => <path key={yy} d={`M20 ${yy} q40 -6 80 0 t80 0 t80 0 t80 0 t80 0`} stroke="#fff" strokeWidth="1.6" fill="none" opacity="0.4" />)}
          <path d="M0 220 Q200 200 400 222 V260 H0Z" fill={glow} />
          <path d="M70 226 q4 -50 -10 -80" stroke="#3D2B1F" strokeWidth="5" fill="none" />
          <path d="M60 146 q-30 0 -40 18 M60 146 q30 -6 44 12 M60 146 q-14 -20 -40 -18 M60 146 q20 -24 42 -16" stroke="#1E5B3A" strokeWidth="6" fill="none" strokeLinecap="round" />
        </>
      ) : (
        <>
          <path d="M0 176 Q100 140 200 170 T400 160 V260 H0Z" fill={mid} opacity="0.7" />
          <path d="M150 260 L196 176 L204 176 L250 260Z" fill={deep} />
          <path d="M200 186 v10 M200 206 v14 M200 232 v18" stroke={glow} strokeWidth="3" />
        </>
      )}
    </svg>
  );
}
