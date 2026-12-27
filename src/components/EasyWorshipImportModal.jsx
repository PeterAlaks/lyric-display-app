import React, { useState, useEffect, useCallback, useRef } from 'react';
import { FolderOpen, Search, CheckCircle2, AlertCircle, Loader2, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { EASYWORSHIP_VERSIONS, STEPS } from '../constants/easyWorship';
import { REQUEST_MODAL_CLOSE_EVENT } from '@/constants/modalEvents';
import { ModalActionButton, ModalFooter } from '@/components/modal/modalActions';

export default function EasyWorshipImportModal({ isOpen, onClose, darkMode }) {
    const dialogRef = useRef(null);
    const [currentStep, setCurrentStep] = useState(STEPS.INTRO);
    const [isVisible, setIsVisible] = useState(isOpen);
    const [isMounted, setIsMounted] = useState(false);
    const [selectedVersion, setSelectedVersion] = useState('7');
    const [databasePath, setDatabasePath] = useState(EASYWORSHIP_VERSIONS[0].defaultPath);
    const [isValidating, setIsValidating] = useState(false);
    const [isValid, setIsValid] = useState(null);
    const [validationError, setValidationError] = useState('');
    const [discoveredSongs, setDiscoveredSongs] = useState([]);
    const [selectedSongs, setSelectedSongs] = useState(new Set());
    const [searchQuery, setSearchQuery] = useState('');
    const [sortBy, setSortBy] = useState('title');
    const [destinationPath, setDestinationPath] = useState('');
    const [duplicateHandling, setDuplicateHandling] = useState('skip');
    const [isImporting, setIsImporting] = useState(false);
    const [importProgress, setImportProgress] = useState(0);
    const [currentImportingSong, setCurrentImportingSong] = useState('');
    const [importResults, setImportResults] = useState({
        successful: 0,
        skipped: 0,
        failed: 0,
        errors: []
    });
    const selectTriggerClass = darkMode
        ? 'bg-gray-700 border-gray-600 text-gray-200'
        : 'bg-white border-gray-300';
    const selectContentClass = darkMode
        ? 'z-1450 bg-gray-700 border-gray-600 text-gray-200'
        : 'z-1450 bg-white border-gray-300';

    useEffect(() => {
        if (isOpen) {
            setIsVisible(true);
        } else {
            setIsMounted(false);
            const timer = setTimeout(() => setIsVisible(false), 200);
            return () => clearTimeout(timer);
        }
    }, [isOpen]);

    useEffect(() => {
        if (isVisible) {
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    setIsMounted(true);
                });
            });
        }
    }, [isVisible]);

    useEffect(() => {
        const versionConfig = EASYWORSHIP_VERSIONS.find(v => v.version === selectedVersion);
        if (versionConfig) {
            setDatabasePath(versionConfig.defaultPath);
        }
    }, [selectedVersion]);

    useEffect(() => {
        if (isOpen && !destinationPath) {
            if (window?.electronAPI?.easyWorship?.getUserHome) {
                window.electronAPI.easyWorship.getUserHome().then(result => {
                    if (result.success && (result.documentsPath || result.homedir)) {
                        const platform = window.electronAPI.getPlatform();
                        const separator = platform === 'win32' ? '\\' : '/';
                        const documentsPath = result.documentsPath || `${result.homedir}${separator}Documents`;
                        // New imports land in the song library so they are indexed and searchable immediately.
                        const docsPath = `${documentsPath}${separator}LyricDisplay${separator}Lyrics${separator}Imported from EasyWorship`;
                        setDestinationPath(docsPath);
                    }
                }).catch(err => {
                    console.error('Failed to get user home directory:', err);
                });
            }
        }
    }, [isOpen, destinationPath]);

    const validatePath = useCallback(async () => {
        if (!databasePath.trim()) {
            setIsValid(false);
            setValidationError('Please enter a database path');
            return false;
        }

        setIsValidating(true);
        setValidationError('');

        try {
            const result = await window.electronAPI.easyWorship.validatePath(databasePath, selectedVersion);

            if (result.success) {
                if (result.resolvedPath && result.resolvedPath !== databasePath) {
                    setDatabasePath(result.resolvedPath);
                }
                setIsValid(true);
                setDiscoveredSongs(result.songs || []);
                return true;
            } else {
                setIsValid(false);
                setValidationError(result.error || 'Invalid database path');
                return false;
            }
        } catch (error) {
            setIsValid(false);
            setValidationError('Failed to validate path: ' + error.message);
            return false;
        } finally {
            setIsValidating(false);
        }
    }, [databasePath, selectedVersion]);

    const handleBrowseFolder = async () => {
        try {
            const result = await window.electronAPI.easyWorship.browseForPath();
            if (result && !result.canceled) {
                setDatabasePath(result.path);
                setIsValid(null);
            }
        } catch (error) {
            console.error('Failed to browse folder:', error);
        }
    };

    const handleNext = async () => {
        if (currentStep === STEPS.INTRO) {
            const valid = await validatePath();
            if (valid && discoveredSongs.length > 0) {
                setCurrentStep(STEPS.SELECT_SONGS);
            }
        } else if (currentStep === STEPS.SELECT_SONGS) {
            if (selectedSongs.size > 0) {
                setCurrentStep(STEPS.DESTINATION);
            }
        } else if (currentStep === STEPS.DESTINATION) {
            if (destinationPath.trim()) {
                setCurrentStep(STEPS.PROGRESS);
                await performImport();
            }
        }
    };

    const handleBack = () => {
        if (currentStep > STEPS.INTRO && currentStep < STEPS.PROGRESS) {
            setCurrentStep(currentStep - 1);
        }
    };

    const handleBrowseDestination = async () => {
        try {
            const result = await window.electronAPI.easyWorship.browseForDestination();
            if (result && !result.canceled) {
                setDestinationPath(result.path);
            }
        } catch (error) {
            console.error('Failed to browse destination:', error);
        }
    };

    const toggleSong = (songId) => {
        setSelectedSongs(prev => {
            const newSet = new Set(prev);
            if (newSet.has(songId)) {
                newSet.delete(songId);
            } else {
                newSet.add(songId);
            }
            return newSet;
        });
    };

    const toggleAll = () => {
        if (selectedSongs.size === filteredSongs.length) {
            setSelectedSongs(new Set());
        } else {
            setSelectedSongs(new Set(filteredSongs.map(s => s.id)));
        }
    };

    const filteredSongs = React.useMemo(() => {
        let filtered = discoveredSongs;

        if (searchQuery.trim()) {
            const query = searchQuery.toLowerCase();
            filtered = filtered.filter(song =>
                song.title?.toLowerCase().includes(query) ||
                song.author?.toLowerCase().includes(query)
            );
        }

        const sorted = [...filtered].sort((a, b) => {
            if (sortBy === 'title') {
                return (a.title || '').localeCompare(b.title || '');
            } else if (sortBy === 'author') {
                return (a.author || '').localeCompare(b.author || '');
            }
            return 0;
        });

        return sorted;
    }, [discoveredSongs, searchQuery, sortBy]);

    const performImport = async () => {
        setIsImporting(true);
        const songsToImport = discoveredSongs.filter(s => selectedSongs.has(s.id));
        const results = {
            successful: 0,
            skipped: 0,
            failed: 0,
            errors: []
        };

        for (let i = 0; i < songsToImport.length; i++) {
            const song = songsToImport[i];
            setCurrentImportingSong(song.title || 'Untitled');
            setImportProgress(Math.round(((i + 1) / songsToImport.length) * 100));

            try {
                const result = await window.electronAPI.easyWorship.importSong({
                    song,
                    destinationPath,
                    duplicateHandling
                });

                if (result.success) {
                    if (result.skipped) {
                        results.skipped++;
                    } else {
                        results.successful++;
                    }
                } else {
                    results.failed++;
                    results.errors.push({ title: song.title, error: result.error });
                }
            } catch (error) {
                results.failed++;
                results.errors.push({ title: song.title, error: error.message });
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }

        setImportResults(results);
        setIsImporting(false);
        setCurrentStep(STEPS.COMPLETE);
    };

    const resetModal = () => {
        setCurrentStep(STEPS.INTRO);
        setIsValid(null);
        setValidationError('');
        setDiscoveredSongs([]);
        setSelectedSongs(new Set());
        setSearchQuery('');
        setImportProgress(0);
        setImportResults({ successful: 0, skipped: 0, failed: 0, errors: [] });
    };

    const handleClose = () => {
        if (currentStep === STEPS.PROGRESS && isImporting) {
            return;
        }
        if (dialogRef.current?.contains(document.activeElement)) document.activeElement.blur();
        resetModal();
        onClose();
    };

    useEffect(() => {
        if (!isOpen || !isVisible) return undefined;

        const registerCloseCandidate = (event) => {
            const detail = event?.detail;
            if (!detail || !Array.isArray(detail.candidates)) return;
            detail.candidates.push({
                priority: 1400,
                close: () => handleClose(),
            });
        };

        window.addEventListener(REQUEST_MODAL_CLOSE_EVENT, registerCloseCandidate);
        return () => window.removeEventListener(REQUEST_MODAL_CLOSE_EVENT, registerCloseCandidate);
    }, [currentStep, handleClose, isImporting, isOpen, isVisible]);

    useEffect(() => {
        if (!isOpen || !isVisible || !isMounted) return undefined;
        const root = dialogRef.current;
        if (!root?.contains(document.activeElement)) root?.focus({ preventScroll: true });
        const reclaimFocus = () => {
            if (!document.activeElement || document.activeElement === document.body) {
                dialogRef.current?.focus({ preventScroll: true });
            }
        };
        window.addEventListener('keydown', reclaimFocus, true);
        return () => window.removeEventListener('keydown', reclaimFocus, true);
    }, [isMounted, isOpen, isVisible]);

    useEffect(() => {
        if (isOpen && isVisible && isMounted) dialogRef.current?.focus({ preventScroll: true });
    }, [currentStep, isMounted, isOpen, isVisible]);

    if (!isVisible) return null;

    const topMenuHeight = typeof document !== 'undefined'
        ? (getComputedStyle(document.body).getPropertyValue('--top-menu-height')?.trim() || '0px')
        : '0px';
    const availableImportCount = importResults.successful + importResults.skipped;

    return (
        <div
            ref={dialogRef}
            className="fixed inset-x-0 bottom-0 z-1400 flex items-center justify-center p-4 outline-none"
            style={{ top: topMenuHeight }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="easyworship-import-title"
            data-modal-root="true"
            tabIndex={-1}
        >
            {/* Backdrop */}
            <div
                className={cn(
                    "absolute inset-0 bg-black/50 transition-opacity duration-200",
                    isMounted ? 'opacity-100' : 'opacity-0'
                )}
                onClick={currentStep !== STEPS.PROGRESS ? handleClose : undefined}
            />

            {/* Modal */}
            <div
                className={cn(
                    'relative w-full max-w-[clamp(48rem,42vw,56rem)] overflow-hidden rounded-xl border shadow-2xl flex flex-col',
                    'h-[min(clamp(38rem,78vh,52rem),calc(100vh-6rem))]',
                    'transform transition-all duration-200',
                    isMounted ? 'opacity-100 scale-100' : 'opacity-0 scale-[0.97]',
                    darkMode ? 'bg-[#1c1c1f] text-gray-50 border-white/10' : 'bg-white text-gray-900 border-black/10'
                )}
            >
                {/* Header with Progress */}
                <div className={cn(
                    'border-b px-6 py-5 shrink-0',
                    darkMode ? 'border-white/[0.07]' : 'border-black/[0.07]'
                )}>
                    <div className="flex items-center gap-3 mb-3">
                        <div>
                            <h2 id="easyworship-import-title" className="text-base font-semibold leading-6">Import Songs from EasyWorship</h2>
                            <p className={cn('mt-0.5 text-[13px]', darkMode ? 'text-gray-400' : 'text-gray-500')}>
                                Step {currentStep + 1} of 5
                            </p>
                        </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="flex gap-1">
                        {[0, 1, 2, 3, 4].map((step) => (
                            <div
                                key={step}
                                className={cn(
                                    'h-1 flex-1 rounded-full transition-colors',
                                    step <= currentStep
                                        ? 'bg-blue-500'
                                        : darkMode ? 'bg-gray-700' : 'bg-gray-200'
                                )}
                            />
                        ))}
                    </div>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-y-auto px-6 py-5">
                    {/* Step 0: Intro & Path Selection */}
                    {currentStep === STEPS.INTRO && (
                        <div className="space-y-6">
                            <div>
                                <h3 className="text-lg font-semibold mb-2">Welcome to EasyWorship Song Import</h3>
                                <p className={cn('text-sm', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                                    This wizard will help you import songs from your EasyWorship library. Each song is saved as a LyricDisplay Song (.ldsong) with its sections, slides, writers, copyright, and CCLI number, so it shows the same way on every computer.
                                </p>
                            </div>

                            <div className="space-y-4">
                                <div>
                                    <label className={cn('block text-sm font-medium mb-2', darkMode ? 'text-gray-300' : 'text-gray-700')}>
                                        EasyWorship Version
                                    </label>
                                    <Select value={selectedVersion} onValueChange={setSelectedVersion}>
                                        <SelectTrigger className={selectTriggerClass}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent className={selectContentClass}>
                                            {EASYWORSHIP_VERSIONS.map(v => (
                                                <SelectItem key={v.version} value={v.version}>{v.label}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>

                                <div>
                                    <label className={cn('block text-sm font-medium mb-2', darkMode ? 'text-gray-300' : 'text-gray-700')}>
                                        Database Path
                                    </label>
                                    <div className="flex gap-2">
                                        <Input
                                            value={databasePath}
                                            onChange={(e) => {
                                                setDatabasePath(e.target.value);
                                                setIsValid(null);
                                            }}
                                            placeholder="Enter path to EasyWorship database folder"
                                            className={cn(
                                                'flex-1 text-xs leading-5 md:text-xs',
                                                darkMode ? 'bg-gray-800 border-gray-700' : '',
                                                isValid === true && 'border-green-500',
                                                isValid === false && 'border-red-500'
                                            )}
                                        />
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={handleBrowseFolder}
                                            className={darkMode ? 'bg-gray-800 border-gray-600 hover:bg-gray-700 text-gray-200' : ''}
                                        >
                                            <FolderOpen className="w-4 h-4" />
                                        </Button>
                                        <Button
                                            type="button"
                                            onClick={validatePath}
                                            disabled={isValidating}
                                            className={darkMode ? 'bg-blue-500/80 hover:bg-blue-500 text-white' : ''}
                                        >
                                            {isValidating ? (
                                                <Loader2 className="w-4 h-4 animate-spin" />
                                            ) : (
                                                'Verify'
                                            )}
                                        </Button>
                                    </div>

                                    {isValid === true && (
                                        <p className="text-xs text-green-600 dark:text-green-400 mt-2 flex items-center gap-1">
                                            <CheckCircle2 className="w-4 h-4" />
                                            Found {discoveredSongs.length} song{discoveredSongs.length !== 1 ? 's' : ''} in database
                                        </p>
                                    )}

                                    {isValid === false && validationError && (
                                        <p className="text-xs text-red-600 dark:text-red-400 mt-2 flex items-center gap-1">
                                            <AlertCircle className="w-4 h-4" />
                                            {validationError}
                                        </p>
                                    )}
                                </div>

                                {isValid === true && (
                                    <div className={cn(
                                        'p-4 rounded-lg',
                                        darkMode ? 'bg-blue-500/10 border border-blue-500/20' : 'bg-blue-50 border border-blue-100'
                                    )}>
                                        <p className={cn('text-xs', darkMode ? 'text-blue-300' : 'text-blue-700')}>
                                            ✓ Database validated successfully! Click "Next" to select songs to import.
                                        </p>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Step 1: Song Selection */}
                    {currentStep === STEPS.SELECT_SONGS && (
                        <div className="space-y-4">
                            <div>
                                <h3 className="text-lg font-semibold mb-2">Select Songs to Import</h3>
                                <p className={cn('text-xs', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                                    Choose which songs you'd like to import. You can search and filter the list below.
                                </p>
                            </div>

                            {/* Controls */}
                            <div className="flex gap-3">
                                <div className="flex-1 relative">
                                    <Search className={cn(
                                        'absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4',
                                        darkMode ? 'text-gray-500' : 'text-gray-400'
                                    )} />
                                    <Input
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        placeholder="Search songs by title or author..."
                                        className={cn('pl-10', darkMode ? 'bg-gray-800 border-gray-700' : '')}
                                    />
                                </div>
                                <Select value={sortBy} onValueChange={setSortBy}>
                                    <SelectTrigger className={cn('w-40', selectTriggerClass)}>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent className={selectContentClass}>
                                        <SelectItem value="title">Sort by Title</SelectItem>
                                        <SelectItem value="author">Sort by Author</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>

                            {/* Select All */}
                            <div className="flex items-center justify-between">
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <Checkbox
                                        checked={selectedSongs.size === filteredSongs.length && filteredSongs.length > 0}
                                        onCheckedChange={toggleAll}
                                    />
                                    <span className="text-sm font-medium">
                                        Select All ({selectedSongs.size} of {filteredSongs.length} selected)
                                    </span>
                                </label>
                            </div>

                            {/* Songs List */}
                            <div className={cn(
                                'border rounded-lg max-h-96 overflow-y-auto',
                                darkMode ? 'border-gray-700' : 'border-gray-200'
                            )}>
                                {filteredSongs.length === 0 ? (
                                    <div className="p-8 text-center text-sm text-gray-500">
                                        {searchQuery ? 'No songs match your search' : 'No songs found'}
                                    </div>
                                ) : (
                                    <div className="divide-y divide-gray-200 dark:divide-gray-700">
                                        {filteredSongs.map((song) => (
                                            <label
                                                key={song.id}
                                                className={cn(
                                                    'flex items-center gap-3 p-3 cursor-pointer transition-colors',
                                                    darkMode ? 'hover:bg-gray-800/50' : 'hover:bg-gray-50'
                                                )}
                                            >
                                                <Checkbox
                                                    checked={selectedSongs.has(song.id)}
                                                    onCheckedChange={() => toggleSong(song.id)}
                                                />
                                                <div className="flex-1 min-w-0">
                                                    <p className="text-sm font-medium truncate">{song.title || 'Untitled'}</p>
                                                    {song.author && (
                                                        <p className={cn('text-xs truncate', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                                                            {song.author}
                                                        </p>
                                                    )}
                                                </div>
                                            </label>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Step 2: Destination */}
                    {currentStep === STEPS.DESTINATION && (
                        <div className="space-y-6">
                            <div>
                                <h3 className="text-lg font-semibold mb-2">Choose Destination</h3>
                                <p className={cn('text-sm', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                                    Select where you'd like to save the converted song files.
                                </p>
                            </div>

                            <div className="space-y-4">
                                <div>
                                    <label className={cn('block text-sm font-medium mb-2', darkMode ? 'text-gray-300' : 'text-gray-700')}>
                                        Save Location
                                    </label>
                                    <div className="flex gap-2">
                                        <Input
                                            value={destinationPath}
                                            onChange={(e) => setDestinationPath(e.target.value)}
                                            placeholder="Select folder to save imported songs"
                                            className={cn('flex-1', darkMode ? 'bg-gray-800 border-gray-700' : '')}
                                        />
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={handleBrowseDestination}
                                            className={darkMode ? 'bg-gray-800 border-gray-600 hover:bg-gray-700 text-gray-200' : ''}
                                        >
                                            <FolderOpen className="w-4 h-4 mr-2" />
                                            Browse
                                        </Button>
                                    </div>
                                </div>

                                <div>
                                    <label className={cn('block text-sm font-medium mb-2', darkMode ? 'text-gray-300' : 'text-gray-700')}>
                                        Duplicate Handling
                                    </label>
                                    <Select value={duplicateHandling} onValueChange={setDuplicateHandling}>
                                        <SelectTrigger className={selectTriggerClass}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent className={selectContentClass}>
                                            <SelectItem value="skip">Skip existing files</SelectItem>
                                            <SelectItem value="overwrite">Overwrite existing files</SelectItem>
                                            <SelectItem value="rename">Create new with (1), (2) suffix</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>

                                {destinationPath && selectedSongs.size > 0 && (
                                    <div className={cn(
                                        'p-4 rounded-lg',
                                        darkMode ? 'bg-gray-800 border border-gray-700' : 'bg-gray-50 border border-gray-200'
                                    )}>
                                        <p className="text-sm">
                                            <span className="font-medium">Ready to import:</span> {selectedSongs.size} song{selectedSongs.size !== 1 ? 's' : ''}
                                        </p>
                                        <p className={cn('text-sm mt-1', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                                            Files will be saved to: {destinationPath}
                                        </p>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Step 3: Progress */}
                    {currentStep === STEPS.PROGRESS && (
                        <div className="space-y-6 py-8">
                            <div className="text-center">
                                <Loader2 className="w-12 h-12 mx-auto mb-4 animate-spin text-blue-500" />
                                <h3 className="text-lg font-semibold mb-2">Importing Songs...</h3>
                                <p className={cn('text-sm', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                                    Converting: {currentImportingSong}
                                </p>
                            </div>

                            <div className="space-y-2">
                                <Progress value={importProgress} className="h-2" />
                                <p className="text-sm text-center text-gray-500">
                                    {importProgress}% complete
                                </p>
                            </div>

                            <div className={cn(
                                'p-4 rounded-lg text-sm',
                                darkMode ? 'bg-gray-800' : 'bg-gray-50'
                            )}>
                                <p className={cn(darkMode ? 'text-gray-400' : 'text-gray-600')}>
                                    Please wait while we convert your songs. This may take a few moments...
                                </p>
                            </div>
                        </div>
                    )}

                    {/* Step 4: Complete */}
                    {currentStep === STEPS.COMPLETE && (
                        <div className="space-y-6">
                            <div className="text-center">
                                <div className={cn(
                                    'w-16 h-16 mx-auto mb-4 rounded-full flex items-center justify-center',
                                    importResults.failed === 0
                                        ? 'bg-green-500/10 text-green-500'
                                        : availableImportCount > 0
                                            ? 'bg-yellow-500/10 text-yellow-500'
                                            : 'bg-red-500/10 text-red-500'
                                )}>
                                    {importResults.failed === 0 ? (
                                        <CheckCircle2 className="w-8 h-8" />
                                    ) : (
                                        <AlertCircle className="w-8 h-8" />
                                    )}
                                </div>
                                <h3 className="text-lg font-semibold mb-2">
                                    {importResults.failed === 0
                                        ? 'Import Complete!'
                                        : availableImportCount > 0
                                            ? 'Import Finished with Issues'
                                            : 'Import Failed'}
                                </h3>
                                <p className={cn('text-sm', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                                    {importResults.failed === 0
                                        ? 'Your selected songs are ready to use in LyricDisplay.'
                                        : availableImportCount > 0
                                            ? 'Some songs are ready, but one or more imports failed. Review the errors below.'
                                            : 'No songs were imported. Review the errors below and try again.'}
                                </p>
                            </div>

                            {/* Statistics */}
                            <div className={cn(
                                'grid grid-cols-3 gap-4 p-4 rounded-lg',
                                darkMode ? 'bg-gray-800' : 'bg-gray-50'
                            )}>
                                <div className="text-center">
                                    <p className="text-2xl font-bold text-green-500">{importResults.successful}</p>
                                    <p className="text-sm text-gray-500">Successful</p>
                                </div>
                                <div className="text-center">
                                    <p className="text-2xl font-bold text-yellow-500">{importResults.skipped}</p>
                                    <p className="text-sm text-gray-500">Skipped</p>
                                </div>
                                <div className="text-center">
                                    <p className="text-2xl font-bold text-red-500">{importResults.failed}</p>
                                    <p className="text-sm text-gray-500">Failed</p>
                                </div>
                            </div>

                            {/* Errors */}
                            {importResults.errors.length > 0 && (
                                <div>
                                    <h4 className="text-sm font-medium mb-2">Failed Imports:</h4>
                                    <div className={cn(
                                        'max-h-40 overflow-y-auto rounded-lg border',
                                        darkMode ? 'border-gray-700' : 'border-gray-200'
                                    )}>
                                        {importResults.errors.map((err, idx) => (
                                            <div
                                                key={idx}
                                                className={cn(
                                                    'p-3 text-sm border-b last:border-b-0',
                                                    darkMode ? 'border-gray-700' : 'border-gray-200'
                                                )}
                                            >
                                                <p className="font-medium">{err.title}</p>
                                                <p className="text-red-500 text-xs mt-1">{err.error}</p>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Next Steps */}
                            <div className={cn(
                                'p-4 rounded-lg',
                                darkMode ? 'bg-blue-500/10 border border-blue-500/20' : 'bg-blue-50 border border-blue-100'
                            )}>
                                <h4 className={cn('text-sm font-medium mb-2', darkMode ? 'text-blue-300' : 'text-blue-700')}>
                                    {availableImportCount > 0 ? 'Next Steps' : 'Try Again'}
                                </h4>
                                {availableImportCount > 0 ? (
                                    <ul className={cn('text-xs space-y-1', darkMode ? 'text-blue-300/80' : 'text-blue-600')}>
                                        <li>• Open File → Load Lyrics and search by song title; the destination is indexed automatically</li>
                                        <li>• If the folder is not listed there, use Add folders to index it manually</li>
                                        <li>• Use "Open Folder" below to view or manage the generated .ldsong files</li>
                                        {importResults.failed > 0 && (
                                            <li>• Retry failed songs after resolving the errors shown above</li>
                                        )}
                                    </ul>
                                ) : (
                                    <ul className={cn('text-xs space-y-1', darkMode ? 'text-blue-300/80' : 'text-blue-600')}>
                                        <li>• Review each failed import above for the specific conversion error</li>
                                        <li>• Resolve the lyric-content or file-access issue, then run the import again</li>
                                    </ul>
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <ModalFooter darkMode={darkMode} align="between">
                    <div>
                        {currentStep > STEPS.INTRO && currentStep < STEPS.PROGRESS && (
                            <ModalActionButton
                                type="button"
                                tone="secondary"
                                darkMode={darkMode}
                                onClick={handleBack}
                            >
                                Back
                            </ModalActionButton>
                        )}
                    </div>

                    <div className="flex gap-3">
                        {currentStep === STEPS.COMPLETE ? (
                            <>
                                <ModalActionButton
                                    type="button"
                                    tone="secondary"
                                    darkMode={darkMode}
                                    onClick={async () => {
                                        try {
                                            await window.electronAPI.easyWorship.openFolder(destinationPath);
                                        } catch (error) {
                                            console.error('Failed to open folder:', error);
                                        }
                                    }}
                                >
                                    Open Folder
                                </ModalActionButton>
                                <ModalActionButton
                                    type="button"
                                    tone="primary"
                                    darkMode={darkMode}
                                    onClick={handleClose}
                                >
                                    Done
                                </ModalActionButton>
                            </>
                        ) : currentStep !== STEPS.PROGRESS ? (
                            <>
                                <ModalActionButton
                                    type="button"
                                    tone="secondary"
                                    darkMode={darkMode}
                                    onClick={handleClose}
                                >
                                    Cancel
                                </ModalActionButton>
                                <ModalActionButton
                                    type="button"
                                    tone="primary"
                                    darkMode={darkMode}
                                    onClick={handleNext}
                                    disabled={
                                        (currentStep === STEPS.INTRO && isValid !== true) ||
                                        (currentStep === STEPS.SELECT_SONGS && selectedSongs.size === 0) ||
                                        (currentStep === STEPS.DESTINATION && !destinationPath.trim())
                                    }
                                    className="gap-1.5"
                                >
                                    {currentStep === STEPS.DESTINATION ? 'Start Import' : 'Next'}
                                    <ChevronRight className="w-4 h-4" />
                                </ModalActionButton>
                            </>
                        ) : null}
                    </div>
                </ModalFooter>
            </div>
        </div>
    );
}
