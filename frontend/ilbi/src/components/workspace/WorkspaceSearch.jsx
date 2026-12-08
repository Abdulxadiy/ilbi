import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, ArrowUpRight, Package, User, Receipt, ArrowRight, X, Loader2, SearchX, Compass } from 'lucide-react';
import Modal from '../common/Modal';
import { useSearchContext, usePlaceResults, useRecordResults, recordTarget } from '../../hooks/usePlatformSearch';
import { normalizeSearchText, placeTarget, placeTrail, scorePlace } from '../../utils/platformSearch';

const types = {
  product: [Package, 'Tovarlar', 'type-product'],
  customer: [User, 'Mijozlar', 'type-customer'],
  sale: [Receipt, 'Cheklar', 'type-sale'],
  place: [Compass, 'Platforma ichida', 'type-place'],
};

export default function WorkspaceSearch({ onClose, navItems }) {
  const navigate = useNavigate();
  const searchContext = useSearchContext();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const clean = query.trim();

  // The shop's records first (as before), then the cards, tabs and settings inside the
  // platform, then the sections. The administrator gets the last two.
  const records = useRecordResults(query);
  const current = records.settled ? records : null;
  const isSearching = records.searching;
  const places = usePlaceResults(normalizeSearchText(clean).length >= 2 ? clean : '', searchContext, 10).map(place => ({
    type: 'place', id: place.id, title: place.title, subtitle: placeTrail(place), target: placeTarget(place),
    icon: navItems.find(item => item.to === (place.section || place.to))?.icon,
  }));
  const pages = navItems.filter(item => !clean
    || scorePlace(clean, { title: item.label, keywords: item.keywords }) > 0
    || [item.label, item.keywords].join(' ').toLocaleLowerCase().includes(clean.toLocaleLowerCase())).map(item => ({
    type: 'page', title: item.label, url: item.to, icon: item.icon,
  }));
  const rows = [...records.results, ...places, ...pages];

  useEffect(() => {
    document.getElementById(`workspace-result-${index}`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  function open(row) {
    if (row.type === 'place') navigate(row.target.url, { state: row.target.state });
    else if (row.type === 'page') navigate(row.url);
    else navigate(recordTarget(row));
    onClose();
  }

  return (
    <Modal isOpen onClose={onClose} title="Umumiy qidiruv" maxWidth={680}>
      <div className="workspace-search-input">
        <Search size={20} className="workspace-search-icon" />
        <input
          autoFocus
          aria-label={searchContext.isAdmin ? 'Bo‘lim, karta yoki sozlama qidirish' : 'Tovar, mijoz, chek yoki sozlama qidirish'}
          placeholder={searchContext.isAdmin ? 'Bo‘lim, karta yoki sozlama…' : 'Tovar, shtrix-kod, mijoz, chek yoki sozlama…'}
          role="combobox"
          aria-expanded="true"
          aria-controls="workspace-search-results"
          aria-activedescendant={rows[index] ? `workspace-result-${index}` : undefined}
          value={query}
          onChange={event => { setQuery(event.target.value); setIndex(0); }}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setIndex(value => Math.max(0, Math.min(rows.length - 1, value + (event.key === 'ArrowDown' ? 1 : -1))));
            }
            if (event.key === 'Enter' && rows[index]) {
              event.preventDefault();
              open(rows[index]);
            }
          }}
        />
        <div className="workspace-search-actions">
          {isSearching && <Loader2 size={16} className="workspace-search-spinner" />}
          {query && (
            <button
              type="button"
              className="workspace-search-clear"
              title="Tozalash"
              aria-label="Qidiruvni tozalash"
              onClick={() => { setQuery(''); setIndex(0); }}
            >
              <X size={15} />
            </button>
          )}
          <kbd>Esc</kbd>
        </div>
      </div>

      {isSearching && (
        <p className="workspace-empty" role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Loader2 size={15} className="workspace-search-spinner" />
          <span>Qidirilmoqda…</span>
        </p>
      )}
      {current?.error && <p className="workspace-error" role="alert">{current.error}</p>}

      <div className="workspace-search-results" id="workspace-search-results" role="listbox" aria-label="Qidiruv natijalari">
        {rows.map((row, rowIndex) => {
          const Icon = row.icon || types[row.type]?.[0] || ArrowUpRight;
          const category = types[row.type]?.[1] || 'Bo‘limlar';
          const typeClass = types[row.type]?.[2] || 'type-page';
          return (
            <button
              key={`${row.type}-${row.id || row.url}`}
              data-place={row.type === 'place' ? row.id : undefined}
              id={`workspace-result-${rowIndex}`}
              type="button"
              role="option"
              aria-selected={index === rowIndex}
              className={`workspace-search-item ${typeClass} ${index === rowIndex ? 'selected' : ''}`}
              onClick={() => open(row)}
              onMouseEnter={() => setIndex(rowIndex)}
            >
              <div className="workspace-search-item-icon">
                <Icon size={18} />
              </div>
              <div className="workspace-search-item-info">
                <strong>{row.title}</strong>
                <small>
                  <span className="workspace-search-category-badge">{category}</span>
                  {row.subtitle ? ` · ${row.subtitle}` : ''}
                </small>
              </div>
              <ArrowRight size={16} className="workspace-search-item-arrow" />
            </button>
          );
        })}
        {!rows.length && (current || !records.enabled) && clean && (
          <div className="workspace-search-empty-state">
            <div className="workspace-search-empty-icon">
              <SearchX size={24} />
            </div>
            <p className="workspace-search-empty-title">Hech narsa topilmadi</p>
            <p className="workspace-search-empty-desc">«{clean}» bo‘yicha hech qanday bo‘lim, sozlama, tovar, mijoz yoki chek topilmadi.</p>
          </div>
        )}
      </div>

      <div className="workspace-keyboard-hint">
        <span><kbd>↑</kbd> <kbd>↓</kbd> Tanlash</span>
        <span><kbd>Enter</kbd> Ochish</span>
        <span><kbd>Esc</kbd> Yopish</span>
      </div>
    </Modal>
  );
}
