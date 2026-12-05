import { useState } from 'react';
import { HeartHandshake } from 'lucide-react';
import { isSafeWebUrl } from '../lib/urlSafety';

interface SafeImageProps {
  src: string;
  alt: string;
  className?: string;
}

export function SafeImage({ src, alt, className = '' }: SafeImageProps) {
  const [failed, setFailed] = useState(false);
  const safeSrc = src && isSafeWebUrl(src, { allowRelativePath: true }) ? src.trim() : '';

  if (failed || !safeSrc) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#EAF0EC] to-[#DDE6DF] text-[#2D503F] p-6 text-center ${className}`}
      >
        <HeartHandshake className="w-8 h-8 mb-2 opacity-75" aria-hidden="true" />
        <span className="text-xs font-medium max-w-[200px]">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={safeSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
