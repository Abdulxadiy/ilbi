import React from 'react';
import { Store } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useTenant } from '../../context/TenantContext';
import CustomSelect from '../common/CustomSelect';

/** The shop the header works in: a choice for an owner of several shops, otherwise its name. */
export default function TenantSwitcher() {
  const { isAdmin, isOwner } = useAuth();
  const { tenants, activeTenant, selectTenant } = useTenant();

  if (isAdmin || tenants.length === 0) return null;

  if (isOwner && (tenants.length > 1 || !activeTenant)) {
    return (
      <CustomSelect
        value={activeTenant?.id ?? ''}
        onChange={(newTenantId) => {
          const selected = tenants.find((tenant) => String(tenant.id) === String(newTenantId));
          if (selected) selectTenant(selected);
        }}
        options={tenants.map((tenant) => ({ value: tenant.id, label: tenant.name }))}
        placeholder="Do‘konni tanlang"
        icon={Store}
        size="sm"
        className="header-shop"
        title="Do‘konni tanlash"
        style={{
          borderRadius: 10,
          background: 'var(--bg-chip)',
          border: '1px solid var(--border-subtle)',
          fontSize: 12.5,
        }}
        menuStyle={{
          minWidth: 230,
          right: 0,
          left: 'auto',
        }}
      />
    );
  }

  if (!activeTenant) return null;

  return (
    <div
      className="header-shop"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        minWidth: 0,
        padding: '5px 12px',
        borderRadius: 999,
        background: 'var(--bg-chip)',
        border: '1px solid var(--border-subtle)',
        fontSize: 12,
        fontWeight: 600,
        color: 'var(--text-primary)',
      }}
      title={`Faol do‘kon: ${activeTenant.name}`}
    >
      <Store size={14} color="var(--primary)" style={{ flexShrink: 0 }} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{activeTenant.name}</span>
    </div>
  );
}
