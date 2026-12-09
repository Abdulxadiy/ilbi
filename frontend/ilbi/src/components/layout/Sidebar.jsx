import React, { useState, useEffect, useRef, useDeferredValue } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { LogOut, Search, ChevronDown, Sun, Moon, Bell, BellRing, ChevronLeft, ChevronRight, X, Download } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useOwnerRights } from '../../hooks/useOwnerRights';
import { useTenant } from '../../context/TenantContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useTheme } from '../../context/ThemeContext';
import { useConfirm } from '../../context/ConfirmContext';
import { resolveAvatarUrl } from '../../api/client';
import IlbiLogo from '../common/IlbiLogo';
import { NAV_GROUPS } from './navigation';
import WorkspaceSwitch from './WorkspaceSwitch';
import SidebarSearchResults from './SidebarSearchResults';
import { useSearchContext, usePlaceResults, useRecordResults } from '../../hooks/usePlatformSearch';
import { normalizeSearchText, scorePlace } from '../../utils/platformSearch';

// Inside a section the everyday pages come first.
const SECTION_ORDER = ['/sales', '/sales/archive', '/debts', '/shifts', '/sales/promotions', '/sales/bonus', '/b2b'];
const sortSection = (items) => [...items].sort((a, b) => {
  const rank = (item) => (SECTION_ORDER.includes(item.to) ? SECTION_ORDER.indexOf(item.to) : SECTION_ORDER.length);
  return rank(a) - rank(b);
});

export default function Sidebar({
  onOpenNotifications,
  onOpenReminders,
  unreadCount = 0,
  isCollapsed = false,
  onToggleCollapse,
  drawer = false,
  mobileOpen = false,
  onCloseMobile,
}) {
  const { user, isAdmin, logout } = useAuth();
  const { isDeputy, deputy } = useOwnerRights();
  const { activeTenant } = useTenant();
  const { reminders } = useWorkspace();
  const { isDark, toggleTheme } = useTheme();
  const confirm = useConfirm();
  const [filterQuery, setFilterQuery] = useState('');
  const searchInput = useRef(null);
  const navList = useRef(null);
  const [focusSearch, setFocusSearch] = useState(0);

  const handleNavClick = () => {
    if (mobileOpen && onCloseMobile) {
      onCloseMobile();
    }
  };

  const handleLogoutClick = async () => {
    const isConfirmed = await confirm({
      title: 'Tizimdan chiqish',
      message: 'Haqiqatan ham ILBI tizimidan chiqmoqchimisiz?',
      confirmText: 'Chiqish',
      cancelText: 'Bekor qilish',
      type: 'warning',
    });
    if (isConfirmed) {
      if (mobileOpen && onCloseMobile) onCloseMobile();
      logout();
    }
  };

  const searchContext = useSearchContext();
  const allNavItems = searchContext.navItems;
  // "Yuklab olish" bo‘lim emas — u asosiy menyudan chiqarilib, pastki burchakdagi amallar blokiga joylanadi
  const navItems = allNavItems.filter((item) => item.to !== '/download');

  // The search finds sections by name and keyword in any spelling (Cyrillic, o‘/o, x/h), and
  // below them the cards, tabs, settings and actions inside the platform and the shop's records.
  const settledQuery = useDeferredValue(filterQuery);
  const filteredItems = navItems.filter((item) =>
    !filterQuery.trim() ||
    scorePlace(filterQuery, { title: item.label, keywords: item.keywords }) > 0 ||
    [item.label, item.keywords].join(' ').toLowerCase().includes(filterQuery.trim().toLowerCase())
  );
  const places = usePlaceResults(normalizeSearchText(settledQuery).length >= 2 ? settledQuery : '', searchContext, 8);
  const records = useRecordResults(settledQuery);
  const iconOf = (path) => allNavItems.find((item) => item.to === path)?.icon;
  const finishSearch = () => {
    setFilterQuery('');
    handleNavClick();
  };

  // Ctrl+K (⌘K) puts the cursor in the search box; a folded menu opens first.
  useEffect(() => {
    const keydown = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]')) return;
      if (drawer && !mobileOpen) return;
      event.preventDefault();
      if (isCollapsed && !mobileOpen && onToggleCollapse) onToggleCollapse();
      setFocusSearch((value) => value + 1);
    };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [drawer, mobileOpen, isCollapsed, onToggleCollapse]);
  useEffect(() => {
    if (focusSearch) searchInput.current?.focus();
  }, [focusSearch]);

  const resultLinks = () => [...(navList.current?.querySelectorAll('a.item') || [])];
  const handleSearchKeys = (event) => {
    if (event.key === 'Escape' && filterQuery) {
      event.stopPropagation();
      setFilterQuery('');
    } else if (event.key === 'Enter' && filterQuery.trim()) {
      event.preventDefault();
      resultLinks()[0]?.click();
    } else if (event.key === 'ArrowDown' && filterQuery.trim()) {
      event.preventDefault();
      resultLinks()[0]?.focus();
    }
  };
  const handleResultKeys = (event) => {
    if (!filterQuery.trim() || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
    const links = resultLinks();
    const at = links.indexOf(document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' && at === 0) searchInput.current?.focus();
    else links[Math.max(0, Math.min(links.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  // Sections the person folded stay folded on this device. Every link stays in the page,
  // so a folded section only hides its rows.
  const [foldedGroups, setFoldedGroups] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('ilbi_nav_folded') || '[]');
    } catch {
      return [];
    }
  });
  const toggleGroup = (id) => {
    setFoldedGroups((current) => {
      const next = current.includes(id) ? current.filter((g) => g !== id) : [...current, id];
      try { localStorage.setItem('ilbi_nav_folded', JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
  };
  const { pathname } = useLocation();
  const searching = filterQuery.trim() !== '';
  const sections = searching
    ? [{ id: 'search', items: filteredItems }]
    : NAV_GROUPS.map((group) => ({ ...group, items: sortSection(filteredItems.filter((item) => (item.group || 'main') === group.id)) }))
        .filter((group) => group.items.length);

  const roleLabel =
    user?.role === 'owner'
      ? 'Do‘kon egasi'
      : user?.role === 'platform_admin'
      ? 'Administrator'
      : isDeputy
      ? `O‘rinbosar · ${deputy.ownerName} nomidan`
      : 'Kassir / Xodim';

  const displayName = [user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.username || 'Foydalanuvchi';
  const userInitials = displayName
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || 'IN';

  const [avatarError, setAvatarError] = useState(false);

  useEffect(() => {
    setAvatarError(false);
  }, [user?.avatar, user?.avatar_url]);

  const rawAvatar = user?.avatar_url || user?.avatar;
  const avatarUrl = !avatarError ? resolveAvatarUrl(rawAvatar) : null;

  const isEffectiveCollapsed = isCollapsed && !mobileOpen;

  // The opened drawer takes the focus to its close button and keeps the keyboard inside:
  // past its last control Tab returns to the first, and Escape closes it.
  const closeButton = useRef(null);
  useEffect(() => {
    if (mobileOpen) closeButton.current?.focus({ preventScroll: true });
  }, [mobileOpen]);
  const handleDrawerKeys = (event) => {
    if (!mobileOpen) return;
    if (event.key === 'Escape' && onCloseMobile) {
      event.stopPropagation();
      onCloseMobile();
    } else if (event.key === 'Tab') {
      const controls = [...event.currentTarget.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter((node) => node.getClientRects().length > 0);
      const edge = event.shiftKey ? controls[0] : controls[controls.length - 1];
      if (edge && document.activeElement === edge) {
        event.preventDefault();
        (event.shiftKey ? controls[controls.length - 1] : controls[0]).focus();
      }
    }
  };

  return (
    <aside
      className={`sidebar ${isEffectiveCollapsed ? 'collapsed' : 'expanded'} ${mobileOpen ? 'mobile-open' : ''}`}
      role="navigation"
      aria-label="Asosiy menyu"
      inert={drawer && !mobileOpen}
      onKeyDown={handleDrawerKeys}
    >
      {/* Brand Header with Collapse and Mobile Close buttons */}
      {isEffectiveCollapsed ? (
        <div className="sidebar-header-collapsed">
          <NavLink
            to="/dashboard"
            className="sidebar-brand-icon"
            title="ILBI — Boshqaruv & POS Tizimi"
            onClick={handleNavClick}
          >
            <IlbiLogo
              size={32}
              iconOnly={true}
              showText={false}
            />
          </NavLink>

          {onToggleCollapse && (
            <button
              type="button"
              className="sidebar-toggle-btn"
              onClick={onToggleCollapse}
              title="Menyuni kengaytirish"
              aria-label="Menyuni kengaytirish"
            >
              <ChevronRight size={17} />
            </button>
          )}
        </div>
      ) : (
        <div className="sidebar-header-row">
          <NavLink
            to="/dashboard"
            className="sidebar-brand"
            title="ILBI — Boshqaruv & POS Tizimi"
            onClick={handleNavClick}
          >
            <IlbiLogo size={32} />
          </NavLink>

          {/* Mobile Close Button */}
          <button
            ref={closeButton}
            type="button"
            className="sidebar-mobile-close"
            onClick={onCloseMobile}
            aria-label="Menyuni yopish"
          >
            <X size={20} />
          </button>

          {/* Desktop Collapse / Expand Button */}
          {onToggleCollapse && (
            <button
              type="button"
              className="sidebar-toggle-btn"
              onClick={onToggleCollapse}
              title="Menyuni ixchamlashtirish"
              aria-label="Menyuni ixchamlashtirish"
            >
              <ChevronLeft size={17} />
            </button>
          )}
        </div>
      )}

      {/* Profile Header */}
      <NavLink
        to="/profile"
        className="profile"
        style={{ textDecoration: 'none', cursor: 'pointer' }}
        title={`${displayName} (${roleLabel}) — Profilni ko‘rish`}
        onClick={handleNavClick}
      >
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt=""
            onError={() => setAvatarError(true)}
            style={{
              width: 44,
              height: 44,
              borderRadius: '50%',
              objectFit: 'cover',
              border: '2px solid var(--primary)',
              flexShrink: 0,
            }}
          />
        ) : (
          <div className="avatar">{userInitials}</div>
        )}
        <div className="details">
          <p className="name">{displayName}</p>
          <p className="role">{roleLabel}</p>
        </div>
        <ChevronDown size={16} className="chevron" />
      </NavLink>

      {/* Search Input in Sidebar (hidden in compact collapsed mode) */}
      {!isEffectiveCollapsed && (
        <div className="search">
          <input
            ref={searchInput}
            type="search"
            placeholder={isAdmin || !activeTenant ? 'Bo‘lim yoki sozlama…' : 'Bo‘lim, sozlama, tovar…'}
            aria-label="Platforma bo‘ylab qidirish"
            title="Bo‘limlar, kartalar, sozlamalar va yozuvlar (Ctrl + K)"
            autoComplete="off"
            enterKeyHint="go"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            onKeyDown={handleSearchKeys}
          />
          {filterQuery ? (
            <button type="button" className="search-clear" aria-label="Qidiruvni tozalash" onClick={() => { setFilterQuery(''); searchInput.current?.focus(); }}>
              <X size={15} />
            </button>
          ) : <Search size={18} className="search-icon" />}
        </div>
      )}

      {/* Nav List with Capsule Pill Highlighting */}
      <nav ref={navList} onKeyDown={handleResultKeys} className={searching ? 'is-searching' : undefined}>
        {sections.map((section) => {
          // The section of the open page never folds away: the person always sees where they are.
          const holdsActive = section.items.some((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));
          const folded = !searching && section.label && !holdsActive && foldedGroups.includes(section.id);
          return (
            <div key={section.id} className={`nav-section nav-section-${section.id}${folded ? ' is-folded' : ''}`}>
              {section.id === 'search' && section.items.length > 0 && <span className="search-group-label">Bo‘limlar</span>}
              {section.label && (isEffectiveCollapsed ? (
                <span className="nav-section-rule" aria-hidden="true" />
              ) : (
                <button
                  type="button"
                  className="nav-section-label"
                  aria-expanded={!folded}
                  onClick={() => toggleGroup(section.id)}
                >
                  {section.label}
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              ))}
              <div className="nav-section-items" hidden={folded || undefined}>
                {section.items.map((item) => {
                  const Icon = item.icon;

                  if (item.isSupportWidget && !isEffectiveCollapsed) {
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        onClick={searching ? finishSearch : handleNavClick}
                        className={({ isActive }) => `item sidebar-support-widget ${isActive ? 'active' : ''}`}
                        title="Yordam markazi — savolingiz bo‘lsa, yozing"
                      >
                        <div className="icon-wrapper">
                          <Icon size={19} />
                        </div>
                        <p>{item.label}</p>
                        <span className="support-online">
                          <i aria-hidden="true" />
                          Onlayn
                        </span>
                      </NavLink>
                    );
                  }

                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/dashboard' || item.to === '/inventory' || item.to === '/catalog' || item.to === '/sales'}
                      onClick={searching ? finishSearch : handleNavClick}
                      className={({ isActive }) => `item ${isActive ? 'active' : ''}`}
                      title={isEffectiveCollapsed ? item.label : undefined}
                    >
                      <div className="icon-wrapper">
                        <Icon size={19} />
                      </div>
                      <p>{item.label}</p>
                      {item.badge && <span className="badge">{item.badge}</span>}
                    </NavLink>
                  );
        })}
              </div>
            </div>
          );
        })}
        {searching && (
          <SidebarSearchResults
            places={places}
            records={records}
            iconOf={iconOf}
            onOpen={finishSearch}
            hasSections={filteredItems.length > 0}
          />
        )}
      </nav>

      {/* Bottom Action Row (Theme Switcher, Notifications, Logout) */}
      <div className="actions">
        <WorkspaceSwitch className="action-btn" />
        <button
          type="button"
          className="action-btn"
          onClick={toggleTheme}
          title={isDark ? 'Kunduzgi rejimga o‘tish' : 'Tungi rejimga o‘tish'}
          aria-label="Mavzuni almashtirish"
        >
          {isDark ? <Sun size={18} /> : <Moon size={18} />}
        </button>

        {onOpenNotifications && (
          <button
            type="button"
            className="action-btn"
            onClick={() => {
              if (mobileOpen && onCloseMobile) onCloseMobile();
              onOpenNotifications();
            }}
            title={isAdmin ? 'Javob kutayotgan murojaatlar' : 'Xabarnomalar va B2B'}
            aria-label={isAdmin ? 'Murojaatlar' : 'Xabarnomalar'}
          >
            <Bell size={18} />
            {unreadCount > 0 && (
              <span
                style={{
                  position: 'absolute',
                  top: 8,
                  right: 8,
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: 'var(--accent-rose)',
                  boxShadow: '0 0 8px var(--accent-rose)',
                }}
              />
            )}
          </button>
        )}

        {onOpenReminders && !isAdmin && activeTenant && (
          <button
            type="button"
            className="action-btn"
            onClick={() => {
              if (mobileOpen && onCloseMobile) onCloseMobile();
              onOpenReminders();
            }}
            title="Eslatmalar va topshiriqlar"
            aria-label="Eslatmalar"
            style={{ position: 'relative' }}
          >
            <BellRing size={18} />
            {reminders?.overdue_count > 0 && (
              <span
                style={{
                  position: 'absolute',
                  top: 8,
                  right: 8,
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: 'var(--accent-rose)',
                  boxShadow: '0 0 8px var(--accent-rose)',
                }}
              />
            )}
          </button>
        )}

        {/* The desktop app is a shop's till; the administrator works in the browser only. */}
        {!isAdmin && <NavLink
          to="/download"
          className="action-btn"
          onClick={handleNavClick}
          title="ILBI Desktop ilovasini yuklab olish"
          aria-label="Yuklab olish"
        >
          <Download size={18} />
        </NavLink>}

        <button
          type="button"
          className="action-btn"
          onClick={handleLogoutClick}
          title="Tizimdan chiqish"
          aria-label="Chiqish"
          style={{ marginLeft: isEffectiveCollapsed ? '0' : 'auto' }}
        >
          <LogOut size={18} />
        </button>
      </div>
    </aside>
  );
}
