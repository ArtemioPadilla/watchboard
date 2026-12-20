// src/components/islands/mobile/MobileHeader.tsx

interface Props {
  operationName: string;
  trackerSlug: string;
  mapMode: '2d' | '3d';
  onToggleMapMode: () => void;
  globeEnabled?: boolean;
  isHistorical?: boolean;
  /** This page in the other language (English ↔ Spanish; language-links.ts). */
  languageLink?: { href: string; locale: string; name: string };
}

export default function MobileHeader({
  operationName,
  trackerSlug,
  mapMode,
  onToggleMapMode,
  globeEnabled,
  isHistorical,
  languageLink,
}: Props) {
  return (
    <header className="mtab-header">
      <div className="mtab-header-left">
        <a className="mtab-home-link" href="/" title="Watchboard Home"><img className="mtab-home-mark" src="/favicon-small.svg" alt="Watchboard" width={22} height={22} /></a>
        {!isHistorical && <span className="mtab-live-dot" />}
        {/* The page's h1 on phones: the desktop h1 is in a hidden layout. */}
        <h1 className="mtab-op-name">{operationName}</h1>
      </div>
      {languageLink && (
        <a className="mtab-lang-link" href={languageLink.href} hrefLang={languageLink.locale} lang={languageLink.locale} title={languageLink.name}>
          {languageLink.locale.toUpperCase()}<span className="sr-only"> {languageLink.name}</span>
        </a>
      )}
      {globeEnabled && (
        <div className="mtab-toggle" role="radiogroup" aria-label="Map mode">
          <button
            className={`mtab-toggle-btn${mapMode === '2d' ? ' active' : ''}`}
            onClick={() => mapMode !== '2d' && onToggleMapMode()}
            role="radio"
            aria-checked={mapMode === '2d'}
          >
            2D
          </button>
          <a
            className={`mtab-toggle-btn${mapMode === '3d' ? ' active' : ''}`}
            href={`/${trackerSlug}/globe/`}
            role="radio"
            aria-checked={mapMode === '3d'}
          >
            3D
          </a>
        </div>
      )}
    </header>
  );
}
