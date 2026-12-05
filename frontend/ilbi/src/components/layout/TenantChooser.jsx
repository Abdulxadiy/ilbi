import React from 'react';
import { Link } from 'react-router-dom';
import { Store } from 'lucide-react';
import IlbiLoader from '../common/IlbiLoader';
import { useAuth } from '../../hooks/useAuth';
import { useTenant } from '../../context/TenantContext';

/** Shown instead of a page while no shop is selected: the choice is made right here. */
export default function TenantChooser() {
  const { isOwner } = useAuth();
  const { tenants, selectTenant, loadingTenants } = useTenant();

  if (loadingTenants) {
    return (
      <div className="glass-card tenant-chooser tenant-chooser--centered">
        <IlbiLoader label="Do‘konlar yuklanmoqda..." />
      </div>
    );
  }

  if (!tenants.length) {
    return (
      <section className="glass-card tenant-chooser tenant-chooser--centered" aria-labelledby="tenant-chooser-title">
        <Store size={40} className="tenant-chooser__empty-icon" aria-hidden="true" />
        <h2 id="tenant-chooser-title">Hozir ishlayotgan do‘kon yo‘q</h2>
        {isOwner ? (
          <>
            <p>Yangi do‘kon qo‘shing yoki to‘xtatilgan do‘koningizni qayta yoqing.</p>
            <Link className="btn btn-primary tenant-chooser__link" to="/my-tenants">Mening do‘konlarim</Link>
          </>
        ) : (
          <p>Sizga biriktirilgan faol do‘kon topilmadi. Do‘kon egasiga murojaat qiling.</p>
        )}
      </section>
    );
  }

  return (
    <section className="glass-card tenant-chooser" aria-labelledby="tenant-chooser-title">
      <h2 id="tenant-chooser-title">Qaysi do‘konda ishlaysiz?</h2>
      <p>Do‘konni tanlang. Keyin uni yuqoridagi menyudan istalgan payt almashtirasiz.</p>
      <div className="tenant-chooser__grid">
        {tenants.map((tenant) => (
          <button
            key={tenant.id}
            type="button"
            className="tenant-chooser__shop"
            onClick={() => selectTenant(tenant)}
          >
            <span className="tenant-chooser__icon" aria-hidden="true"><Store size={20} /></span>
            <span className="tenant-chooser__name">{tenant.name}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
