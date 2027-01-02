import { useState, useEffect } from 'react';

// An image from an API endpoint behind Bearer auth, as a blob URL — a plain
// <img src> can't send the Authorization header. Without src it loads nothing.
export function useAuthedImage(src) {
  const [image, setImage] = useState({});

  useEffect(() => {
    let url = null;
    let cancelled = false;
    setImage({});
    if (!src) return;

    const token = localStorage.getItem('cg_token');
    fetch(src, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.blob();
      })
      .then(blob => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setImage({ url });
      })
      .catch(() => { if (!cancelled) setImage({ failed: true }); });

    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [src]);

  return image;
}

// Used for ClassPulse slide images and the safety-screenshot viewer.
export default function AuthedImage({ src, alt = '', className = '', style }) {
  const { url, failed } = useAuthedImage(src);

  if (failed) {
    return (
      <div className={`flex items-center justify-center bg-slate-100 text-slate-400 text-xs ${className}`} style={style}>
        Image unavailable
      </div>
    );
  }
  if (!url) {
    return <div className={`animate-pulse bg-slate-100 ${className}`} style={style} />;
  }
  return <img src={url} alt={alt} className={className} style={style} />;
}
