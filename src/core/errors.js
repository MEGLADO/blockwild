// core/errors.js — single funnel for non-fatal errors. DOM-free.
// Modules that must keep running after a failure (chunk gen, meshing, saves,
// audio) call reportError instead of a bare console.warn, so every swallowed
// failure is logged consistently and can also be surfaced to the player: the
// UI registers a sink (ui/toast.js) at boot. installGlobalErrorHandlers()
// catches whatever still escapes — uncaught errors and rejected promises.

let sink = null;

// fn(message, err) — called for every reported error once the UI is up.
export function setErrorSink(fn) { sink = fn; }

export function reportError(scope, err, message = null) {
  console.error(`[${scope}]`, err);
  if (!sink) return;
  try {
    sink(message || `${scope} failed — see console`, err);
  } catch (e) {
    console.error('[errors] sink threw', e);
  }
}

const seen = new Set();

// For failures inside per-frame loops: report the first occurrence of a kind
// and keep quiet afterwards instead of flooding the console and the UI.
export function reportErrorOnce(key, scope, err, message = null) {
  if (seen.has(key)) return false;
  seen.add(key);
  reportError(scope, err, message);
  return true;
}

export function installGlobalErrorHandlers() {
  window.addEventListener('error', (e) => {
    reportError('uncaught error', e.error || e.message, 'Unexpected error — see console');
  });
  window.addEventListener('unhandledrejection', (e) => {
    reportError('unhandled rejection', e.reason, 'Unexpected error — see console');
  });
}
