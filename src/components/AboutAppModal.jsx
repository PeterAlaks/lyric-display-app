import React from 'react';
import { Check, Copy, ExternalLink, RefreshCw, X } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'credits', label: 'Credits' },
  { id: 'legal', label: 'Legal' },
];

const mutedText = (darkMode) => (darkMode ? 'text-gray-400' : 'text-gray-500');
const strongText = (darkMode) => (darkMode ? 'text-gray-100' : 'text-gray-900');
const dividerClass = (darkMode) => (darkMode ? 'divide-white/[0.07] border-white/[0.07]' : 'divide-black/[0.07] border-black/[0.07]');

const Link = ({ href, darkMode, children }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className={cn('font-medium underline-offset-2 hover:underline', darkMode ? 'text-blue-400' : 'text-blue-600')}
  >
    {children}
  </a>
);

const LinkRow = ({ href, label, detail, darkMode }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className={cn(
      'flex items-center gap-3 px-1 py-3 transition-colors',
      darkMode ? 'hover:bg-white/[0.03]' : 'hover:bg-black/[0.02]'
    )}
  >
    <span className={cn('flex-1 text-sm font-medium', strongText(darkMode))}>{label}</span>
    <span className={cn('text-sm', mutedText(darkMode))}>{detail}</span>
    <ExternalLink className={cn('h-3.5 w-3.5 shrink-0', mutedText(darkMode))} aria-hidden="true" />
  </a>
);

const CreditRow = ({ title, darkMode, children }) => (
  <div className="py-3">
    <p className={cn('text-sm font-medium', strongText(darkMode))}>{title}</p>
    <p className={cn('mt-1 text-sm leading-6', mutedText(darkMode))}>{children}</p>
  </div>
);

const LegalBlock = ({ title, darkMode, children }) => (
  <section className="space-y-1">
    <h3 className={cn('text-sm font-semibold', strongText(darkMode))}>{title}</h3>
    <p className={cn('text-sm leading-6', mutedText(darkMode))}>{children}</p>
  </section>
);

function OverviewTab({ darkMode }) {
  return (
    <div className="space-y-5">
      <p className={cn('text-sm leading-6', mutedText(darkMode))}>
        Designed and developed by <span className={cn('font-medium', strongText(darkMode))}>Peter Alakembi</span> and{' '}
        <span className={cn('font-medium', strongText(darkMode))}>David Okaliwe</span>, among other contributors.
        Thank you to every church, studio, and volunteer who has run LyricDisplay through its first year.
      </p>
      <div className={cn('divide-y border-y', dividerClass(darkMode))}>
        <LinkRow href="https://lyricdisplay.app" label="Website" detail="lyricdisplay.app" darkMode={darkMode} />
        <LinkRow href="https://lyricdisplay.app/donate" label="Support development" detail="Donate" darkMode={darkMode} />
        <LinkRow href="https://peteralakembi.design" label="About the author" detail="peteralakembi.design" darkMode={darkMode} />
      </div>
    </div>
  );
}

function CreditsTab({ darkMode }) {
  return (
    <div className={cn('divide-y', dividerClass(darkMode))}>
      <CreditRow title="Butterchurn / MilkDrop" darkMode={darkMode}>
        MilkDrop-compatible visualizations are rendered with{' '}
        <Link href="https://github.com/jberg/butterchurn" darkMode={darkMode}>Butterchurn</Link>{' '}
        and butterchurn-presets by Jordan Berg, distributed under the MIT License.{' '}
        <Link href="https://www.geisswerks.com/about_milkdrop.html" darkMode={darkMode}>MilkDrop</Link>{' '}
        was created by Ryan Geiss. Bundled preset names retain their original creator credits.
      </CreditRow>
      <CreditRow title="Toast sounds" darkMode={darkMode}>
        Bundled toast sounds from Pixabay: success by{' '}
        <Link href="https://pixabay.com/users/universfield-28281460/" darkMode={darkMode}>Universfield</Link>;
        {' '}info, warning, and error by{' '}
        <Link href="https://pixabay.com/users/freesoundeffects-48326557/" darkMode={darkMode}>freesoundeffects</Link>.
      </CreditRow>
      <CreditRow title="Loading screen photography" darkMode={darkMode}>
        Photo by{' '}
        <Link href="https://unsplash.com/@elianna_gill03?utm_source=unsplash&utm_medium=referral&utm_content=creditCopyText" darkMode={darkMode}>
          Elianna Gill
        </Link>{' '}
        on{' '}
        <Link href="https://unsplash.com/?utm_source=unsplash&utm_medium=referral&utm_content=creditCopyText" darkMode={darkMode}>
          Unsplash
        </Link>.
      </CreditRow>
    </div>
  );
}

function LegalTab({ darkMode }) {
  return (
    <div className="space-y-5 py-1">
      <LegalBlock title="Copyright" darkMode={darkMode}>
        &copy; {new Date().getFullYear()} LyricDisplay Technologies. Trademarks reserved.
      </LegalBlock>
      <LegalBlock title="Lyrics providers" darkMode={darkMode}>
        This application integrates optional online lyrics search features. All lyrics, metadata,
        and content obtained through these services remain the property of their respective copyright holders.
        Logos and brand marks of providers are used for identification and attribution only and do not imply
        endorsement or affiliation. This feature is offered &quot;as is&quot; for convenience and educational purposes.
        LyricDisplay and its developers are not affiliated with these content providers.
      </LegalBlock>
      <LegalBlock title="NDI Companion" darkMode={darkMode}>
        The NDI Companion is an optional, separate download that enables LyricDisplay outputs
        to be broadcast as NDI video sources. It is not included with or installed automatically
        alongside the LyricDisplay app. NDI is a registered trademark of Vizrt NDI AB; LyricDisplay
        is not affiliated with or endorsed by Vizrt NDI AB. Learn more at{' '}
        <Link href="https://ndi.video" darkMode={darkMode}>ndi.video</Link>.
      </LegalBlock>
    </div>
  );
}

export function AboutAppModal({ version = '1.0.0', darkMode = false, onClose }) {
  const [activeTab, setActiveTab] = React.useState('overview');
  const [copied, setCopied] = React.useState(false);
  const closeWithAction = (action) => onClose?.({ action });

  React.useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  const copyVersion = async () => {
    try {
      await navigator.clipboard.writeText(`LyricDisplay ${version}`);
      setCopied(true);
    } catch {
      // Clipboard access can be refused; the version stays visible to read.
    }
  };

  return (
    <div className="relative flex min-h-0 flex-col">
      <button
        type="button"
        onClick={() => closeWithAction('close')}
        aria-label="Close"
        className={cn(
          'absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-md transition-colors',
          darkMode ? 'text-gray-400 hover:bg-white/[0.08] hover:text-gray-100' : 'text-gray-500 hover:bg-black/[0.05] hover:text-gray-900'
        )}
      >
        <X className="h-4 w-4" />
      </button>

      <header className="flex flex-col items-center px-10 pb-7 pt-11 text-center">
        <img src="/LyricDisplay-icon.png" alt="" className="h-20 w-20 rounded-[22px] shadow-[0_10px_28px_-8px_rgba(91,76,214,0.55)]" draggable={false} />
        <h2 className={cn('mt-5 text-2xl font-semibold tracking-[-0.02em]', strongText(darkMode))}>LyricDisplay</h2>
        <div className={cn('mt-1.5 flex items-center gap-1.5 text-sm', mutedText(darkMode))}>
          <span className="tabular-nums">Version {version}</span>
          <button
            type="button"
            onClick={copyVersion}
            aria-label={copied ? 'Version copied' : 'Copy version'}
            title={copied ? 'Copied' : 'Copy version'}
            className={cn('rounded p-1 transition-colors', darkMode ? 'hover:bg-white/[0.08] hover:text-gray-200' : 'hover:bg-black/[0.05] hover:text-gray-800')}
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
        </div>
        <p className={cn('mt-0.5 text-[13px] font-medium', darkMode ? 'text-amber-300/90' : 'text-amber-700')}>
          One year of LyricDisplay
        </p>
        <button
          type="button"
          onClick={() => closeWithAction('checkUpdates')}
          className={cn(
            'mt-5 inline-flex h-9 items-center gap-2 rounded-md border px-4 text-sm font-medium transition-colors',
            darkMode
              ? 'border-white/12 bg-white/[0.04] text-gray-100 hover:bg-white/[0.08]'
              : 'border-black/12 bg-white text-gray-800 hover:bg-gray-50'
          )}
        >
          <RefreshCw className="h-4 w-4" />
          Check for Updates
        </button>
      </header>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="flex min-h-0 flex-col">
        <div className="px-10">
          <TabsList
            aria-label="About LyricDisplay"
            indicatorClassName={darkMode ? 'bg-white shadow' : 'bg-black shadow'}
            className={cn('grid h-10 w-full grid-cols-3 gap-1 p-1', darkMode ? 'bg-[#2e2e33] text-gray-300' : 'bg-muted')}
          >
            {TABS.map((tab) => (
              <TabsTrigger
                key={tab.id}
                value={tab.id}
                className={cn('h-full min-w-0 text-sm', darkMode ? 'data-[state=active]:text-gray-900' : 'data-[state=active]:text-white')}
              >
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <div
          className="h-[min(clamp(16rem,36vh,24rem),calc(100dvh-30rem))] min-h-40 overflow-y-auto px-10 pb-8 pt-5"
          style={{ scrollbarGutter: 'stable' }}
        >
          <TabsContent value="overview" className="mt-0"><OverviewTab darkMode={darkMode} /></TabsContent>
          <TabsContent value="credits" className="mt-0"><CreditsTab darkMode={darkMode} /></TabsContent>
          <TabsContent value="legal" className="mt-0"><LegalTab darkMode={darkMode} /></TabsContent>
        </div>
      </Tabs>
    </div>
  );
}

export default AboutAppModal;
