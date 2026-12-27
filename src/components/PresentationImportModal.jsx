import React, { useState, useEffect, useCallback, useRef } from 'react';
import { FolderOpen, Search, CheckCircle2, AlertCircle, Loader2, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { REQUEST_MODAL_CLOSE_EVENT } from '@/constants/modalEvents';
import { ModalActionButton, ModalFooter } from '@/components/modal/modalActions';
import { readPersistentStorageItem, writePersistentStorageItem } from '@/utils/persistentStorage';

const STEPS = {
  INTRO: 0,
  SELECT_FILES: 1,
  DESTINATION: 2,
  PROGRESS: 3,
  COMPLETE: 4,
};
const LAST_PRESENTATION_FOLDER_STORAGE_KEY = 'lyricdisplay_presentation_import_last_folder';

export default function PresentationImportModal({ isOpen, onClose, darkMode }) {
  const dialogRef = useRef(null);
  const [currentStep, setCurrentStep] = useState(STEPS.INTRO);
  const [isVisible, setIsVisible] = useState(isOpen);
  const [isMounted, setIsMounted] = useState(false);

  const [folderPath, setFolderPath] = useState('');
  const [isValidating, setIsValidating] = useState(false);
  const [isValid, setIsValid] = useState(null);
  const [validationError, setValidationError] = useState('');

  const [discoveredPresentations, setDiscoveredPresentations] = useState([]);
  const [selectedPresentations, setSelectedPresentations] = useState(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('title');

  const [destinationPath, setDestinationPath] = useState('');
  const [duplicateHandling, setDuplicateHandling] = useState('skip');

  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [currentImportingFile, setCurrentImportingFile] = useState('');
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

  const getStoredFolderPath = useCallback(() => {
    try {
      return readPersistentStorageItem(LAST_PRESENTATION_FOLDER_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  }, []);

  const persistFolderPath = useCallback((nextPath) => {
    const normalized = String(nextPath || '').trim();
    if (!normalized) {
      return;
    }
    try {
      writePersistentStorageItem(LAST_PRESENTATION_FOLDER_STORAGE_KEY, normalized);
    } catch { }
  }, []);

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
    if (!isOpen || folderPath.trim()) {
      return;
    }
    const storedPath = getStoredFolderPath();
    if (storedPath) {
      setFolderPath(storedPath);
      setIsValid(null);
    }
  }, [isOpen, folderPath, getStoredFolderPath]);

  useEffect(() => {
    if (isOpen && !destinationPath && window?.electronAPI?.presentation?.getUserHome) {
      window.electronAPI.presentation.getUserHome().then((result) => {
        if (result?.success && (result.documentsPath || result.homedir)) {
          const platform = window.electronAPI.getPlatform();
          const separator = platform === 'win32' ? '\\' : '/';
          const documentsPath = result.documentsPath || `${result.homedir}${separator}Documents`;
          // New imports land in the song library so they are indexed and searchable immediately.
          setDestinationPath(`${documentsPath}${separator}LyricDisplay${separator}Lyrics${separator}Imported from Presentations`);
        }
      }).catch((err) => {
        console.error('Failed to get user home directory:', err);
      });
    }
  }, [isOpen, destinationPath]);

  const validatePath = useCallback(async () => {
    if (!folderPath.trim()) {
      setIsValid(false);
      setValidationError('Please enter a folder path');
      return false;
    }

    setIsValidating(true);
    setValidationError('');

    try {
      const result = await window.electronAPI.presentation.validatePath(folderPath);
      if (result.success) {
        const resolvedPath = result.resolvedPath || folderPath;
        if (result.resolvedPath && result.resolvedPath !== folderPath) {
          setFolderPath(result.resolvedPath);
        }
        persistFolderPath(resolvedPath);

        setIsValid(true);
        setDiscoveredPresentations(result.presentations || []);
        return true;
      }

      setIsValid(false);
      setValidationError(result.error || 'Invalid folder path');
      return false;
    } catch (error) {
      setIsValid(false);
      setValidationError('Failed to validate folder: ' + error.message);
      return false;
    } finally {
      setIsValidating(false);
    }
  }, [folderPath, persistFolderPath]);

  const handleBrowseFolder = async () => {
    try {
      const result = await window.electronAPI.presentation.browseForPath();
      if (result && !result.canceled) {
        setFolderPath(result.path);
        persistFolderPath(result.path);
        setIsValid(null);
      }
    } catch (error) {
      console.error('Failed to browse folder:', error);
    }
  };

  const handleBrowseDestination = async () => {
    try {
      const result = await window.electronAPI.presentation.browseForDestination();
      if (result && !result.canceled) {
        setDestinationPath(result.path);
      }
    } catch (error) {
      console.error('Failed to browse destination:', error);
    }
  };

  const handleNext = async () => {
    if (currentStep === STEPS.INTRO) {
      const valid = await validatePath();
      if (valid && discoveredPresentations.length > 0) {
        setCurrentStep(STEPS.SELECT_FILES);
      }
    } else if (currentStep === STEPS.SELECT_FILES) {
      if (selectedPresentations.size > 0) {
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

  const togglePresentation = (id) => {
    setSelectedPresentations((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const filteredPresentations = React.useMemo(() => {
    let filtered = discoveredPresentations;

    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter((item) =>
        item.title?.toLowerCase().includes(query)
        || item.fileName?.toLowerCase().includes(query)
      );
    }

    const sorted = [...filtered].sort((a, b) => {
      if (sortBy === 'title') {
        return (a.title || '').localeCompare(b.title || '');
      }
      return (a.fileName || '').localeCompare(b.fileName || '');
    });

    return sorted;
  }, [discoveredPresentations, searchQuery, sortBy]);

  const toggleAll = () => {
    if (selectedPresentations.size === filteredPresentations.length) {
      setSelectedPresentations(new Set());
    } else {
      setSelectedPresentations(new Set(filteredPresentations.map((item) => item.id)));
    }
  };

  const performImport = async () => {
    setIsImporting(true);

    const filesToImport = discoveredPresentations.filter((item) => selectedPresentations.has(item.id));
    const results = {
      successful: 0,
      skipped: 0,
      failed: 0,
      errors: []
    };

    for (let i = 0; i < filesToImport.length; i++) {
      const presentation = filesToImport[i];
      setCurrentImportingFile(presentation.fileName || 'Untitled');
      setImportProgress(Math.round(((i + 1) / filesToImport.length) * 100));

      try {
        const result = await window.electronAPI.presentation.importFile({
          presentation,
          destinationPath,
          duplicateHandling
        });

        if (result.success) {
          if (result.skipped) {
            results.skipped += 1;
          } else {
            results.successful += 1;
          }
        } else {
          results.failed += 1;
          results.errors.push({ title: presentation.fileName, error: result.error });
        }
      } catch (error) {
        results.failed += 1;
        results.errors.push({ title: presentation.fileName, error: error.message });
      }

      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    setImportResults(results);
    setIsImporting(false);
    setCurrentStep(STEPS.COMPLETE);
  };

  const resetModal = () => {
    setCurrentStep(STEPS.INTRO);
    setIsValid(null);
    setValidationError('');
    setDiscoveredPresentations([]);
    setSelectedPresentations(new Set());
    setSearchQuery('');
    setImportProgress(0);
    setCurrentImportingFile('');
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

  if (!isVisible) {
    return null;
  }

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
      aria-labelledby="presentation-import-title"
      data-modal-root="true"
      tabIndex={-1}
    >
      <div
        className={cn(
          'absolute inset-0 bg-black/50 transition-opacity duration-200',
          isMounted ? 'opacity-100' : 'opacity-0'
        )}
        onClick={currentStep !== STEPS.PROGRESS ? handleClose : undefined}
      />

      <div
        className={cn(
          'relative w-full max-w-[clamp(48rem,42vw,56rem)] overflow-hidden rounded-xl border shadow-2xl flex flex-col',
          'h-[min(clamp(38rem,78vh,52rem),calc(100vh-6rem))]',
          'transform transition-all duration-200',
          isMounted ? 'opacity-100 scale-100' : 'opacity-0 scale-[0.97]',
          darkMode ? 'bg-[#1c1c1f] text-gray-50 border-white/10' : 'bg-white text-gray-900 border-black/10'
        )}
      >
        <div className={cn('border-b px-6 py-5 shrink-0', darkMode ? 'border-white/[0.07]' : 'border-black/[0.07]')}>
          <div className="flex items-center gap-3 mb-3">
            <div>
              <h2 id="presentation-import-title" className="text-base font-semibold leading-6">Import Lyrics from PowerPoint</h2>
              <p className={cn('mt-0.5 text-[13px]', darkMode ? 'text-gray-400' : 'text-gray-500')}>
                Step {currentStep + 1} of 5
              </p>
            </div>
          </div>

          <div className="flex gap-1">
            {[0, 1, 2, 3, 4].map((step) => (
              <div
                key={step}
                className={cn(
                  'h-1 flex-1 rounded-full transition-colors',
                  step <= currentStep ? 'bg-blue-500' : darkMode ? 'bg-gray-700' : 'bg-gray-200'
                )}
              />
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {currentStep === STEPS.INTRO && (
            <div className="space-y-6">
              <div>
                <h3 className="text-lg font-semibold mb-2">Choose PowerPoint Source Folder</h3>
                <p className={cn('text-sm', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                  Select a folder containing PowerPoint `.pptx` presentation files.
                </p>
              </div>

              <div>
                <label className={cn('block text-sm font-medium mb-2', darkMode ? 'text-gray-300' : 'text-gray-700')}>
                  Presentation Folder
                </label>
                <div className="flex gap-2">
                  <Input
                    value={folderPath}
                    onChange={(e) => {
                      setFolderPath(e.target.value);
                      setIsValid(null);
                    }}
                    placeholder="Enter path to folder containing .pptx files"
                    className={cn(
                      'flex-1',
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
                    {isValidating ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Verify'}
                  </Button>
                </div>

                {isValid === true && (
                  <p className="text-xs text-green-600 dark:text-green-400 mt-2 flex items-center gap-1">
                    <CheckCircle2 className="w-4 h-4" />
                    Found {discoveredPresentations.length} presentation file{discoveredPresentations.length !== 1 ? 's' : ''}
                  </p>
                )}

                {isValid === false && validationError && (
                  <p className="text-xs text-red-600 dark:text-red-400 mt-2 flex items-center gap-1">
                    <AlertCircle className="w-4 h-4" />
                    {validationError}
                  </p>
                )}
              </div>

              {isValid === true && discoveredPresentations.length === 0 && (
                <div className={cn(
                  'p-4 rounded-lg',
                  darkMode ? 'bg-yellow-500/10 border border-yellow-500/20' : 'bg-yellow-50 border border-yellow-100'
                )}>
                  <p className={cn('text-xs', darkMode ? 'text-yellow-300' : 'text-yellow-700')}>
                    Folder is valid, but no `.pptx` files were found.
                  </p>
                </div>
              )}
            </div>
          )}

          {currentStep === STEPS.SELECT_FILES && (
            <div className="space-y-4">
              <div>
                <h3 className="text-lg font-semibold mb-2">Select Presentations to Import</h3>
                <p className={cn('text-xs', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                  Choose one or more presentation files to convert into LyricDisplay Songs (.ldsong). Each PowerPoint slide becomes one lyric slide.
                </p>
              </div>

              <div className="flex gap-3">
                <div className="flex-1 relative">
                  <Search className={cn(
                    'absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4',
                    darkMode ? 'text-gray-500' : 'text-gray-400'
                  )} />
                  <Input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search files by title or filename..."
                    className={cn('pl-10', darkMode ? 'bg-gray-800 border-gray-700' : '')}
                  />
                </div>
                <Select value={sortBy} onValueChange={setSortBy}>
                  <SelectTrigger className={cn('w-40', selectTriggerClass)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className={selectContentClass}>
                    <SelectItem value="title">Sort by Title</SelectItem>
                    <SelectItem value="filename">Sort by Filename</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox
                    checked={selectedPresentations.size === filteredPresentations.length && filteredPresentations.length > 0}
                    onCheckedChange={toggleAll}
                  />
                  <span className="text-sm font-medium">
                    Select All ({selectedPresentations.size} of {filteredPresentations.length} selected)
                  </span>
                </label>
              </div>

              <div className={cn('border rounded-lg max-h-96 overflow-y-auto', darkMode ? 'border-gray-700' : 'border-gray-200')}>
                {filteredPresentations.length === 0 ? (
                  <div className="p-8 text-center text-sm text-gray-500">
                    {searchQuery ? 'No files match your search' : 'No presentation files found'}
                  </div>
                ) : (
                  <div className="divide-y divide-gray-200 dark:divide-gray-700">
                    {filteredPresentations.map((item) => (
                      <label
                        key={item.id}
                        className={cn(
                          'flex items-center gap-3 p-3 cursor-pointer transition-colors',
                          darkMode ? 'hover:bg-gray-800/50' : 'hover:bg-gray-50'
                        )}
                      >
                        <Checkbox
                          checked={selectedPresentations.has(item.id)}
                          onCheckedChange={() => togglePresentation(item.id)}
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">{item.title || 'Untitled'}</p>
                          <p className={cn('text-xs truncate', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                            {item.fileName}
                          </p>
                        </div>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {currentStep === STEPS.DESTINATION && (
            <div className="space-y-6">
              <div>
                <h3 className="text-lg font-semibold mb-2">Choose Destination</h3>
                <p className={cn('text-sm', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                  Select where to save the converted songs.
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
                      placeholder="Select folder to save imported lyrics"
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

                {destinationPath && selectedPresentations.size > 0 && (
                  <div className={cn(
                    'p-4 rounded-lg',
                    darkMode ? 'bg-gray-800 border border-gray-700' : 'bg-gray-50 border border-gray-200'
                  )}>
                    <p className="text-sm">
                      <span className="font-medium">Ready to import:</span> {selectedPresentations.size} presentation file{selectedPresentations.size !== 1 ? 's' : ''}
                    </p>
                    <p className={cn('text-sm mt-1', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                      Files will be saved to: {destinationPath}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {currentStep === STEPS.PROGRESS && (
            <div className="space-y-6 py-8">
              <div className="text-center">
                <Loader2 className="w-12 h-12 mx-auto mb-4 animate-spin text-blue-500" />
                <h3 className="text-lg font-semibold mb-2">Importing Presentations...</h3>
                <p className={cn('text-sm', darkMode ? 'text-gray-400' : 'text-gray-600')}>
                  Converting: {currentImportingFile}
                </p>
              </div>

              <div className="space-y-2">
                <Progress value={importProgress} className="h-2" />
                <p className="text-sm text-center text-gray-500">{importProgress}% complete</p>
              </div>

              <div className={cn('p-4 rounded-lg text-sm', darkMode ? 'bg-gray-800' : 'bg-gray-50')}>
                <p className={cn(darkMode ? 'text-gray-400' : 'text-gray-600')}>
                  Please wait while we convert your presentations. This may take a few moments...
                </p>
              </div>
            </div>
          )}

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
                  {importResults.failed === 0 ? <CheckCircle2 className="w-8 h-8" /> : <AlertCircle className="w-8 h-8" />}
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
                    ? 'Your converted presentation lyrics are ready to use in LyricDisplay.'
                    : availableImportCount > 0
                      ? 'Some presentation lyrics are ready, but one or more imports failed. Review the errors below.'
                      : 'No presentation lyrics were imported. Review the errors below and try again.'}
                </p>
              </div>

              <div className={cn('grid grid-cols-3 gap-4 p-4 rounded-lg', darkMode ? 'bg-gray-800' : 'bg-gray-50')}>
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

              {importResults.errors.length > 0 && (
                <div>
                  <h4 className="text-sm font-medium mb-2">Failed Imports:</h4>
                  <div className={cn('max-h-40 overflow-y-auto rounded-lg border', darkMode ? 'border-gray-700' : 'border-gray-200')}>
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

              <div className={cn(
                'p-4 rounded-lg',
                darkMode ? 'bg-blue-500/10 border border-blue-500/20' : 'bg-blue-50 border border-blue-100'
              )}>
                <h4 className={cn('text-sm font-medium mb-2', darkMode ? 'text-blue-300' : 'text-blue-700')}>
                  {availableImportCount > 0 ? 'Next Steps' : 'Try Again'}
                </h4>
                {availableImportCount > 0 ? (
                  <ul className={cn('text-xs space-y-1', darkMode ? 'text-blue-300/80' : 'text-blue-600')}>
                    <li>• Open File → Load Lyrics and search by presentation title; the destination is indexed automatically</li>
                    <li>• If the folder is not listed there, use Add folders to index it manually</li>
                    <li>• Review the extracted text before presenting; complex slide layouts may need cleanup</li>
                    <li>• Use "Open Folder" below to view or manage the generated .ldsong files</li>
                    {importResults.failed > 0 && (
                      <li>• Retry failed presentations after resolving the errors shown above</li>
                    )}
                  </ul>
                ) : (
                  <ul className={cn('text-xs space-y-1', darkMode ? 'text-blue-300/80' : 'text-blue-600')}>
                    <li>• Review each failed import above for the specific conversion error</li>
                    <li>• Confirm the source is a readable .pptx file with slide text, then run the import again</li>
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>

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
                      await window.electronAPI.presentation.openFolder(destinationPath);
                    } catch (error) {
                      console.error('Failed to open folder:', error);
                    }
                  }}
                >
                  Open Folder
                </ModalActionButton>
                <ModalActionButton type="button" tone="primary" darkMode={darkMode} onClick={handleClose}>Done</ModalActionButton>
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
                    (currentStep === STEPS.SELECT_FILES && selectedPresentations.size === 0) ||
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
