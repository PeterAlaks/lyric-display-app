import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from 'lucide-react';
// Modal bodies load on first use so the control panel does not parse every dialog at startup.
// showModal loads a body before revealing its modal, and a loaded body renders directly instead
// of suspending, so a dialog opens at its full size rather than growing out of a spinner.
const preloadableLazy = (loader) => {
  let Loaded = null;
  let pending = null;
  const preload = () => {
    if (!pending) {
      pending = loader()
        .then((module) => {
          Loaded = module.default;
          return Loaded;
        })
        .catch((error) => {
          pending = null;
          throw error;
        });
    }
    return pending;
  };
  const LazyBody = React.lazy(() => preload().then((Component) => ({ default: Component })));
  const ModalBody = (props) => {
    // Chosen once per mount so a chunk finishing mid-render never remounts the body.
    const [ready] = useState(() => Boolean(Loaded));
    return ready ? <Loaded {...props} /> : <LazyBody {...props} />;
  };
  ModalBody.preload = preload;
  ModalBody.isLoaded = () => Boolean(Loaded);
  return ModalBody;
};
const lazyNamed = (loader, name) => preloadableLazy(() => loader().then((module) => ({ default: module[name] })));
const loadHelpContent = () => import('../HelpContent');
const ConnectionDiagnosticsModal = preloadableLazy(() => import('../ConnectionDiagnosticsModal'));
const PreviewOutputsModal = preloadableLazy(() => import('../PreviewOutputsModal'));
const ControlPanelHelp = lazyNamed(loadHelpContent, 'ControlPanelHelp');
const OutputSettingsHelp = lazyNamed(loadHelpContent, 'OutputSettingsHelp');
const SongCanvasHelp = lazyNamed(loadHelpContent, 'SongCanvasHelp');
const LyricVideoStudioHelp = lazyNamed(loadHelpContent, 'LyricVideoStudioHelp');
const StageDisplayHelp = lazyNamed(loadHelpContent, 'StageDisplayHelp');
const MobileControllerHelp = lazyNamed(loadHelpContent, 'MobileControllerHelp');
const ObsWebSocketHelp = lazyNamed(loadHelpContent, 'ObsWebSocketHelp');
const IntegrationInstructions = lazyNamed(() => import('../IntegrationInstructions'), 'IntegrationInstructions');
const SongInfoModal = preloadableLazy(() => import('../SongInfoModal'));
const ProjectOutputModal = preloadableLazy(() => import('../ProjectOutputModal'));
const AutoplaySettings = preloadableLazy(() => import('../AutoplaySettings'));
const IntelligentAutoplayInfo = preloadableLazy(() => import('../IntelligentAutoplayInfo'));
const OutputTemplatesModal = preloadableLazy(() => import('../OutputTemplatesModal'));
const StageTemplatesModal = preloadableLazy(() => import('../StageTemplatesModal'));
const SaveTemplateModal = preloadableLazy(() => import('../SaveTemplateModal'));
const AboutAppModal = preloadableLazy(() => import('../AboutAppModal'));
const SetlistExportModal = preloadableLazy(() => import('../SetlistExportModal'));
const UserPreferencesModal = preloadableLazy(() => import('../UserPreferencesModal'));
const NdiOutputSettingsModal = preloadableLazy(() => import('../NdiOutputSettingsModal'));
const UserMediaModal = preloadableLazy(() => import('../UserMediaModal'));
const PreServiceHealthModal = preloadableLazy(() => import('../PreServiceHealthModal'));
const OperatorActionLogModal = preloadableLazy(() => import('../OperatorActionLogModal'));
const ObsDockInfoModal = preloadableLazy(() => import('../ObsDockInfoModal'));
const TelemetryConsentModal = preloadableLazy(() => import('../TelemetryConsentModal'));
const ScheduleCreatorWizard = preloadableLazy(() => import('../ScheduleCreatorWizard'));
const ScheduleStartReconciliationWizard = preloadableLazy(() => import('../ScheduleStartReconciliationWizard'));
const ScheduleSourceModal = preloadableLazy(() => import('../ScheduleSourceModal'));
const TimerDisplaySettingsModal = preloadableLazy(() => import('../TimerDisplaySettingsModal'));
const NetworkAddressChangedModal = preloadableLazy(() => import('../NetworkAddressChangedModal'));
const AppAnnouncementModal = preloadableLazy(() => import('../AppAnnouncementModal'));

const MODAL_BODIES = {
  ConnectionDiagnostics: ConnectionDiagnosticsModal,
  PreviewOutputs: PreviewOutputsModal,
  ControlPanelHelp,
  OutputSettingsHelp,
  SongCanvasHelp,
  LyricVideoStudioHelp,
  StageDisplayHelp,
  MobileControllerHelp,
  ObsWebSocketHelp,
  IntegrationInstructions,
  SongInfoModal,
  ProjectOutput: ProjectOutputModal,
  AutoplaySettings,
  IntelligentAutoplayInfo,
  OutputTemplates: OutputTemplatesModal,
  StageTemplates: StageTemplatesModal,
  SaveTemplate: SaveTemplateModal,
  AboutApp: AboutAppModal,
  SetlistExport: SetlistExportModal,
  UserPreferences: UserPreferencesModal,
  NdiOutputSettings: NdiOutputSettingsModal,
  UserMedia: UserMediaModal,
  PreServiceHealth: PreServiceHealthModal,
  OperatorActionLog: OperatorActionLogModal,
  ObsDockInfo: ObsDockInfoModal,
  TelemetryConsent: TelemetryConsentModal,
  ScheduleCreator: ScheduleCreatorWizard,
  ScheduleStartReconciliation: ScheduleStartReconciliationWizard,
  ScheduleSource: ScheduleSourceModal,
  TimerDisplaySettings: TimerDisplaySettingsModal,
  NetworkAddressChanged: NetworkAddressChangedModal,
  AppAnnouncement: AppAnnouncementModal,
};

const getUnloadedModalBody = (component) => {
  const body = typeof component === 'string' ? MODAL_BODIES[component] : null;
  return body && !body.isLoaded() ? body : null;
};

const ModalContentFallback = () => (
  <div className="flex min-h-24 items-center justify-center" aria-busy="true">
    <span className="h-5 w-5 animate-spin rounded-full border-2 border-gray-300 border-t-transparent dark:border-gray-600 dark:border-t-transparent" />
  </div>
);
import { translateMessage } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { REQUEST_MODAL_CLOSE_EVENT } from '@/constants/modalEvents';
import { ModalActionButton, ModalFooter } from './modalActions';

export const ModalContext = createContext(null);

let modalIdSeq = 1;
const animationDuration = 220;
const MAX_OPEN_GLOBAL_MODALS = 3;
const RESERVED_CONFIG_KEYS = new Set([
  'variant',
  'title',
  'description',
  'message',
  'headerDescription',
  'body',
  'component',
  'dismissible',
  'actions',
  'allowBackdropClose',
  'onClose',
  'className',
  'size',
  'icon',
  'dismissLabel',
  'scrollBehavior',
  'dedupeKey',
  'modalKey',
  'id',
  'entering',
  'exiting',
]);

const resolveModalDedupeKey = (config = {}) => {
  if (config.dedupeKey === false) return null;
  if (typeof config.dedupeKey === 'string' && config.dedupeKey.trim()) {
    return config.dedupeKey.trim();
  }
  if (typeof config.modalKey === 'string' && config.modalKey.trim()) {
    return config.modalKey.trim();
  }
  if (typeof config.component === 'string' && config.component.trim()) {
    return `component:${config.component.trim()}`;
  }
  if (Array.isArray(config.actions) && config.actions.some((action) => typeof action?.onSelect === 'function')) {
    return null;
  }

  const title = typeof config.title === 'string' ? config.title.trim() : '';
  const text = typeof (config.description ?? config.message) === 'string'
    ? (config.description ?? config.message).trim()
    : (typeof config.body === 'string' ? config.body.trim() : '');
  if (title && text) {
    return `standard:${title}|${text}`;
  }
  if (title && !Array.isArray(config.actions)) {
    return `standard:${title}`;
  }
  return null;
};

// Dialogs can also be opened by the main process, which sends its text in English.
const buildModalConfig = (id, config = {}) => {
  const normalizedVariant = (config.variant || 'info').toLowerCase();
  const hasExplicitActions = Array.isArray(config.actions);
  const modal = {
    id,
    dedupeKey: resolveModalDedupeKey(config),
    variant: normalizedVariant,
    title: translateMessage(config.title || ''),
    description: translateMessage(config.description ?? config.message ?? ''),
    headerDescription: translateMessage(config.headerDescription ?? ''),
    body: translateMessage(config.body),
    component: config.component,
    dismissible: config.dismissible !== false,
    actions: hasExplicitActions
      ? config.actions.map((action) => ({ ...action, label: translateMessage(action.label) }))
      : [],
    entering: true,
    exiting: false,
    allowBackdropClose: config.allowBackdropClose ?? config.dismissible !== false,
    onClose: config.onClose,
    className: config.className,
    size: config.size || 'md',
    icon: config.icon || null,
    scrollBehavior: config.scrollBehavior || 'auto',
    ...Object.keys(config).reduce((acc, key) => {
      if (!RESERVED_CONFIG_KEYS.has(key)) {
        acc[key] = config[key];
      }
      return acc;
    }, {})
  };

  if (!hasExplicitActions && modal.actions.length === 0) {
    modal.actions = [
      {
        label: config.dismissLabel || 'Okay',
        value: 'dismiss',
        variant: 'default',
        autoFocus: true,
      },
    ];
  }

  return modal;
};

const mergeDisplays = (...displayLists) => {
  const merged = new Map();

  displayLists.flat().forEach((display) => {
    if (!display) return;
    const id = display.id ?? display.displayId ?? display.name ?? display.label;
    if (id === null || typeof id === 'undefined') return;
    const key = String(id);
    merged.set(key, { ...(merged.get(key) || {}), ...display });
  });

  return Array.from(merged.values());
};

const updateProjectOutputDetectionCopy = (modal) => {
  if (modal.component !== 'ProjectOutput' || modal.triggerSource === 'manual') return modal;

  const displayCount = Array.isArray(modal.detectedDisplays) ? modal.detectedDisplays.length : 0;
  if (displayCount < 1) return modal;

  const isStartupCheck = modal.triggerSource === 'startup';
  return {
    ...modal,
    title: isStartupCheck
      ? (displayCount > 1 ? `${displayCount} External Displays Detected` : 'External Display Detected')
      : (displayCount > 1 ? `${displayCount} New Displays Detected` : 'New Display Detected'),
    headerDescription: isStartupCheck
      ? (displayCount > 1 ? 'Multiple external displays are connected. Configure how to use them.' : 'An external display is connected. Configure how to use it.')
      : (displayCount > 1 ? 'Configure how to use the newly connected displays' : 'Configure how to use the newly connected display'),
  };
};

const mergeDuplicateModal = (existing, config = {}) => {
  let next = {
    ...buildModalConfig(existing.id, {
      ...existing,
      ...config,
      actions: Array.isArray(config.actions) ? config.actions : existing.actions,
    }),
    entering: false,
    exiting: false,
  };

  if (next.component === 'ProjectOutput') {
    const detectedDisplays = mergeDisplays(
      existing.detectedDisplays || existing.displays || [],
      config.detectedDisplays || config.displays || []
    );

    if (detectedDisplays.length > 0) {
      next = {
        ...next,
        displays: detectedDisplays,
        detectedDisplays,
        displayInfo: detectedDisplays[0],
        preferredDisplayId: config.preferredDisplayId ?? existing.preferredDisplayId ?? detectedDisplays[0]?.id,
        triggerSource: config.triggerSource || existing.triggerSource || 'manual',
      };
    }

    next = updateProjectOutputDetectionCopy(next);
  }

  return next;
};

// Alert-style dialogs (text only, no component body) carry a small status glyph beside the title.
// Informational alerts and component dialogs stay title-only, as in native dialogs.
const variantIconTone = (variant, isDark) => {
  switch (variant) {
    case 'success':
      return isDark ? 'text-emerald-400' : 'text-emerald-600';
    case 'warn':
    case 'warning':
      return isDark ? 'text-amber-400' : 'text-amber-600';
    case 'error':
    case 'danger':
    case 'destructive':
      return isDark ? 'text-red-400' : 'text-red-600';
    default:
      return isDark ? 'text-blue-400' : 'text-blue-600';
  }
};

const variantIcon = (variant) => {
  switch (variant) {
    case 'success':
      return CheckCircle2;
    case 'warn':
    case 'warning':
      return AlertTriangle;
    case 'error':
    case 'danger':
    case 'destructive':
      return XCircle;
    default:
      return Info;
  }
};

// Widths grow with the window so dialogs use the room a large display gives them, and fall back
// to a fixed floor on small laptop screens.
const MODAL_SIZE_CLASSES = {
  xs: 'max-w-sm',
  // The original fixed widths are the floor; large monitors add only a little.
  sm: 'max-w-[clamp(28rem,26vw,32rem)]',
  md: 'max-w-[clamp(42rem,36vw,48rem)]',
  lg: 'max-w-[clamp(48rem,42vw,56rem)]',
  large: 'max-w-[clamp(48rem,42vw,56rem)]',
  xl: 'max-w-[clamp(56rem,50vw,66rem)]',
  settings: 'max-w-[clamp(52rem,62vw,68rem)]',
  announcement: 'max-w-xl',
  auto: 'max-w-xl',
};

// Component dialogs whose content fills a fixed panel instead of growing with their text.
const COMPONENT_LAYOUTS = {
  UserPreferences: { size: 'settings', height: 'clamp(34rem, 84vh, 60rem)' },
  UserMedia: { height: 'clamp(36rem, 76vh, 54rem)' },
  AppAnnouncement: { height: '35rem' },
  OutputTemplates: { height: 'clamp(38rem, 84vh, 62rem)' },
  StageTemplates: { height: 'clamp(38rem, 84vh, 62rem)' },
};

export function ModalProvider({ children, isDark = false }) {
  const [modals, setModals] = useState([]);
  const resolverMap = useRef(new Map());
  const modalPromises = useRef(new Map());
  const removalTimers = useRef(new Map());
  const modalsRef = useRef([]);
  const queuedModals = useRef([]);
  const bodyOverflowRef = useRef(null);
  const topMenuHeight = useMemo(() => {
    if (typeof document === 'undefined') return '0px';
    const val = getComputedStyle(document.body).getPropertyValue('--top-menu-height');
    return val && val.trim() ? val.trim() : '0px';
  }, [modals.length]);

  const setModalStack = useCallback((nextModals) => {
    modalsRef.current = nextModals;
    setModals(nextModals);
  }, []);

  const scheduleEnterAnimation = useCallback((id) => {
    requestAnimationFrame(() => {
      setModalStack(
        modalsRef.current.map((m) => (m.id === id ? { ...m, entering: false } : m))
      );
    });
  }, [setModalStack]);

  const revealModal = useCallback((id, body) => {
    if (!body) {
      scheduleEnterAnimation(id);
      return;
    }
    body.preload().catch(() => { }).finally(() => {
      if (!modalsRef.current.some((m) => m.id === id)) return;
      setModalStack(modalsRef.current.map((m) => (m.id === id ? { ...m, awaitingContent: false } : m)));
      scheduleEnterAnimation(id);
    });
  }, [scheduleEnterAnimation, setModalStack]);

  const promoteQueuedModals = useCallback(() => {
    const availableSlots = MAX_OPEN_GLOBAL_MODALS - modalsRef.current.length;
    if (availableSlots <= 0 || queuedModals.current.length === 0) return;

    const promotedEntries = queuedModals.current.splice(0, availableSlots);
    const promotedModals = promotedEntries.map((entry) => ({
      ...entry.modal,
      entering: true,
      exiting: false,
      awaitingContent: Boolean(getUnloadedModalBody(entry.modal.component)),
    }));

    setModalStack([...modalsRef.current, ...promotedModals]);
    promotedModals.forEach((modal) => revealModal(modal.id, getUnloadedModalBody(modal.component)));
  }, [revealModal, setModalStack]);

  const updateDuplicateModal = useCallback((dedupeKey, config) => {
    const activeModal = modalsRef.current.find((modal) => (
      modal.dedupeKey === dedupeKey && !modal.exiting
    ));

    if (activeModal) {
      const updatedModal = mergeDuplicateModal(activeModal, config);
      setModalStack(
        modalsRef.current.map((modal) => (modal.id === activeModal.id ? updatedModal : modal))
      );
      return modalPromises.current.get(activeModal.id) || null;
    }

    const queuedEntry = queuedModals.current.find((entry) => (
      entry.modal.dedupeKey === dedupeKey
    ));

    if (queuedEntry) {
      queuedEntry.modal = mergeDuplicateModal(queuedEntry.modal, config);
      return modalPromises.current.get(queuedEntry.modal.id) || null;
    }

    return null;
  }, [setModalStack]);

  const showModal = useCallback((config = {}) => {
    const dedupeKey = resolveModalDedupeKey(config);
    if (dedupeKey) {
      const existingPromise = updateDuplicateModal(dedupeKey, config);
      if (existingPromise) return existingPromise;
    }

    const id = modalIdSeq++;
    const modal = buildModalConfig(id, config);
    let resolveModal;
    const promise = new Promise((resolve) => {
      resolveModal = resolve;
    });

    resolverMap.current.set(id, resolveModal);
    modalPromises.current.set(id, promise);

    const unloadedBody = getUnloadedModalBody(modal.component);
    unloadedBody?.preload().catch(() => { });

    if (modalsRef.current.length >= MAX_OPEN_GLOBAL_MODALS) {
      queuedModals.current.push({ modal });
      return promise;
    }

    setModalStack([...modalsRef.current, { ...modal, awaitingContent: Boolean(unloadedBody) }]);
    revealModal(id, unloadedBody);
    return promise;
  }, [revealModal, setModalStack, updateDuplicateModal]);

  const finalizeRemoval = useCallback((id) => {
    setModalStack(modalsRef.current.filter((m) => m.id !== id));
    removalTimers.current.delete(id);
    modalPromises.current.delete(id);
    promoteQueuedModals();
  }, [promoteQueuedModals, setModalStack]);

  const closeModal = useCallback((id, result, opts = {}) => {
    setModalStack(modalsRef.current.map((m) => (m.id === id ? { ...m, exiting: true } : m)));

    if (!removalTimers.current.has(id)) {
      const timer = setTimeout(() => finalizeRemoval(id), animationDuration);
      removalTimers.current.set(id, timer);
    }

    const resolver = resolverMap.current.get(id);
    if (resolver) {
      try {
        resolver(result);
      } catch { }
      resolverMap.current.delete(id);
    }

    const currentModal = modalsRef.current.find((m) => m.id === id);
    if (currentModal && typeof currentModal.onClose === 'function') {
      try {
        currentModal.onClose(result, opts);
      } catch { }
    }
  }, [finalizeRemoval, setModalStack]);

  const closeModalByDedupeKey = useCallback((dedupeKey, result) => {
    if (typeof dedupeKey !== 'string' || !dedupeKey) return false;
    const matching = modalsRef.current.filter((modal) => modal.dedupeKey === dedupeKey);
    matching.forEach((modal) => closeModal(modal.id, result, { reason: 'dedupe-key' }));

    const queuedMatches = queuedModals.current.filter((entry) => entry.modal.dedupeKey === dedupeKey);
    queuedModals.current = queuedModals.current.filter((entry) => entry.modal.dedupeKey !== dedupeKey);
    queuedMatches.forEach(({ modal }) => {
      resolverMap.current.get(modal.id)?.(result);
      resolverMap.current.delete(modal.id);
      modalPromises.current.delete(modal.id);
    });
    return matching.length + queuedMatches.length > 0;
  }, [closeModal]);

  useEffect(() => () => {
    removalTimers.current.forEach((timer) => clearTimeout(timer));
    removalTimers.current.clear();
    resolverMap.current.clear();
    modalPromises.current.clear();
    queuedModals.current = [];
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const { body } = document;
    if (!body) return undefined;

    if (modals.length > 0) {
      if (bodyOverflowRef.current === null) {
        bodyOverflowRef.current = body.style.overflow;
      }
      body.style.overflow = 'hidden';
      return () => {
        body.style.overflow = bodyOverflowRef.current ?? '';
        bodyOverflowRef.current = null;
      };
    }

    return undefined;
  }, [modals.length]);

  useEffect(() => {
    if (modals.length === 0) return undefined;

    const registerCloseCandidate = (event) => {
      const top = modals[modals.length - 1];
      if (!top) return;
      const detail = event?.detail;
      if (!detail || !Array.isArray(detail.candidates)) return;

      const priority = 1300 + (modals.length - 1);
      if (top.dismissible) {
        detail.candidates.push({
          priority,
          close: () => closeModal(top.id, { dismissed: true, reason: 'escape' }),
        });
        return;
      }

      // Non-dismissible top modal consumes Esc to prevent underlying modal closures.
      detail.candidates.push({
        priority,
        close: () => { },
      });
    };

    window.addEventListener(REQUEST_MODAL_CLOSE_EVENT, registerCloseCandidate);
    return () => window.removeEventListener(REQUEST_MODAL_CLOSE_EVENT, registerCloseCandidate);
  }, [closeModal, modals]);

  const contextValue = useMemo(
    () => ({ showModal, closeModal, closeModalByDedupeKey }),
    [showModal, closeModal, closeModalByDedupeKey]
  );

  const modalMaxHeight = `calc(100dvh - ${topMenuHeight} - 32px)`;

  const content = modals.length > 0 ? (
    <div
      className="pointer-events-none fixed inset-0 z-1300 flex flex-col">
      {modals.map((modal, index) => {
        // Not drawn until its body has loaded, so it never opens small and then grows.
        if (modal.awaitingContent) return null;
        const layout = (modal.component && COMPONENT_LAYOUTS[modal.component]) || null;
        // Plain text dialogs (confirmations, notices) use the compact alert layout; components
        // and rich JSX bodies get a panel with a divided header.
        const isAlert = !modal.component && (!modal.body || typeof modal.body === 'string');
        const IconComponent = variantIcon(modal.variant);
        const showStatusIcon = isAlert && (Boolean(modal.icon) || modal.variant !== 'info');
        const zIndex = 1300 + index;
        const isTopModal = index === modals.length - 1;
        const sizeClass = MODAL_SIZE_CLASSES[layout?.size || modal.size] || MODAL_SIZE_CLASSES.md;
        const widthClass = modal.size === 'auto' ? 'w-auto max-w-full' : 'w-full';
        const anyAutoFocus = modal.actions.some((action) => action.autoFocus);
        const defaultFocusIndex = anyAutoFocus ? -1 : Math.max(0, modal.actions.length - 1);
        const overlayStateClass = modal.entering || modal.exiting ? 'opacity-0' : 'opacity-100';
        const panelStateClass = modal.entering || modal.exiting
          ? 'opacity-0 scale-[0.97]'
          : isTopModal
            ? 'opacity-100 scale-100'
            : 'opacity-100 scale-[0.98]';
        const panelStyle = {
          maxHeight: modalMaxHeight,
          ...(layout?.height ? { height: `min(${layout.height}, ${modalMaxHeight})` } : {}),
        };

        return (
          <div
            key={modal.id}
            className="pointer-events-none fixed inset-0 flex flex-col"
            style={{ zIndex, top: topMenuHeight }}
            aria-modal={isTopModal ? 'true' : undefined}
            aria-hidden={isTopModal ? undefined : 'true'}
            role={isTopModal ? (isAlert ? 'alertdialog' : 'dialog') : undefined}
            aria-label={isTopModal && modal.hideHeader ? modal.title || undefined : undefined}
            aria-labelledby={isTopModal && !modal.hideHeader ? `modal-${modal.id}-title` : undefined}
            aria-describedby={isTopModal ? `modal-${modal.id}-description` : undefined}
          >
            <div
              className={cn(
                'absolute inset-0 transition-opacity duration-200',
                isTopModal
                  ? cn('pointer-events-auto', isDark ? 'bg-black/60' : 'bg-black/40', overlayStateClass)
                  : 'pointer-events-none bg-transparent opacity-0'
              )}
              onClick={() => {
                if (modal.dismissible && modal.allowBackdropClose && isTopModal) {
                  closeModal(modal.id, { dismissed: true, reason: 'backdrop' });
                }
              }}
            />

            <div
              className="pointer-events-none relative flex h-full items-center justify-center p-4">
              <div
                className={cn(
                  'pointer-events-auto flex min-h-0 flex-col overflow-hidden rounded-xl border transition-[opacity,scale] duration-200 ease-out',
                  isDark
                    ? 'border-white/10 bg-[#1c1c1f] text-gray-50 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.7)]'
                    : 'border-black/10 bg-white text-gray-900 shadow-[0_24px_64px_-16px_rgba(0,0,0,0.3),0_2px_6px_rgba(0,0,0,0.05)]',
                  widthClass,
                  panelStateClass,
                  sizeClass,
                  modal.className
                )}
                data-modal-root="true"
                style={panelStyle}
              >
                {/* Fixed Header */}
                {!modal.hideHeader && <div className={cn(
                  'flex shrink-0 items-start gap-3 px-6',
                  isAlert ? 'pb-2 pt-5' : 'border-b pb-4 pt-5',
                  isDark ? 'border-white/[0.07]' : 'border-black/[0.07]'
                )}>
                  {showStatusIcon && (
                    <span
                      className={cn(
                        'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center [&>svg]:h-5 [&>svg]:w-5',
                        variantIconTone(modal.variant, isDark)
                      )}
                    >
                      {modal.icon ? modal.icon : <IconComponent aria-hidden />}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    {modal.title && (
                      <h2 id={`modal-${modal.id}-title`} className="text-base font-semibold leading-6 tracking-[-0.01em]">
                        {modal.title}
                      </h2>
                    )}
                    {modal.headerDescription && (
                      <p className={cn(
                        'mt-0.5 text-[13px] leading-5',
                        isDark ? 'text-gray-400' : 'text-gray-500'
                      )}>
                        {modal.headerDescription}
                      </p>
                    )}
                  </div>
                  {modal.dismissible && (
                    <button
                      type="button"
                      className={cn(
                        '-mr-2 -mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors',
                        isDark ? 'text-gray-400 hover:bg-white/10 hover:text-gray-100' : 'text-gray-400 hover:bg-black/5 hover:text-gray-700'
                      )}
                      onClick={() => {
                        if (isTopModal) {
                          closeModal(modal.id, { dismissed: true, reason: 'close-button' });
                        }
                      }}
                      aria-label="Close dialog"
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                </div>}

                {/* Scrollable Content */}
                <div className={cn(
                  'min-h-0 flex-1',
                  modal.customLayout
                    ? 'overflow-hidden'
                    : isAlert
                      ? cn('pb-6 pr-6', showStatusIcon ? 'pl-14' : 'pl-6', modal.hideHeader ? 'pt-6' : 'pt-0')
                      : 'px-6 py-5',
                  !modal.customLayout && (modal.scrollBehavior === 'scroll' ? 'overflow-y-scroll' : 'overflow-y-auto')
                )}>
                  {(modal.description || modal.body || modal.component) && (
                    <div
                      id={`modal-${modal.id}-description`}
                      className={cn(
                        modal.customLayout ? 'h-full min-h-0' : 'text-sm leading-6 text-gray-600 dark:text-gray-300'
                      )}
                    >
                      {/* Render component-based modals */}
                      {modal.component && (
                      <React.Suspense fallback={<ModalContentFallback />}>
                      {modal.component === 'ConnectionDiagnostics' && (
                        <ConnectionDiagnosticsModal darkMode={isDark} />
                      )}
                      {modal.component === 'PreviewOutputs' && (
                        <PreviewOutputsModal darkMode={isDark} />
                      )}
                      {modal.component === 'ControlPanelHelp' && (
                        <ControlPanelHelp darkMode={isDark} />
                      )}
                      {modal.component === 'OutputSettingsHelp' && (
                        <OutputSettingsHelp darkMode={isDark} />
                      )}
                      {modal.component === 'SongCanvasHelp' && (
                        <SongCanvasHelp darkMode={isDark} />
                      )}
                      {modal.component === 'LyricVideoStudioHelp' && (
                        <LyricVideoStudioHelp darkMode={isDark} />
                      )}
                      {modal.component === 'StageDisplayHelp' && (
                        <StageDisplayHelp darkMode={isDark} />
                      )}
                      {modal.component === 'MobileControllerHelp' && (
                        <MobileControllerHelp darkMode={isDark} />
                      )}
                      {modal.component === 'ObsWebSocketHelp' && (
                        <ObsWebSocketHelp darkMode={isDark} />
                      )}
                      {modal.component === 'IntegrationInstructions' && (
                        <IntegrationInstructions
                          darkMode={isDark}
                          onRequestClose={() => closeModal(modal.id, { action: 'open-obs-source-creator' })}
                        />
                      )}
                      {modal.component === 'SongInfoModal' && (
                        <SongInfoModal darkMode={isDark} />
                      )}
                      {modal.component === 'ProjectOutput' && (
                        <ProjectOutputModal
                          darkMode={isDark}
                          preferredDisplayId={modal.preferredDisplayId}
                          triggerSource={modal.triggerSource || 'manual'}
                          detectedDisplays={modal.detectedDisplays || modal.displays || []}
                          initialOutputKey={modal.initialOutputKey}
                          extraOutputOptions={modal.extraOutputOptions}
                          onOpenIntegrationGuide={() => {
                            closeModal(modal.id, { action: 'open-integration-guide' });
                            showModal({
                              title: 'Streaming Software Integration',
                              headerDescription: 'Connect LyricDisplay to OBS, vMix, Wirecast and more',
                              component: 'IntegrationInstructions',
                              variant: 'info',
                              size: 'lg',
                              customLayout: true,
                              dismissLabel: 'Close'
                            });
                          }}
                          onClose={(result) => closeModal(modal.id, result || { dismissed: true })}
                        />
                      )}
                      {modal.component === 'AutoplaySettings' && (
                        <AutoplaySettings
                          darkMode={isDark}
                          settings={modal.settings}
                          onSave={modal.onSave}
                          close={(value) => closeModal(modal.id, value)}
                        />
                      )}
                      {modal.component === 'IntelligentAutoplayInfo' && (
                        <IntelligentAutoplayInfo
                          darkMode={isDark}
                          onStart={() => {
                            if (modal.onStart) modal.onStart();
                            closeModal(modal.id, { action: 'start' });
                          }}
                          onClose={() => closeModal(modal.id, { dismissed: true })}
                          dontShowAgain={modal.dontShowAgain || false}
                          setDontShowAgain={modal.setDontShowAgain}
                        />
                      )}
                      {modal.component === 'OutputTemplates' && (
                        <OutputTemplatesModal
                          darkMode={isDark}
                          outputKey={modal.outputKey}
                          onApplyTemplate={(template) => {
                            if (modal.onApplyTemplate) modal.onApplyTemplate(template);
                            closeModal(modal.id, { action: 'applied', template });
                          }}
                          onClose={() => closeModal(modal.id, { dismissed: true })}
                        />
                      )}
                      {modal.component === 'StageTemplates' && (
                        <StageTemplatesModal
                          darkMode={isDark}
                          onApplyTemplate={(template) => {
                            if (modal.onApplyTemplate) modal.onApplyTemplate(template);
                            closeModal(modal.id, { action: 'applied', template });
                          }}
                          onClose={() => closeModal(modal.id, { dismissed: true })}
                        />
                      )}
                      {modal.component === 'SaveTemplate' && (
                        <SaveTemplateModal
                          darkMode={isDark}
                          templateType={modal.templateType}
                          settings={modal.settings}
                          onSave={modal.onSave}
                          close={(value) => closeModal(modal.id, value)}
                        />
                      )}
                      {modal.component === 'AboutApp' && (
                        <AboutAppModal
                          darkMode={isDark}
                          version={modal.version}
                          onClose={(result) => closeModal(modal.id, result)}
                        />
                      )}
                      {modal.component === 'SetlistExport' && (
                        <SetlistExportModal
                          darkMode={isDark}
                          onExport={modal.onExport}
                          defaultTitle={modal.defaultTitle || 'Setlist'}
                          setExportState={modal.setExportState}
                        />
                      )}
                      {modal.component === 'UserPreferences' && (
                        <UserPreferencesModal
                          darkMode={isDark}
                          initialCategory={modal.initialCategory}
                          onClose={() => closeModal(modal.id, { dismissed: true })}
                        />
                      )}
                      {modal.component === 'NdiOutputSettings' && (
                        <NdiOutputSettingsModal
                          darkMode={isDark}
                          outputKey={modal.outputKey}
                          onClose={() => closeModal(modal.id, { dismissed: true })}
                        />
                      )}
                      {modal.component === 'UserMedia' && (
                        <UserMediaModal
                          darkMode={isDark}
                          allowedTypes={modal.allowedTypes}
                          initialTab={modal.initialTab}
                          description={modal.mediaDescription}
                          onSelect={modal.onSelect}
                          onClose={(result) => closeModal(modal.id, result || { dismissed: true })}
                        />
                      )}
                      {modal.component === 'PreServiceHealth' && (
                        <PreServiceHealthModal darkMode={isDark} />
                      )}
                      {modal.component === 'OperatorActionLog' && (
                        <OperatorActionLogModal darkMode={isDark} />
                      )}
                      {modal.component === 'ObsDockInfo' && (
                        <ObsDockInfoModal darkMode={isDark} />
                      )}
                      {modal.component === 'TelemetryConsent' && (
                        <TelemetryConsentModal
                          darkMode={isDark}
                          onDecision={modal.onDecision}
                          onClose={(result) => closeModal(modal.id, result)}
                        />
                      )}
                      {modal.component === 'ScheduleCreator' && (
                        <ScheduleCreatorWizard
                          initialSchedule={modal.initialSchedule}
                          initialStep={modal.initialStep}
                          isEditing={modal.isEditingSchedule}
                          darkMode={isDark}
                          onApply={modal.onApplySchedule}
                          onClose={(result) => closeModal(modal.id, result)}
                        />
                      )}
                      {modal.component === 'ScheduleSource' && (
                        <ScheduleSourceModal
                          darkMode={isDark}
                          onSaved={modal.onSourceSaved}
                          onRemoved={modal.onSourceRemoved}
                          onCheckNow={modal.onSourceCheckNow}
                          onClose={(result) => closeModal(modal.id, result)}
                        />
                      )}
                      {modal.component === 'ScheduleStartReconciliation' && (
                        <ScheduleStartReconciliationWizard
                          schedule={modal.schedule}
                          scheduledStartAt={modal.scheduledStartAt}
                          hourFormat={modal.hourFormat}
                          darkMode={isDark}
                          getCanCommit={modal.getCanCommit}
                          onConfirm={modal.onConfirmScheduleStart}
                          onClose={(result) => closeModal(modal.id, result)}
                        />
                      )}
                      {modal.component === 'TimerDisplaySettings' && (
                        <TimerDisplaySettingsModal
                          displaySettings={modal.displaySettings}
                          onDraftChange={modal.onDraftDisplaySettingsChange}
                          darkMode={isDark}
                        />
                      )}
                      {modal.component === 'NetworkAddressChanged' && (
                        <NetworkAddressChangedModal
                          darkMode={isDark}
                          previousIPAddress={modal.previousIPAddress}
                          newIPAddress={modal.newIPAddress}
                          serverPort={modal.serverPort}
                          affectedRemoteOutputCount={modal.affectedRemoteOutputCount}
                        />
                      )}
                      {modal.component === 'AppAnnouncement' && (
                        <AppAnnouncementModal
                          announcement={modal.announcement}
                          darkMode={isDark}
                          modalId={modal.id}
                          onClose={(result) => closeModal(modal.id, result || { dismissed: true })}
                        />
                      )}
                      </React.Suspense>
                      )}

                      {/* Render standard description/body modals */}
                      {!modal.component && modal.description && (
                        <p className="whitespace-pre-wrap text-gray-800 dark:text-gray-100">{modal.description}</p>
                      )}
                      {!modal.component && modal.body && (
                        <div
                          className={cn("text-sm leading-6 text-gray-500 dark:text-gray-400", modal.description && "mt-2")}
                          style={typeof modal.body === 'string' ? { whiteSpace: 'pre-wrap' } : undefined}
                        >
                          {typeof modal.body === 'function'
                            ? modal.body({ close: (value) => closeModal(modal.id, value), isDark })
                            : modal.body}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Fixed Footer with Actions */}
                {!modal.hideFooter && modal.actions.length > 0 && (
                  <ModalFooter darkMode={isDark}>
                    {modal.actions.map((action, idx) => {
                      return (
                        <ModalActionButton
                          key={`${modal.id}-action-${idx}`}
                          type="button"
                          action={action}
                          actionIndex={idx}
                          actionCount={modal.actions.length}
                          darkMode={isDark}
                          onClick={async () => {
                            if (!isTopModal || action.disabled) return;
                            let shouldClose = action.closeOnClick !== false;
                            let actionResult = action.value ?? action.label ?? true;
                            if (typeof action.onSelect === 'function') {
                              try {
                                const maybe = await action.onSelect();
                                if (typeof maybe !== 'undefined') {
                                  actionResult = maybe;
                                }
                              } catch (error) {
                                console.error('Modal action handler failed', error);
                              }
                            }
                            if (shouldClose) {
                              closeModal(modal.id, actionResult, { actionIndex: idx });
                            }
                          }}
                          className={action.className}
                          autoFocus={action.autoFocus ?? idx === defaultFocusIndex}
                          disabled={action.disabled}
                        >
                          {action.label}
                        </ModalActionButton>
                      );
                    })}
                  </ModalFooter>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  ) : null;

  return (
    <ModalContext.Provider value={contextValue}>
      {children}
      {typeof document !== 'undefined' ? createPortal(content, document.body) : null}
    </ModalContext.Provider>
  );
}
