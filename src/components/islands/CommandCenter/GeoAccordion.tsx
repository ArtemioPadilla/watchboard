import { useState, useMemo, useCallback, useEffect, useRef, memo, createContext, useContext } from 'react';
import type { CSSProperties } from 'react';
import { buildGeoTree, type GeoNode } from '../../../lib/geo-utils';
import { relativeTime } from '../../../lib/event-utils';
import { useLocale } from '../../../i18n/useLocale';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import { t, trackerHref, type Locale, type TranslationKey } from '../../../i18n/translations';
import { isNewTabClick } from '../../../lib/link-click';
import { scrollWithin } from '../../../lib/scroll-within';
import { TOPIC_FALLBACK_COLOR } from '../../../lib/home-globe-colors';

/** Draws the chosen topic in place of its row, wherever in the tree it is. */
const CardContext = createContext<((tracker: TrackerCardData) => React.ReactNode) | undefined>(undefined);

/** A region or country in the page's language; a state keeps the name its data gives. */
function placeName(node: GeoNode, locale: Locale): string {
  if (node.level === 'region') {
    const key = `region.${node.id}` as TranslationKey;
    const name = t(key, locale);
    return name === key ? node.label : name;
  }
  if (node.level === 'country' && /^[A-Z]{2}$/.test(node.id) && locale !== 'en') {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(node.id) ?? node.label;
  }
  return node.label;
}

// ── Props ──

interface Props {
  trackers: TrackerCardData[];
  basePath: string;
  activeTracker: string | null;
  onSelectTracker: (slug: string | null) => void;
  onHoverTracker: (slug: string | null) => void;
  // Controlled expansion (optional — falls back to internal state when absent)
  expandedKeys?: Set<string>;
  onExpandedKeysChange?: (keys: Set<string>) => void;
  // Geo interaction callbacks
  onHoverGeoNode?: (nodeId: string, level: GeoNode['level']) => void;
  onLeaveGeoNode?: () => void;
  // Click on a geo node header (not a tracker leaf)
  onClickGeoNode?: (nodeId: string, level: GeoNode['level']) => void;
  // Highlight path from globe click
  activeGeoPath?: string[] | null;
  /** The card of the chosen topic (TopicCard). */
  renderCard?: (tracker: TrackerCardData) => React.ReactNode;
}

// ── TrackerLeaf ──

const TrackerLeaf = memo(function TrackerLeaf({
  tracker,
  basePath,
  isActive,
  onSelect,
  onHover,
}: {
  tracker: TrackerCardData;
  basePath: string;
  isActive: boolean;
  onSelect: (slug: string | null) => void;
  onHover: (slug: string | null) => void;
}) {
  const locale = useLocale();
  const color = tracker.color || TOPIC_FALLBACK_COLOR;
  const renderCard = useContext(CardContext);
  if (isActive && renderCard) return renderCard(tracker);

  // A real link to the dashboard (audit 2026-12-19): a plain click selects
  // the tracker on the globe, a new-tab click or a crawler follows the link.
  const href = trackerHref(basePath, tracker.slug, locale);
  return (
    <a
      href={href}
      style={{
        ...S.leaf,
        borderLeftColor: isActive ? color : `${color}55`,
        background: isActive ? 'var(--fill-hover)' : 'transparent',
      }}
      onClick={(e) => {
        if (isNewTabClick(e)) return;
        e.preventDefault();
        onSelect(isActive ? null : tracker.slug);
      }}
      onDoubleClick={() => { window.location.href = href; }}
      onMouseEnter={() => onHover(tracker.slug)}
      onMouseLeave={() => onHover(null)}
      title={tracker.name}
      data-tracker-slug={tracker.slug}
      className="cc-geo-leaf"
    >
      <div style={S.leafLeft}>
        {tracker.icon && <span style={S.leafIcon}>{tracker.icon}</span>}
        <span style={{ ...S.leafName, fontWeight: isActive ? 600 : 400, color: 'var(--text-primary)' }}>
          {tracker.shortName}
        </span>
      </div>
      <span style={S.leafAge}>
        {relativeTime(tracker.lastUpdated, locale)}
      </span>
    </a>
  );
});

// ── SecondarySection ──

const SecondarySection = memo(function SecondarySection({
  trackers,
  basePath,
  activeTracker,
  onSelect,
  onHover,
}: {
  trackers: TrackerCardData[];
  basePath: string;
  activeTracker: string | null;
  onSelect: (slug: string | null) => void;
  onHover: (slug: string | null) => void;
}) {
  const locale = useLocale();
  if (trackers.length === 0) return null;

  // The card opens once, where the topic belongs; here its row is only marked.
  return (
    <CardContext.Provider value={undefined}>
    <div style={S.secondarySection}>
      <div style={S.secondaryLabel}>{t('geo.alsoCovers', locale)}</div>
      {trackers.map(tracker => (
        <TrackerLeaf
          key={tracker.slug}
          tracker={tracker}
          basePath={basePath}
          isActive={activeTracker === tracker.slug}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
    </div>
    </CardContext.Provider>
  );
});

// ── RegionNode ──

const RegionNode = memo(function RegionNode({
  node,
  depth,
  expandedKeys,
  onToggle,
  basePath,
  activeTracker,
  onSelect,
  onHover,
  onHoverGeoNode,
  onLeaveGeoNode,
  onClickGeoNode,
  activeGeoPath,
  scrollTargetKey,
}: {
  node: GeoNode;
  depth: number;
  expandedKeys: Set<string>;
  onToggle: (key: string) => void;
  basePath: string;
  activeTracker: string | null;
  onSelect: (slug: string | null) => void;
  onHover: (slug: string | null) => void;
  onHoverGeoNode?: (nodeId: string, level: GeoNode['level']) => void;
  onLeaveGeoNode?: () => void;
  onClickGeoNode?: (nodeId: string, level: GeoNode['level']) => void;
  activeGeoPath?: string[] | null;
  scrollTargetKey?: string | null;
}) {
  const locale = useLocale();
  const nodeKey = `${depth}-${node.id}`;
  const isExpanded = expandedKeys.has(nodeKey);
  const headerRef = useRef<HTMLDivElement>(null);

  const chevron = isExpanded ? '▾' : '▸';

  const isActiveNode = activeGeoPath?.includes(node.id) ?? false;

  const hasChildren =
    node.children.length > 0 ||
    node.trackers.length > 0 ||
    node.aggregateTracker !== undefined ||
    node.secondaryTrackers.length > 0;

  const activate = () => {
    if (hasChildren) onToggle(nodeKey);
    onClickGeoNode?.(node.id, node.level);
  };

  // Auto-scroll when this node is the scroll target
  useEffect(() => {
    if (scrollTargetKey === nodeKey && headerRef.current) {
      scrollWithin(headerRef.current);
    }
  }, [scrollTargetKey, nodeKey, expandedKeys]);

  return (
    <div style={{ marginLeft: depth > 0 ? 12 : 0 }}>
      {/* Node header */}
      <div
        ref={headerRef}
        style={{
          ...S.nodeHeader,
          color: node.level === 'region' ? 'var(--text-primary)' : 'var(--text-secondary)',
          borderLeft: isActiveNode ? '2px solid var(--here)' : '2px solid transparent',
          cursor: hasChildren ? 'pointer' : 'default',
        }}
        // Keyboard-operable (A11Y-02): Enter on a country flies the globe
        // and opens its dossier, the same as a click — previously the only
        // ways in were a right-click or a long-press on the globe.
        role="button"
        tabIndex={0}
        aria-expanded={hasChildren ? isExpanded : undefined}
        onClick={activate}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            activate();
          }
        }}
        onFocus={() => onHoverGeoNode?.(node.id, node.level)}
        onBlur={() => onLeaveGeoNode?.()}
        onMouseEnter={() => onHoverGeoNode?.(node.id, node.level)}
        onMouseLeave={() => onLeaveGeoNode?.()}
      >
        <div style={S.nodeHeaderLeft}>
          {hasChildren && (
            <span style={S.chevron}>{chevron}</span>
          )}
          {!hasChildren && <span style={S.chevronPlaceholder} />}
          <span style={S.nodeLabel}>{placeName(node, locale)}</span>
        </div>
        <span style={S.nodeCount}>{node.trackerCount}</span>
      </div>

      {/* Expanded content */}
      {isExpanded && (
        <div>
          {/* Aggregate tracker first */}
          {node.aggregateTracker && (
            <TrackerLeaf
              tracker={node.aggregateTracker}
              basePath={basePath}
              isActive={activeTracker === node.aggregateTracker.slug}
              onSelect={onSelect}
              onHover={onHover}
            />
          )}

          {/* Own trackers */}
          {node.trackers.map(tracker => (
            <TrackerLeaf
              key={tracker.slug}
              tracker={tracker}
              basePath={basePath}
              isActive={activeTracker === tracker.slug}
              onSelect={onSelect}
              onHover={onHover}
            />
          ))}

          {/* Child nodes (recursive) */}
          {node.children.map(child => (
            <RegionNode
              key={child.id}
              node={child}
              depth={depth + 1}
              expandedKeys={expandedKeys}
              onToggle={onToggle}
              basePath={basePath}
              activeTracker={activeTracker}
              onSelect={onSelect}
              onHover={onHover}
              onHoverGeoNode={onHoverGeoNode}
              onLeaveGeoNode={onLeaveGeoNode}
              onClickGeoNode={onClickGeoNode}
              activeGeoPath={activeGeoPath}
              scrollTargetKey={scrollTargetKey}
            />
          ))}

          {/* Secondary trackers */}
          {node.secondaryTrackers.length > 0 && (
            <SecondarySection
              trackers={node.secondaryTrackers}
              basePath={basePath}
              activeTracker={activeTracker}
              onSelect={onSelect}
              onHover={onHover}
            />
          )}
        </div>
      )}
    </div>
  );
});

// ── GeoAccordion (main) ──

const GeoAccordion = memo(function GeoAccordion(props: Props) {
  const {
    trackers,
    basePath,
    activeTracker,
    onSelectTracker,
    onHoverTracker,
    onHoverGeoNode,
    onLeaveGeoNode,
    onClickGeoNode,
    activeGeoPath,
  } = props;

  const locale = useLocale();
  const [internalExpandedKeys, setInternalExpandedKeys] = useState<Set<string>>(new Set());

  // Controlled vs uncontrolled expansion
  const isControlled = props.expandedKeys !== undefined;
  const expandedKeys = isControlled ? props.expandedKeys! : internalExpandedKeys;
  const updateExpandedKeys = useCallback((updater: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    if (isControlled) {
      const next = typeof updater === 'function' ? updater(props.expandedKeys!) : updater;
      props.onExpandedKeysChange?.(next);
    } else {
      setInternalExpandedKeys(prev => typeof updater === 'function' ? updater(prev) : updater);
    }
  }, [isControlled, props.expandedKeys, props.onExpandedKeysChange]);

  const tree = useMemo(() => buildGeoTree(trackers), [trackers]);

  const handleToggle = useCallback((key: string) => {
    updateExpandedKeys((prev: Set<string>) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, [updateExpandedKeys]);

  // Compute scroll target from activeGeoPath
  const scrollTargetRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeGeoPath || activeGeoPath.length === 0) {
      scrollTargetRef.current = null;
      return;
    }
    // The node key for the country level is "1-{ISO_A2}" (depth=1 for country under region)
    scrollTargetRef.current = `1-${activeGeoPath[activeGeoPath.length - 1]}`;
  }, [activeGeoPath]);

  return (
    <CardContext.Provider value={props.renderCard}>
    <div style={S.container}>
      {/* Global trackers */}
      {tree.global.length > 0 && (
        <div style={S.globalSection}>
          <div style={S.globalHeader}>
            <span style={S.globalDot}>◎</span>
            <span>{t('region.global', locale)}</span>
            <span style={S.nodeCount}>{tree.global.length}</span>
          </div>
          {tree.global.map(tracker => (
            <TrackerLeaf
              key={tracker.slug}
              tracker={tracker}
              basePath={basePath}
              isActive={activeTracker === tracker.slug}
              onSelect={onSelectTracker}
              onHover={onHoverTracker}
            />
          ))}
        </div>
      )}

      {/* Region nodes */}
      {tree.children.map(regionNode => (
        <RegionNode
          key={regionNode.id}
          node={regionNode}
          depth={0}
          expandedKeys={expandedKeys}
          onToggle={handleToggle}
          basePath={basePath}
          activeTracker={activeTracker}
          onSelect={onSelectTracker}
          onHover={onHoverTracker}
          onHoverGeoNode={onHoverGeoNode}
          onLeaveGeoNode={onLeaveGeoNode}
          onClickGeoNode={onClickGeoNode}
          activeGeoPath={activeGeoPath}
          scrollTargetKey={scrollTargetRef.current}
        />
      ))}

      {/* Ungrouped trackers */}
      {tree.ungrouped.length > 0 && (
        <div style={S.ungroupedSection}>
          <div style={{ ...S.globalHeader, color: 'var(--text-muted)' }}>
            <span>{t('geo.other', locale)}</span>
            <span style={S.nodeCount}>{tree.ungrouped.length}</span>
          </div>
          {tree.ungrouped.map(tracker => (
            <TrackerLeaf
              key={tracker.slug}
              tracker={tracker}
              basePath={basePath}
              isActive={activeTracker === tracker.slug}
              onSelect={onSelectTracker}
              onHover={onHoverTracker}
            />
          ))}
        </div>
      )}
    </div>
    </CardContext.Provider>
  );
});

export default GeoAccordion;

// ── Styles ──

const S = {
  container: {
    display: 'flex',
    flexDirection: 'column' as const,
    padding: '4px 0',
  } as CSSProperties,

  // Node header (region / country / state)
  nodeHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 32,
    padding: '0 12px 0 8px',
    fontFamily: 'var(--font-text)',
    fontSize: 'var(--size-control)',
    fontWeight: 600,
    userSelect: 'none' as const,
    transition: 'background 0.12s',
  } as CSSProperties,

  nodeHeaderLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    minWidth: 0,
  } as CSSProperties,

  chevron: {
    fontSize: 'var(--size-note)',
    lineHeight: 1,
    flexShrink: 0,
    width: 12,
    textAlign: 'center' as const,
  } as CSSProperties,

  chevronPlaceholder: {
    display: 'inline-block',
    width: 12,
    flexShrink: 0,
  } as CSSProperties,

  nodeLabel: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const,
  } as CSSProperties,

  nodeCount: {
    fontFamily: "var(--font-text)",
    fontSize: '0.75rem',
    color: 'var(--text-secondary)',
    flexShrink: 0,
    marginLeft: 4,
  } as CSSProperties,

  // Tracker leaf row
  leaf: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '5px 12px 5px 20px',
    borderLeft: '2px solid transparent',
    cursor: 'pointer',
    userSelect: 'none' as const,
    textDecoration: 'none',
    color: 'inherit',
  } as CSSProperties,

  leafLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '5px',
    minWidth: 0,
  } as CSSProperties,

  leafIcon: {
    fontSize: 'var(--size-note)',
    lineHeight: 1,
    flexShrink: 0,
  } as CSSProperties,

  leafName: {
    fontFamily: 'var(--font-text)',
    fontSize: 'var(--size-control)',
    whiteSpace: 'nowrap' as const,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  } as CSSProperties,

  leafAge: {
    fontFamily: "var(--font-text)",
    fontSize: '0.75rem',
    color: 'var(--text-secondary)',
    flexShrink: 0,
    marginLeft: 6,
  } as CSSProperties,

  // Global section
  globalSection: {
    borderBottom: '1px solid var(--border)',
    marginBottom: 4,
    paddingBottom: 4,
  } as CSSProperties,

  globalHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '6px 12px 4px 8px',
    fontFamily: "var(--font-text)",
    fontSize: '0.75rem',
    fontWeight: 600,
    color: 'var(--text-secondary)',
  } as CSSProperties,

  globalDot: {
    fontSize: 'var(--size-note)',
    lineHeight: 1,
  } as CSSProperties,

  // Ungrouped section
  ungroupedSection: {
    borderTop: '1px solid var(--border)',
    marginTop: 4,
    paddingTop: 4,
  } as CSSProperties,

  // Secondary "Also covers:" section
  secondarySection: {
    margin: '2px 8px 4px 20px',
    border: '1px dashed var(--border)',
    borderRadius: 4,
    padding: '4px 0',
    background: 'var(--bg-card)',
  } as CSSProperties,

  secondaryLabel: {
    fontFamily: "var(--font-text)",
    fontSize: '0.75rem',
    color: 'var(--text-secondary)',
    padding: '0 8px 3px',
  } as CSSProperties,
};
