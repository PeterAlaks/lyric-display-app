import React, { useState, useEffect, useRef, useCallback, useLayoutEffect } from 'react';
import { X, CheckCircle, XCircle, User, Clock } from 'lucide-react';
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useControlSocket } from '../context/ControlSocketProvider';
import { useLyricsState } from '../hooks/useStoreSelectors';
import useToast from '../hooks/useToast';
import { parseLrcContent } from '../../shared/lyricsParsing/lrcParser.js';
import { parseLdsongContent } from '../../shared/lyricsParsing/ldsong.js';
import { prepareLyricTextImport } from '../../shared/documentTextExtraction.js';
import useLyricsStore from '../context/LyricsStore.js';
import { REQUEST_MODAL_CLOSE_EVENT } from '@/constants/modalEvents';
import { ModalActionButton, ModalFooter } from '@/components/modal/modalActions';
import { getFormattingLocale, t } from '../lib/i18n';

const animationDuration = 220;

const DraftApprovalModal = ({ darkMode }) => {
    const [draftQueue, setDraftQueue] = useState([]);
    const [currentDraft, setCurrentDraft] = useState(null);
    const [rejectReason, setRejectReason] = useState('');
    const [showRejectInput, setShowRejectInput] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [visible, setVisible] = useState(false);
    const [exiting, setExiting] = useState(false);
    const [entering, setEntering] = useState(false);

    const processedDraftsRef = useRef(new Set());
    const displayDraftRef = useRef(null);
    const dialogRef = useRef(null);

    const { emitLyricsDraftApprove, emitLyricsDraftReject } = useControlSocket();
    const { setLyrics, setRawLyricsContent, setLyricsFileName, setLyricsTimestamps, setLyricsEnhancedTimestamps, selectLine } = useLyricsState();
    const { showToast } = useToast();
    const lyricsParsingOptions = useLyricsStore((state) => state.lyricsParsingOptions);

    // Approved drafts load as structured songs: the layout is worked out once, here,
    // with the desktop's parsing settings. Timed drafts stay LRC to keep their timing.
    const parseDraft = useCallback((rawText = '', title = '') => {
        const hasLrcTimestamps = /[\[<]\d{1,2}:\d{2}(?:\.\d{1,3})?[\]>]/.test(String(rawText).trim());
        if (hasLrcTimestamps) return { ...parseLrcContent(rawText, lyricsParsingOptions), rawText };
        const { content } = prepareLyricTextImport({ title, content: rawText }, { parsingOptions: lyricsParsingOptions });
        return { ...parseLdsongContent(content), rawText: content };
    }, [lyricsParsingOptions]);

    const resolveDraftParsing = useCallback((draft) => {
        if (typeof draft?.rawText === 'string') return parseDraft(draft.rawText, draft.title);
        return {
            processedLines: Array.isArray(draft?.processedLines) ? draft.processedLines : [],
            timestamps: [],
            enhancedTimestamps: [],
        };
    }, [parseDraft]);

    useEffect(() => {
        const handleDraftReceived = (event) => {
            const draft = event.detail;
            if (!draft) return;

            const draftId = `${draft.title}_${draft.submittedBy?.timestamp || Date.now()}`;
            if (processedDraftsRef.current.has(draftId)) {
                console.log('Duplicate draft detected, ignoring:', draftId);
                return;
            }
            processedDraftsRef.current.add(draftId);

            setDraftQueue(prev => [...prev, draft]);

            showToast({
                title: 'New lyrics draft',
                message: `"${draft.title}" from ${draft.submittedBy?.clientType || 'controller'}`,
                variant: 'info',
                duration: 5000,
            });

            setTimeout(() => {
                processedDraftsRef.current.delete(draftId);
            }, 300000);
        };

        window.addEventListener('lyrics-draft-received', handleDraftReceived);
        return () => window.removeEventListener('lyrics-draft-received', handleDraftReceived);
    }, [showToast]);

    useEffect(() => {
        if (!currentDraft && draftQueue.length > 0) {
            setCurrentDraft(draftQueue[0]);
        }
    }, [draftQueue, currentDraft]);

    useLayoutEffect(() => {
        if (currentDraft) {
            displayDraftRef.current = currentDraft;
            setVisible(true);
            setExiting(false);
            setEntering(true);
            const raf = requestAnimationFrame(() => setEntering(false));
            return () => cancelAnimationFrame(raf);
        } else if (visible) {
            setEntering(false);
            setExiting(true);
            const t = setTimeout(() => {
                setExiting(false);
                setVisible(false);
                displayDraftRef.current = null;
            }, animationDuration);
            return () => clearTimeout(t);
        }
    }, [currentDraft, visible]);

    // A draft can arrive mid-song, so it never takes focus by itself: live shortcuts keep working
    // until the operator clicks or tabs into it. Once inside, focus moves off the pressed button
    // for the next draft, or Space and Enter would approve it unread.
    const hasPendingDraft = Boolean(currentDraft) || draftQueue.length > 0;
    useLayoutEffect(() => {
        const focused = document.activeElement;
        if (!dialogRef.current?.contains(focused)) return;
        if (hasPendingDraft) dialogRef.current.focus({ preventScroll: true });
        else focused.blur();
    }, [currentDraft, hasPendingDraft]);

    const handleApprove = useCallback(async () => {
        if (!currentDraft || isProcessing) return;

        setIsProcessing(true);

        try {
            const parsed = resolveDraftParsing(currentDraft);
            const processedLines = parsed.processedLines || [];
            const timestamps = parsed.timestamps || [];
            const enhancedTimestamps = parsed.enhancedTimestamps || [];

            setLyrics(processedLines);
            const rawText = typeof parsed.rawText === 'string' ? parsed.rawText : currentDraft.rawText;
            setRawLyricsContent(rawText);
            setLyricsFileName(currentDraft.title);
            setLyricsTimestamps(timestamps);
            setLyricsEnhancedTimestamps(enhancedTimestamps);
            selectLine(null);

            const success = emitLyricsDraftApprove({
                draftId: currentDraft.draftId,
                title: currentDraft.title,
                rawText,
                processedLines
            });

            if (success) {
                showToast({
                    title: 'Draft approved',
                    message: `"${currentDraft.title}" loaded successfully`,
                    variant: 'success'
                });

                setDraftQueue(prev => prev.slice(1));
                setCurrentDraft(null);
                setShowRejectInput(false);
                setRejectReason('');
            } else {
                throw new Error('Failed to emit approval');
            }
        } catch (error) {
            console.error('Draft approval error:', error);
            showToast({
                title: 'Approval failed',
                message: 'Could not approve draft. Please try again.',
                variant: 'error'
            });
        } finally {
            setIsProcessing(false);
        }
    }, [currentDraft, isProcessing, emitLyricsDraftApprove, resolveDraftParsing, setLyrics, setRawLyricsContent, setLyricsFileName, setLyricsTimestamps, setLyricsEnhancedTimestamps, selectLine, showToast]);

    const handleReject = useCallback(() => {
        if (!currentDraft || isProcessing) return;

        setIsProcessing(true);

        try {
            const success = emitLyricsDraftReject({
                draftId: currentDraft.draftId,
                title: currentDraft.title,
                reason: rejectReason.trim() || 'No reason provided'
            });

            if (success) {
                showToast({
                    title: 'Draft rejected',
                    message: `"${currentDraft.title}" was rejected`,
                    variant: 'info'
                });

                setDraftQueue(prev => prev.slice(1));
                setCurrentDraft(null);
                setShowRejectInput(false);
                setRejectReason('');
            } else {
                throw new Error('Failed to emit rejection');
            }
        } catch (error) {
            console.error('Draft rejection error:', error);
            showToast({
                title: 'Rejection failed',
                message: 'Could not reject draft. Please try again.',
                variant: 'error'
            });
        } finally {
            setIsProcessing(false);
        }
    }, [currentDraft, isProcessing, rejectReason, emitLyricsDraftReject, showToast]);

    const handleDismiss = useCallback(() => {
        setDraftQueue(prev => prev.slice(1));
        setCurrentDraft(null);
        setShowRejectInput(false);
        setRejectReason('');
    }, []);

    useEffect(() => {
        if (!visible || !displayDraftRef.current) return undefined;

        const registerCloseCandidate = (event) => {
            const detail = event?.detail;
            if (!detail || !Array.isArray(detail.candidates)) return;
            detail.candidates.push({
                priority: 50,
                close: () => handleDismiss(),
            });
        };

        window.addEventListener(REQUEST_MODAL_CLOSE_EVENT, registerCloseCandidate);
        return () => window.removeEventListener(REQUEST_MODAL_CLOSE_EVENT, registerCloseCandidate);
    }, [handleDismiss, visible]);

    const formatTimestamp = (timestamp) => {
        if (!timestamp) return t('Unknown time');
        const date = new Date(timestamp);
        return date.toLocaleTimeString(getFormattingLocale() || 'en-US', {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true
        });
    };

    if (!visible) return null;

    const draft = displayDraftRef.current;
    if (!draft) return null;

    const previewLines = resolveDraftParsing(draft).processedLines || [];
    const lineCount = previewLines.length;

    const topMenuHeight = typeof document !== 'undefined'
        ? (getComputedStyle(document.body).getPropertyValue('--top-menu-height')?.trim() || '0px')
        : '0px';

    return (
        <div
            ref={dialogRef}
            className="fixed inset-0 z-50 flex items-center justify-center outline-none"
            style={{ top: topMenuHeight }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="draft-approval-title"
            data-modal-root="true"
            tabIndex={-1}
        >
            {/* Backdrop */}
            <div
                className={`absolute inset-0 bg-black/40 transition-opacity duration-200 ${exiting || entering ? 'opacity-0' : 'opacity-100'}`}
                onClick={handleDismiss}
            />

            {/* Modal */}
            <div className={`
        relative w-full max-w-[clamp(42rem,36vw,48rem)] mx-4 max-h-[90vh] rounded-xl border shadow-2xl overflow-hidden
        ${darkMode ? 'bg-[#1c1c1f] text-gray-50 border-white/10' : 'bg-white text-gray-900 border-black/10'}
        transition-all duration-200 ease-out
        ${(exiting || entering) ? 'opacity-0 scale-[0.97]' : 'opacity-100 scale-100'}
      `}>
                {/* Header */}
                <div className={`
          px-6 py-4 border-b flex items-center justify-between
          ${darkMode ? 'border-white/[0.07]' : 'border-black/[0.07]'}
        `}>
                    <div className="flex items-center gap-3">
                        <div>
                            <h2 id="draft-approval-title" className="text-base font-semibold leading-6">Lyrics Draft Approval</h2>
                            <p className={`mt-0.5 text-[13px] ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                                {draftQueue.length > 1 ? `${draftQueue.length} drafts pending` : 'Review and approve'}
                            </p>
                        </div>
                    </div>
                    <Button
                        onClick={handleDismiss}
                        variant="ghost"
                        size="icon"
                        disabled={isProcessing}
                        className={`-mr-2 h-8 w-8 ${darkMode ? 'text-gray-400 hover:bg-white/10 hover:text-gray-100' : 'text-gray-400 hover:bg-black/5 hover:text-gray-700'}`}
                    >
                        <X className="h-4 w-4" />
                    </Button>
                </div>

                {/* Draft Info */}
                <div className={`
          px-6 py-4 border-b
          ${darkMode ? 'border-white/5 bg-gray-800/50' : 'border-slate-900/5 bg-gray-50'}
        `}>
                    <h3 className="text-lg font-semibold mb-2">{draft.title}</h3>
                    <div className="flex items-center gap-4 text-sm">
                        <div className="flex items-center gap-1">
                            <User className={`w-4 h-4 ${darkMode ? 'text-gray-400' : 'text-gray-500'}`} />
                            <span className={darkMode ? 'text-gray-300' : 'text-gray-600'}>
                                {draft.submittedBy?.clientType || 'Unknown'} controller
                            </span>
                        </div>
                        <div className="flex items-center gap-1">
                            <Clock className={`w-4 h-4 ${darkMode ? 'text-gray-400' : 'text-gray-500'}`} />
                            <span className={darkMode ? 'text-gray-300' : 'text-gray-600'}>
                                {formatTimestamp(draft.submittedBy?.timestamp)}
                            </span>
                        </div>
                        <div className={`px-2 py-0.5 rounded text-xs font-medium ${darkMode ? 'bg-blue-900 text-blue-200' : 'bg-blue-100 text-blue-800'
                            }`}>
                            {lineCount} {lineCount === 1 ? 'line' : 'lines'}
                        </div>
                    </div>
                </div>

                {/* Preview Content */}
                <div className="px-6 py-4 max-h-80 overflow-y-auto">
                    <h4 className={`text-sm font-semibold mb-3 uppercase tracking-wide ${darkMode ? 'text-gray-400' : 'text-gray-600'
                        }`}>
                        Preview
                    </h4>
                    <div className={`
            p-4 rounded-lg border font-mono text-sm whitespace-pre-wrap
            ${darkMode ? 'bg-gray-900 border-gray-700 text-gray-200' : 'bg-gray-50 border-gray-200 text-gray-800'}
          `}>
                        {previewLines.map((line, index) => {
                            if (line && line.type === 'group') {
                                return (
                                    <div key={index} className="mb-2">
                                        <div>{line.mainLine}</div>
                                        <div className={`text-sm italic ${darkMode ? 'text-gray-400' : 'text-gray-600'}`}>
                                            {line.translation}
                                        </div>
                                    </div>
                                );
                            }
                            const displayText = typeof line === 'string' ? line : (line?.displayText || line?.line1 || '');
                            return <div key={index} className="mb-1">{displayText}</div>;
                        })}
                    </div>
                </div>

                {/* Reject Reason Input */}
                {showRejectInput && (
                    <div className={`px-6 py-4 border-t ${darkMode ? 'border-slate-800/60' : 'border-slate-200/70'}`}>
                        <label className={`block text-sm font-medium mb-2 ${darkMode ? 'text-gray-300' : 'text-gray-700'
                            }`}>
                            Reason for rejection (optional)
                        </label>
                        <Textarea
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="Explain why this draft was rejected..."
                            className={`w-full ${darkMode
                                ? 'bg-gray-700 border-gray-600 text-gray-200'
                                : 'bg-white border-gray-300'
                                }`}
                            rows={3}
                        />
                    </div>
                )}

                {/* Actions */}
                <ModalFooter darkMode={darkMode} align="between">
                    <ModalActionButton
                        type="button"
                        onClick={handleDismiss}
                        tone="tertiary"
                        darkMode={darkMode}
                        disabled={isProcessing}
                    >
                        Dismiss
                    </ModalActionButton>

                    <div className="flex items-center gap-3">
                        {!showRejectInput ? (
                            <>
                                <ModalActionButton
                                    type="button"
                                    onClick={() => setShowRejectInput(true)}
                                    tone="destructive"
                                    darkMode={darkMode}
                                    disabled={isProcessing}
                                    className="gap-2"
                                >
                                    <XCircle className="w-4 h-4" />
                                    Reject
                                </ModalActionButton>
                                <ModalActionButton
                                    type="button"
                                    onClick={handleApprove}
                                    tone="primary"
                                    darkMode={darkMode}
                                    disabled={isProcessing}
                                    className="gap-2"
                                >
                                    <CheckCircle className="w-4 h-4" />
                                    {isProcessing ? 'Approving...' : 'Approve & Load'}
                                </ModalActionButton>
                            </>
                        ) : (
                            <>
                                <ModalActionButton
                                    type="button"
                                    onClick={() => {
                                        setShowRejectInput(false);
                                        setRejectReason('');
                                    }}
                                    tone="tertiary"
                                    darkMode={darkMode}
                                    disabled={isProcessing}
                                >
                                    Cancel
                                </ModalActionButton>
                                <ModalActionButton
                                    type="button"
                                    onClick={handleReject}
                                    tone="destructive"
                                    darkMode={darkMode}
                                    disabled={isProcessing}
                                    className="gap-2"
                                >
                                    <XCircle className="w-4 h-4" />
                                    {isProcessing ? 'Rejecting...' : 'Confirm Rejection'}
                                </ModalActionButton>
                            </>
                        )}
                    </div>
                </ModalFooter>
            </div>
        </div>
    );
};

export default DraftApprovalModal;
