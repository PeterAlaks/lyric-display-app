import { useEffect, useState } from 'react';

const hasProjection = (projections) => (
  Array.isArray(projections) && projections.some((entry) => entry?.outputKey)
);

/**
 * True while at least one output is projected to a display. Stays in sync with
 * the main process, including projections closed with Esc or by display changes.
 */
export default function useHasActiveProjection() {
  const [active, setActive] = useState(false);

  useEffect(() => {
    const display = window.electronAPI?.display;
    if (!display?.getProjectionState) return undefined;

    let mounted = true;
    let receivedPush = false;

    const unsubscribe = display.onProjectionStateChanged?.((payload) => {
      receivedPush = true;
      if (mounted) setActive(hasProjection(payload?.projections));
    });

    const refresh = () => {
      display.getProjectionState()
        .then((result) => {
          if (mounted && result?.success) setActive(hasProjection(result.projections));
        })
        .catch(() => { });
    };

    display.getProjectionState()
      .then((result) => {
        // A push that arrived first is newer than this initial snapshot.
        if (mounted && !receivedPush && result?.success) setActive(hasProjection(result.projections));
      })
      .catch(() => { });

    window.addEventListener('focus', refresh);
    return () => {
      mounted = false;
      unsubscribe?.();
      window.removeEventListener('focus', refresh);
    };
  }, []);

  return active;
}
