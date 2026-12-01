// Check if verbose logging is enabled via environment or user preferences.
// `import.meta.env` is supplied by Vite and is absent in direct Node-based tests.
const buildEnv = import.meta.env || {};
let isVerbose = Boolean(buildEnv.DEV || buildEnv.MODE === 'development' || buildEnv.VITE_ENABLE_VERBOSE_LOGS === 'true');
let userDebugLoggingEnabled = false;

/**
 * Load debug logging preference from user settings
 * Called on app startup
 */
export async function loadDebugLoggingPreference() {
  try {
    if (window.electronAPI?.preferences?.getAdvancedSettings) {
      const result = await window.electronAPI.preferences.getAdvancedSettings();
      if (result.success && result.settings) {
        userDebugLoggingEnabled = result.settings.enableDebugLogging ?? false;
        if (userDebugLoggingEnabled) {
          console.info('[Logger] Debug logging enabled via user preferences');
        }
      }
    }
  } catch (error) {
    console.warn('[Logger] Failed to load debug logging preference:', error);
  }
}

/**
 * Check if debug logging is currently enabled
 */
export function isDebugLoggingEnabled() {
  return isVerbose || userDebugLoggingEnabled;
}

/**
 * Enable or disable debug logging at runtime
 */
export function setDebugLogging(enabled) {
  userDebugLoggingEnabled = enabled;
}

export const logDebug = (...args) => {
  if (isVerbose || userDebugLoggingEnabled) {
    console.debug(...args);
  }
};

export const logInfo = (...args) => {
  if (isVerbose || userDebugLoggingEnabled) {
    console.info(...args);
  }
};

const MAX_LOGGED_ARGUMENT_LENGTH = 2000;

const describeLogArgument = (value) => {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack || `${value.name}: ${value.message}`;
  if (value === null || typeof value !== 'object') return String(value);
  try {
    const text = JSON.stringify(value);
    return text.length > MAX_LOGGED_ARGUMENT_LENGTH
      ? `${text.slice(0, MAX_LOGGED_ARGUMENT_LENGTH)}…`
      : text;
  } catch {
    return Object.prototype.toString.call(value);
  }
};

// Warnings and errors are copied into the session log as text, where an object argument would
// otherwise be recorded only as "[object Object]". Development keeps the inspectable objects.
const toLoggedArguments = (args) => (isVerbose ? args : [args.map(describeLogArgument).join(' ')]);

export const logWarn = (...args) => {
  console.warn(...toLoggedArguments(args));
};

export const logError = (...args) => {
  console.error(...toLoggedArguments(args));
};
