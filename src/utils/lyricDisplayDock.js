export const launchHeadlessActionClass = 'border-transparent! bg-blue-600! text-white! hover:bg-blue-700!';

export async function confirmAndLaunchHeadlessMode({ showModal, showToast } = {}) {
  const confirmation = await showModal?.({
    title: 'Switch to Dock Mode?',
    description: 'LyricDisplay will keep running for the OBS dock without the desktop window.',
    body: 'Save any unsaved work before continuing. After the switch, use LyricDisplay Dock in OBS to control lyrics and output settings.',
    variant: 'warn',
    size: 'sm',
    actions: [
      { label: 'Cancel', value: 'cancel', variant: 'outline' },
      { label: 'Switch to Dock Mode', value: 'start', variant: 'destructive' },
    ],
  });

  if (confirmation !== 'start') return false;

  try {
    const result = await window.electronAPI?.obsDock?.startHeadlessNow?.();
    if (result?.success === false) {
      showToast?.({
        title: 'Dock Mode Could Not Start',
        message: result.error || 'LyricDisplay could not switch to Dock Mode.',
        variant: 'error',
      });
      return false;
    }
    return true;
  } catch (error) {
    showToast?.({
      title: 'Dock Mode Could Not Start',
      message: error.message || 'LyricDisplay could not switch to Dock Mode.',
      variant: 'error',
    });
    return false;
  }
}

export function createLyricDisplayDockSetupActions(onLaunchHeadlessMode) {
  return [
    { label: 'Close', variant: 'outline' },
    {
      label: 'Switch to Dock Mode',
      variant: 'default',
      autoFocus: true,
      closeOnClick: false,
      className: launchHeadlessActionClass,
      onSelect: onLaunchHeadlessMode,
    },
  ];
}

const RUNTIME_CHECK_TIMEOUT_MS = 3000;
const OFFLINE_RUNTIME = Object.freeze({ ready: false, localAuth: false, canSwitchModes: false });

const fetchStatus = async (url) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), RUNTIME_CHECK_TIMEOUT_MS);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    return { status: response.status, body: response.ok ? await response.json() : null };
  } finally {
    clearTimeout(timeoutId);
  }
};

/** What the dock can reach right now. Neither request counts toward the sign-in rate limit. */
export async function readDockRuntime(origin) {
  try {
    const health = await fetchStatus(`${origin}/api/health/ready`);
    if (health.body?.status !== 'ready' || !health.body.serverListening) return OFFLINE_RUNTIME;

    const capabilities = await fetchStatus(`${origin}/api/app/capabilities`);
    // LyricDisplay only answers this for its own computer, so a dock elsewhere uses a join code.
    if (capabilities.status === 403) return { ...OFFLINE_RUNTIME, ready: true };
    if (!capabilities.body) return OFFLINE_RUNTIME;
    return {
      ready: true,
      localAuth: Boolean(capabilities.body.obsDockLocalAuth),
      canSwitchModes: Boolean(capabilities.body.switchToDesktopMode),
    };
  } catch {
    return OFFLINE_RUNTIME;
  }
}

/**
 * Whether LyricDisplay came back, or changed mode, since the last check. Only then may the dock
 * skip its reconnect delay; retrying on every check would use up the sign-in rate limit.
 */
export const shouldReconnectDock = (previous, current) => Boolean(
  previous && current?.ready && (!previous.ready || previous.localAuth !== current.localAuth)
);

/** How the dock signs in. It never prompts, because nothing in OBS would answer the prompt. */
export function resolveDockSignIn({ runtime, linkedJoinCode, storedJoinCode, rejectedJoinCode }) {
  if (runtime.localAuth) return { method: 'local', joinCode: null };
  const joinCode = [linkedJoinCode, storedJoinCode].find((code) => code && code !== rejectedJoinCode);
  return joinCode ? { method: 'join-code', joinCode } : { method: 'none', joinCode: null };
}

export async function requestAppModeSwitch(origin, mode) {
  try {
    const response = await fetch(`${origin}/api/app/switch-to-${mode}-mode`, { method: 'POST', cache: 'no-store' });
    return response.ok;
  } catch {
    return false;
  }
}
