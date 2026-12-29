import React from 'react';
import { Globe, List, ListMusic, RefreshCw, Shield, FolderOpen, FileText, FilePlusCorner, Type, PaintBucket, AlignVerticalSpaceAround, Scissors, Copy, ClipboardPaste, Wand2, Bold, ScreenShare, Search, Timer, Hand, Network, PlugZap, Key, Settings, Film, Music2, SlidersHorizontal, MonitorOff } from 'lucide-react';

const HelpSection = ({ icon: Icon, title, description, darkMode }) => (
    <div className={`grid grid-cols-[minmax(9rem,13rem)_1fr] gap-x-6 border-t py-3.5 first:border-t-0 first:pt-0 ${darkMode ? 'border-white/[0.07]' : 'border-black/[0.07]'}`}>
        <div className="flex items-start gap-2.5">
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${darkMode ? 'text-gray-500' : 'text-gray-400'}`} aria-hidden="true" />
            <h4 className={`text-sm font-medium leading-5 ${darkMode ? 'text-gray-100' : 'text-gray-900'}`}>
                {title}
            </h4>
        </div>
        <p className={`text-[13px] leading-5 ${darkMode ? 'text-gray-400' : 'text-gray-600'}`}>
            {description}
        </p>
    </div>
);

const HelpTip = ({ label = 'Tip', children, darkMode }) => (
    <div className={`mt-4 rounded-lg border px-4 py-3 text-[13px] leading-5 ${darkMode ? 'border-white/10 bg-white/[0.03] text-gray-300' : 'border-black/10 bg-gray-50 text-gray-600'}`}>
        <span className={`mr-1.5 font-semibold ${darkMode ? 'text-gray-100' : 'text-gray-900'}`}>{label}</span>
        {children}
    </div>
);

export const ControlPanelHelp = ({ darkMode }) => (
    <div>
        <HelpSection
            icon={Globe}
            title="Search Online Lyrics"
            description="Search multiple lyrics databases simultaneously. Find songs from LRCLIB, Lyrics.ovh, and Open Hymnal. Results include synced LRC files when available."
            darkMode={darkMode}
        />

        <HelpSection
            icon={ListMusic}
            title="Setlist Manager"
            description="Build and organize your service setlist. Click songs in the file navigator to pick them, up to your configured limit, then reorder with drag-and-drop and load lyrics instantly during live events. Perfect for planning your worship services."
            darkMode={darkMode}
        />

        <HelpSection
            icon={RefreshCw}
            title="Sync Outputs"
            description="Force a manual synchronization of all output displays. Use this if displays get out of sync or when reconnecting. Sends current lyrics, line selection, and all settings to connected displays."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Shield}
            title="Connection Status"
            description="View your secure JWT authentication status and backend connection health. Click to see detailed diagnostics, refresh tokens, or view the 6-digit join code for mobile controllers."
            darkMode={darkMode}
        />

        <HelpSection
            icon={FolderOpen}
            title="Load Lyrics"
            description="Search your song library (Documents/LyricDisplay/Lyrics, indexed automatically) and any folders you add for LyricDisplay Songs (.ldsong), .txt, .lrc, Markdown, RTF, or DOCX files. LDSONG, TXT, and LRC files support lyric-content search and previews; document formats are converted when loaded."
            darkMode={darkMode}
        />

        <HelpSection
            icon={FilePlusCorner}
            title="Create New Song"
            description="Open the song canvas to compose lyrics from scratch. Includes formatting tools, translation support, line duplication, and cleanup utilities. Save locally or load directly to the control panel."
            darkMode={darkMode}
        />

        <HelpTip label="Tip" darkMode={darkMode}>
            Use Ctrl/Cmd+O to open the file navigator, Ctrl/Cmd+N for new songs, Ctrl/Cmd+P to toggle autoplay, and Ctrl/Cmd+Shift+P for intelligent autoplay (when timestamps are available). The Display Output toggle controls visibility on all connected displays simultaneously.
        </HelpTip>
    </div>
);

export const OutputSettingsHelp = ({ darkMode }) => (
    <div>
        <HelpSection
            icon={AlignVerticalSpaceAround}
            title="Lyrics Position"
            description="Choose where lyrics appear on screen: Upper Third (top), Centre (middle), or Lower Third (bottom). Automatically set to Centre when Full Screen Mode is enabled. Perfect for different presentation styles."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Type}
            title="Font Style & Size"
            description="Select from 10 featured professional fonts as well as your locally installed fonts. Adjust size from 24-300px to ensure perfect readability on any screen or projector."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Bold}
            title="Text Emphasis"
            description="Apply bold, italic, underline, or ALL CAPS styling. Mix and match for maximum impact. Bold and ALL CAPS are particularly effective for large venues and outdoor displays."
            darkMode={darkMode}
        />

        <HelpSection
            icon={PaintBucket}
            title="Font & Shadow Colors"
            description="Choose any color for your lyrics text. Add drop shadows (0-10 opacity) for depth and improved readability over backgrounds. Shadows are especially useful for video overlays."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Type}
            title="Text Border"
            description="Add an outline around text (0-10px thickness) in any color. Essential for ensuring lyrics remain readable over complex backgrounds or when using full screen media."
            darkMode={darkMode}
        />

        <HelpSection
            icon={PaintBucket}
            title="Background Band"
            description="Add a semi-transparent colored band behind lyrics (0-10 opacity). Disabled automatically in Full Screen Mode. Useful for traditional worship presentations and ensuring text contrast."
            darkMode={darkMode}
        />

        <HelpSection
            icon={AlignVerticalSpaceAround}
            title="X & Y Margins"
            description="Fine-tune the exact position of lyrics on screen. Adjust horizontal (X) and vertical (Y) spacing in rem units. Perfect for aligning with your specific presentation layout or avoiding camera overlays."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Wand2}
            title="Transition Style"
            description="Add smooth animations when lyrics change on display. Choose from None (instant), Fade (opacity), Scale (zoom), Slide (vertical motion), or Blur effects. Adjust transition speed from 100-2000ms for the perfect timing."
            darkMode={darkMode}
        />

        <HelpSection
            icon={ScreenShare}
            title="Full Screen Mode"
            description="Expand lyrics to fill the entire display with automatic Centre positioning. Choose between a solid color background or upload custom images/videos (up to 200MB). Ideal for immersive worship experiences and special presentations."
            darkMode={darkMode}
        />

        <HelpTip label="Tip" darkMode={darkMode}>
            Every output tab has independent settings, including Output 1/2 and custom outputs (Output 3-6). Press a number key to switch to that output, 0 for Stage, or + to add an output. Use different outputs for in-house displays, broadcast overlays, and alternate screen layouts.
        </HelpTip>
    </div>
);

export const SongCanvasHelp = ({ darkMode }) => (
    <div>
        <HelpSection
            icon={FileText}
            title="Structured and Classic Editors"
            description="New songs open in the Structured editor, which saves a LyricDisplay Song (.ldsong) with explicit sections, slides, translations, and stage notes, so every computer shows it the same way. The Classic canvas edits free-form text saved as .txt or .lrc. Switch between them with the Structured / Classic control in the header; your lyrics come with you, and LyricDisplay remembers which one you prefer for new songs."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Scissors}
            title="Cut, Copy & Paste"
            description="Standard clipboard operations with automatic formatting. Paste lyrics from any source and they'll be cleaned up automatically: hymnal verse numbers, Refrain and Chorus repeats, chord lines, and SongSelect credits are recognized. The Structured editor also lays the song out into sections and slides. Works with keyboard shortcuts (Ctrl/Cmd+X, C, V) or toolbar buttons."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Wand2}
            title="Auto Cleanup"
            description="Intelligently formats lyrics by removing extra spaces, normalizing line breaks, capitalizing religious terms (Jesus, God, Lord, etc.), and splitting overly long lines. Click the magic wand icon or paste content into the canvas"
            darkMode={darkMode}
        />

        <HelpSection
            icon={Type}
            title="Line Selection & Editing"
            description="Click any line to select it (highlights in blue). Right-click for context menu with options to Copy Line, Add Translation, or Duplicate Line. Selected lines show an inline toolbar for quick actions. You can also use Ctrl/Cmd+L to select the current line."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Bold}
            title="Translation Lines"
            description="Add translation or alternate text below any lyric line by clicking 'Add Translation' or pressing Ctrl/Cmd+T. Translations appear in parentheses () and will display in amber color on output displays."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Copy}
            title="Duplicate Lines"
            description="Quickly repeat a line (like a chorus) by selecting it and choosing 'Duplicate Line' from the context menu or pressing Ctrl/Cmd+D. Creates an empty line followed by an exact copy."
            darkMode={darkMode}
        />

        <HelpSection
            icon={ClipboardPaste}
            title="Context Menu Actions"
            description="Right-click (desktop) or long-press (mobile) to access powerful editing tools. Available actions vary based on whether you have text selected or are targeting a specific line."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Search}
            title="Search & Replace"
            description="Open search inside the canvas with Ctrl/Cmd+F. Use arrow buttons or Shift+Up/Down to move between matches, clear with the X, and close the bar when done. Press Ctrl/Cmd+H to expand replace; Replace or Replace All apply to the current query while focus stays in search."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Timer}
            title="Timestamp Tools"
            description="Add timestamps from the inline toolbar or the right-click menu. Use Standard Timestamp on any line, and Enhanced Timestamp when a line already has a time tag for finer sync. Timestamp actions respect your current cursor/line selection."
            darkMode={darkMode}
        />

        <HelpSection
            icon={MonitorOff}
            title="Stage-only & Line Tools"
            description="Use the monitor toggle to add or remove // on the current line. Marked lines remain visible on Stage but are hidden from normal outputs. The adjacent controls copy, duplicate, delete, or move the current line, and every content change can be undone."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Type}
            title="Selection Casing"
            description="Highlight text, open the casing menu, and apply uppercase, sentence case, lowercase, capitalize each word, or toggle case without losing your selection."
            darkMode={darkMode}
        />

        <HelpSection
            icon={FileText}
            title="Save & Load Options"
            description="Edit the flat file title at the top of the canvas, or let the first lyric line auto-fill it. New lyrics cannot be saved as 'Untitled Lyrics'. Save or Save & Load opens a compact indexed-folder picker; choose 'Save in different folder…' when you need the native Save As dialog."
            darkMode={darkMode}
        />

        <HelpTip label="Keyboard shortcuts" darkMode={darkMode}>
            Ctrl/Cmd+Z or Shift+Z for undo/redo, Ctrl/Cmd+T for translation, Ctrl/Cmd+D for duplicate, Ctrl/Cmd+L to select line, Ctrl/Cmd+F to search, Ctrl/Cmd+H to expand replace, Shift+Up/Down to cycle search results. Mobile controllers can submit drafts for desktop approval.
        </HelpTip>
    </div>
);

export const LyricVideoStudioHelp = ({ darkMode }) => (
    <div>
        <HelpSection
            icon={FileText}
            title="Use Timestamped LRC Files"
            description="Import an .lrc file with timestamps before exporting. Untimed or plain text lyrics can be previewed visually, but MP4 export requires usable timestamps so every rendered frame can resolve the correct line."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Music2}
            title="Attach Local Audio"
            description="Attach MP3, WAV, M4A, or AAC audio from the desktop app. Browser-only audio can be previewed, but production MP4 export needs a desktop file path so FFmpeg can mux the selected audio."
            darkMode={darkMode}
        />

        <HelpSection
            icon={SlidersHorizontal}
            title="Review Sync Before Export"
            description="Use the transport, timeline, and global offset control to verify timing end to end. The export uses the same offset, no-lyric behavior, clear-after timing, and selected visual source shown in the preview."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Film}
            title="MP4 Export Requirements"
            description="The desktop app renders hidden frames and encodes them with FFmpeg. Set FFMPEG_PATH when using a custom FFmpeg binary, bundle FFmpeg with the app resources, or install FFmpeg so it is available on PATH."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Shield}
            title="Local Files and Rights"
            description="LyricDisplay does not provide the song audio or lyric file for this workflow. Export only content you supplied locally and have the right to use, publish, or distribute."
            darkMode={darkMode}
        />

        <HelpTip label="Tip" darkMode={darkMode}>
            Do a short test export first after changing FPS, resolution, offset, or FFmpeg setup. It catches missing audio paths, unavailable FFmpeg binaries, and sync mistakes before a long render.
        </HelpTip>
    </div>
);

export const StageDisplayHelp = ({ darkMode }) => (
    <div>
        <HelpSection
            icon={ScreenShare}
            title="Stage Display Overview"
            description="The Stage Display is designed for performers, worship leaders, and musicians on stage. You can show the current lyric line alongside optional upcoming and previous lines, helping performers stay ahead and never miss a cue."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Type}
            title="Live, Next & Previous Lines"
            description="With Auto-fit to screen on, lyrics grow to fill the display and wrap between words; font sizes then set how large each line is next to the others. Turn it off for fixed sizes. Customize font size, color, alignment, and emphasis (bold, italic, underline, ALL CAPS) independently for each line type. Toggle Next and Previous lines separately; when either is off, its settings are disabled and the current line uses the extra space."
            darkMode={darkMode}
        />

        <HelpSection
            icon={PaintBucket}
            title="Arrow Indicator"
            description="Enable an optional arrow before the upcoming line to draw attention. Customize the arrow color to match your stage lighting or branding. Perfect for helping performers quickly identify what's coming next."
            darkMode={darkMode}
        />

        <HelpSection
            icon={List}
            title="Song Information Bar"
            description="The top bar displays the current song name and upcoming song from your setlist. Adjust font sizes and colors independently for each. Helps performers prepare for transitions between songs during live services."
            darkMode={darkMode}
        />

        <HelpSection
            icon={ScreenShare}
            title="Bottom Bar & Time Display"
            description="Show the current real-world time in the bottom bar. Adjust text size and color to match your stage aesthetic. Essential for keeping track of service timing and ensuring you stay on schedule."
            darkMode={darkMode}
        />

        <HelpSection
            icon={RefreshCw}
            title="Countdown Timer"
            description="Set a countdown timer (in minutes) that displays in the bottom bar. Start, pause, resume, or stop the timer as needed. Perfect for timed segments, prayer moments, or managing service flow. Timer syncs across all stage displays."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Globe}
            title="Custom Messages"
            description="Add custom messages that scroll in the bottom bar (e.g., 'Welcome to Service', 'Offering Time', 'Altar Call'). Set scroll speed (1000-10000ms) and add/remove messages as needed. Great for communicating with the worship team during service."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Wand2}
            title="Transition Animations"
            description="Choose how lyrics change on stage displays: None (instant), Fade (smooth opacity), or Slide/Wheel (vertical motion). Adjust animation speed (100-1000ms) to match your worship style. Smooth transitions help performers track lyric changes."
            darkMode={darkMode}
        />

        <HelpTip label="Tip" darkMode={darkMode}>
            Use high contrast colors (bright text on dark background) for stage displays to ensure visibility under stage lighting. The Stage Display automatically shows the next song from your setlist, helping your team prepare for smooth transitions.
        </HelpTip>
    </div>
);

export const MobileControllerHelp = ({ darkMode }) => (
    <div>
        <HelpSection
            icon={ScreenShare}
            title="Display Output Switch"
            description="Control the visibility of lyrics on all connected output displays. Toggle ON to show lyrics on Output 1/2, any enabled custom outputs (Output 3-6), and Stage. Toggle OFF to hide lyrics while keeping the connection active."
            darkMode={darkMode}
        />

        <HelpSection
            icon={List}
            title="Control Desktop Lyrics"
            description="Select any lyric line to display it on all connected outputs, or use the large Previous and Next buttons at the bottom of the screen. A Bluetooth presentation clicker paired with your phone or tablet also works (Page Up/Down or arrow keys; B or . blanks the output). LyricDisplay keeps the screen awake where the browser allows it; on a local network address, set your device's auto-lock to Never during the service."
            darkMode={darkMode}
        />

        <HelpSection
            icon={FileText}
            title="Compose & Submit Lyrics"
            description="Create new lyrics on your mobile device using the Compose New Lyrics button. When finished, submit your draft for approval on the desktop control panel. Once approved, lyrics load into both mobile and desktop controllers."
            darkMode={darkMode}
        />

        <HelpSection
            icon={FolderOpen}
            title="Access Setlist Files"
            description="View and load songs from the setlist that was created on the desktop control panel. Tap any song in the setlist to load its lyrics instantly. Perfect for quickly switching between songs during live services."
            darkMode={darkMode}
        />

        <HelpSection
            icon={RefreshCw}
            title="Sync Outputs"
            description="Force a manual synchronization of all output displays with your current mobile state. Use this if displays get out of sync or when reconnecting. Sends current lyrics, line selection, and display toggle state to all connected screens."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Type}
            title="Start Autoplay"
            description="Automatically advance through lyrics at a set interval. Configure autoplay settings including interval timing, loop behavior, skip blank lines, and whether to start from the first line or the selected line. Intelligent autoplay (for timestamped lyrics) follows the same start and skip-blank-lines settings, and re-syncs to any line you select while it is running. Perfect for rehearsals or automated presentations."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Hand}
            title="Select Mode via Long Press"
            description="Long-press any lyric line to enter select mode and reveal the header row with Close, Select All, and a three-dot menu. While in select mode, tapping lines toggles selection instead of sending to output; use the ellipsis to open the context menu for the current selection."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Shield}
            title="Secure Connection"
            description="Connect your mobile controller to the desktop app using a 6-digit join code. Get the join code from the desktop app's connection status indicator. Note that the join code refreshes each time the desktop app restarts."
            darkMode={darkMode}
        />

        <HelpTip label="Tip" darkMode={darkMode}>
            Use the search bar to quickly find specific lyrics within a song, and check the sync status at the top to see when your last action was sent to the desktop.
        </HelpTip>
    </div>
);

export const ObsWebSocketHelp = ({ darkMode }) => (
    <div>
        <HelpSection
            icon={PlugZap}
            title="Enable WebSocket Server"
            description="In OBS Studio, open Tools menu and select WebSocket Server Settings. Toggle the WebSocket server on to enable remote connections from LyricDisplay."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Network}
            title="Check the Port"
            description="The default WebSocket server port is 4455, but if you change it in OBS, make sure it matches the port number entered in the LyricDisplay OBS Source Creator."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Key}
            title="WebSocket Server Password"
            description="If you enable authentication in OBS WebSocket Server Settings, you'll receive a server password. Copy this password and paste it into the Password field in the OBS Source Creator to authenticate the connection."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Settings}
            title="Network Setup Considerations"
            description="If OBS is on the same computer, use Host: 127.0.0.1. For OBS on a different computer in your network, use its IP address (e.g., 192.168.1.x) and select 'Use LAN' for the source base URL."
            darkMode={darkMode}
        />

        <HelpSection
            icon={Globe}
            title="Test Connection"
            description="Once configured, click 'Connect to OBS' in the OBS Source Creator. If successful, you'll see confirmation along with your OBS base canvas resolution. You can then select scenes and create the browser source."
            darkMode={darkMode}
        />

        <HelpTip label="Tip" darkMode={darkMode}>
            If you can't connect, verify that OBS WebSocket Server is enabled, use the correct IP address and port, and check that your firewall allows the connection.
        </HelpTip>
    </div>
);

export default { ControlPanelHelp, OutputSettingsHelp, SongCanvasHelp, LyricVideoStudioHelp, StageDisplayHelp, MobileControllerHelp, ObsWebSocketHelp };
