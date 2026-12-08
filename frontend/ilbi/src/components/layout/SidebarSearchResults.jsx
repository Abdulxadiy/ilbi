import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Loader2, Package, Receipt, SearchX, User } from 'lucide-react';
import { placeTarget, placeTrail } from '../../utils/platformSearch';
import { recordTarget } from '../../hooks/usePlatformSearch';

const RECORD_TYPES = {
  product: [Package, 'Tovar'],
  customer: [User, 'Mijoz'],
  sale: [Receipt, 'Chek'],
};

/**
 * What the side menu's search finds besides the sections: places inside the platform (cards,
 * tabs, settings, actions) and the shop's records. Every row is a link; the page it opens
 * scrolls to the card and lights it up.
 */
export default function SidebarSearchResults({ places, records, iconOf, onOpen, hasSections }) {
  const recordRows = records.results.slice(0, 9);
  const nothing = !hasSections && !places.length && !recordRows.length && !records.searching;
  return (
    <>
      {places.length > 0 && (
        <div className="nav-section nav-section-places" data-testid="search-places">
          <span className="search-group-label">Platforma ichida</span>
          <div className="nav-section-items">
            {places.map(place => {
              const Icon = iconOf(place.section || place.to) || ArrowUpRight;
              const { url, state } = placeTarget(place);
              const trail = placeTrail(place);
              return (
                <Link key={place.id} to={url} state={state} className="item search-hit" data-place={place.id}
                  title={trail ? `${place.title} — ${trail}` : place.title} onClick={onOpen}>
                  <div className="icon-wrapper"><Icon size={17} /></div>
                  <span className="search-hit-text">
                    <strong>{place.title}</strong>
                    {trail && <small>{trail}</small>}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      )}
      {recordRows.length > 0 && (
        <div className="nav-section nav-section-records" data-testid="search-records">
          <span className="search-group-label">Yozuvlar</span>
          <div className="nav-section-items">
            {recordRows.map(row => {
              const [Icon, label] = RECORD_TYPES[row.type] || [ArrowUpRight, 'Yozuv'];
              return (
                <Link key={`${row.type}-${row.id}`} to={recordTarget(row)} className="item search-hit" onClick={onOpen}>
                  <div className="icon-wrapper"><Icon size={17} /></div>
                  <span className="search-hit-text">
                    <strong>{row.title}</strong>
                    <small>{label}{row.subtitle ? ` · ${row.subtitle}` : ''}</small>
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      )}
      {records.searching && (
        <p className="search-status" role="status"><Loader2 size={14} className="workspace-search-spinner" /> Yozuvlar qidirilmoqda…</p>
      )}
      {records.error && <p className="search-status search-status-error" role="alert">{records.error}</p>}
      {nothing && (
        <p className="search-status" role="status"><SearchX size={15} /> Hech narsa topilmadi</p>
      )}
    </>
  );
}
