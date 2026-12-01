import { useState, useEffect } from 'react';

// The control panel root owns this hook, so only crossing the breakpoint should re-render it;
// tracking the raw width re-rendered the whole panel on every pixel of a resize.
export const useResponsiveWidth = (ref, hasLyrics, breakpoint = 700) => {
  const [useIconOnlyButtons, setUseIconOnlyButtons] = useState(false);

  useEffect(() => {
    if (!ref.current || !hasLyrics) return;

    const updateWidth = () => {
      if (ref.current) {
        setUseIconOnlyButtons(ref.current.offsetWidth < breakpoint);
      }
    };

    const observer = new ResizeObserver(updateWidth);
    observer.observe(ref.current);

    updateWidth();

    return () => observer.disconnect();
  }, [ref, hasLyrics, breakpoint]);

  return { useIconOnlyButtons };
};
