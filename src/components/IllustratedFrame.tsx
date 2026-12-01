import {useState, type ReactNode} from 'react';
import {ImageOff} from 'lucide-react';

interface IllustratedFrameProps {
  src: string | null | undefined;
  alt: string;
  fallbackTitle: string;
  fallbackIcon?: ReactNode;
  className?: string;
  imgClassName?: string;
  fallbackClassName?: string;
}

export function IllustratedFrame({
  src,
  alt,
  fallbackTitle,
  fallbackIcon,
  className = '',
  imgClassName = 'h-full w-full object-cover',
  fallbackClassName = 'bg-gradient-to-br from-[#EFF6FF] via-[#F8FAFF] to-[#FEF3C7]',
}: IllustratedFrameProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showFallback = !src || failedSrc === src;

  if (showFallback) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2 p-4 text-center ${fallbackClassName} ${className}`}
        role="img"
        aria-label={alt}
      >
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-[#2563EB] shadow-xs">
          {fallbackIcon ?? <ImageOff className="h-5 w-5" aria-hidden="true" />}
        </span>
        <span className="text-xs font-semibold text-[#334155]">{fallbackTitle}</span>
      </div>
    );
  }

  return (
    <div className={className}>
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailedSrc(src ?? null)}
        className={imgClassName}
      />
    </div>
  );
}
