import React from 'react';
import { createPortal } from 'react-dom';
import { SlidersHorizontal } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import useLyricsStore from '../../context/LyricsStore';
import { DockSheet } from '../ObsDock/DockParts';

export default function QuickParserPopover({
  clampGroupSize,
  darkMode,
  handleReloadWithQuickParser,
  quickParserLoading,
  quickParserOpen,
  quickParserSettings,
  reloadingWithParser,
  setQuickParserOpen,
  updateQuickParserSetting,
  presentation = 'popover',
}) {
  // A LyricDisplay Song stores its sections and slides, so parser settings never reshape it.
  const isStructuredSong = useLyricsStore((state) => state.lyricsSource?.fileType === 'ldsong');
  const renderTriggerButton = (triggerProps = {}) => (
    <button
      type="button"
      disabled={quickParserLoading}
      className={`${presentation === 'sheet' ? 'h-8 w-8 rounded-lg' : 'h-9 px-3 rounded-md'} flex items-center justify-center transition-all ${darkMode
        ? 'bg-transparent text-gray-300 hover:bg-blue-500/10 hover:text-blue-300 focus-visible:bg-blue-500/10 focus-visible:text-blue-300'
        : 'bg-transparent text-gray-700 hover:bg-blue-50 hover:text-blue-600 focus-visible:bg-blue-50 focus-visible:text-blue-600'
        } ${quickParserLoading ? 'opacity-60 cursor-wait' : ''}`}
      {...triggerProps}
    >
      <SlidersHorizontal className="h-4.5 w-4.5" />
    </button>
  );

  const controls = (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Auto line grouping</p>
          <p className={`text-xs ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>Group normal consecutive lines automatically</p>
        </div>
        <Switch
          checked={quickParserSettings.enableAutoLineGrouping}
          onCheckedChange={(checked) => updateQuickParserSetting('enableAutoLineGrouping', checked)}
          size="medium"
          variant="control"
        />
      </div>

      {quickParserSettings.enableAutoLineGrouping && (
        <div className="space-y-1.5">
          <label className="text-xs font-medium">Maximum lines per group</label>
          <Input
            type="number"
            min="2"
            max="12"
            value={quickParserSettings.maxLinesPerGroup}
            onChange={(e) => updateQuickParserSetting('maxLinesPerGroup', clampGroupSize(e.target.value))}
            className={darkMode ? 'bg-gray-900 border-gray-700' : ''}
          />
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Translation grouping</p>
          <p className={`text-xs ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>Keep bracketed translation pairs</p>
        </div>
        <Switch
          checked={quickParserSettings.enableTranslationGrouping}
          onCheckedChange={(checked) => updateQuickParserSetting('enableTranslationGrouping', checked)}
          size="medium"
          variant="control"
        />
      </div>
    </div>
  );

  const reloadButton = isStructuredSong ? (
    <p className={`rounded-lg px-3 py-2 text-xs leading-snug ${darkMode ? 'bg-gray-900/70 text-gray-300' : 'bg-gray-100 text-gray-600'}`}>
      This LyricDisplay Song keeps the sections and slides saved in it, so parser settings don&apos;t change it. They apply to text files you load. To change its layout, edit the song.
    </p>
  ) : (
    <button
      type="button"
      onClick={handleReloadWithQuickParser}
      disabled={reloadingWithParser}
      className={`w-full rounded-full py-2 text-sm font-medium transition-colors ${reloadingWithParser
        ? 'bg-gray-400 text-gray-700 cursor-wait'
        : darkMode
          ? 'bg-blue-500 hover:bg-blue-400 text-white'
          : 'bg-black hover:bg-gray-900 text-white'
        }`}
    >
      {reloadingWithParser ? 'Reloading...' : 'Reload Lyrics'}
    </button>
  );

  if (presentation === 'sheet') {
    return (
      <>
        <Tooltip content="Quick parser controls" side="bottom" disabled={quickParserOpen}>
          {renderTriggerButton({ onClick: () => setQuickParserOpen(true) })}
        </Tooltip>
        {quickParserOpen && typeof document !== 'undefined' && createPortal(
          <DockSheet
            title="Line grouping"
            onClose={() => setQuickParserOpen(false)}
            footer={<div className="w-full">{reloadButton}</div>}
          >
            {controls}
          </DockSheet>,
          document.body
        )}
      </>
    );
  }

  return (
    <Popover open={quickParserOpen} onOpenChange={setQuickParserOpen}>
      <Tooltip content="Quick parser controls" side="bottom" disabled={quickParserOpen}>
        <PopoverTrigger asChild>
          {renderTriggerButton()}
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="end"
        side="bottom"
        sideOffset={6}
        className={`w-80 rounded-xl p-5 ${darkMode ? 'bg-gray-800 border-gray-700 text-gray-100' : 'bg-white border-gray-200 text-gray-900'}`}
      >
        <div className="space-y-3">
          {controls}
          <div className="pt-2">
            {reloadButton}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
