import { useEffect, useRef, useState } from 'react';
import { cx } from '../ds/ui';

/** A live preview route rendered at a real viewport width and scaled down to fit its box. */
export function ScaledFrame({ src, width, height, title, className }: { src: string; width: number; height: number; title: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => { setScale(Math.min(1, el.clientWidth / width)); });
    ro.observe(el);
    return () => { ro.disconnect(); };
  }, [width]);
  useEffect(() => { setLoaded(false); }, [src]);
  return (
    <div ref={box} className={cx('relative w-full overflow-hidden bg-white', className)} style={{ height: height * scale }}>
      {!loaded && <div className="skeleton absolute inset-0" />}
      <iframe title={title} src={src} onLoad={() => setLoaded(true)} loading="lazy"
        style={{ width, height, transform: `scale(${scale})`, transformOrigin: '0 0' }} className="absolute left-0 top-0 border-0" />
    </div>
  );
}
