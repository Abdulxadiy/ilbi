import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, CircleCheck, PackageCheck, Undo2 } from 'lucide-react';
import { formatShortDateTime } from '../../../utils/displayFormat';
import { quantityText, statusOf, transferActions, transferAmount } from './transferModel.js';

/** One transfer in the history: where it went, what, its state and what this shop may do. */
export default function TransferCard({ transfer, tenantId, isOwner, onReceive, onGiveBack, onClose }) {
  const [open, setOpen] = useState(false);
  const actions = transferActions(transfer, { tenantId, isOwner });
  const status = statusOf(transfer);
  const kind = transfer.kind === 'return' ? 'Qaytarish' : null;
  const when = formatShortDateTime(transfer.sent_at || transfer.created_at, '');
  const who = transfer.created_by_name;
  return (
    <article className="xfer-item">
      <div className="xfer-item-top">
        <span className={`xfer-dir ${actions.incoming ? 'xfer-dir--in' : 'xfer-dir--out'}`} aria-label={actions.incoming ? 'Kelgan' : 'Jo‘natilgan'}>
          {actions.incoming ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}
        </span>
        <div style={{ minWidth: 0 }}>
          <div className="xfer-route"><b>#{transfer.id}</b>{transfer.source_tenant_name} → {transfer.destination_tenant_name}</div>
          <div className="xfer-meta">{[kind, transferAmount(transfer), when, who].filter(Boolean).join(' · ')}</div>
        </div>
        <span className={`xfer-chip xfer-chip--${status.tone}`}>{status.label}</span>
      </div>
      {((transfer.items || []).length > 0 || actions.giveBack) && (
        <div className="xfer-links">
          {(transfer.items || []).length > 0 && (
            <button type="button" className="xfer-link" aria-expanded={open} onClick={() => setOpen(value => !value)}>
              {open ? 'Tovarlarni yashirish' : 'Tovarlarni ko‘rish'}
            </button>
          )}
          {actions.giveBack && (
            <button type="button" className="xfer-link xfer-link--muted" onClick={() => onGiveBack(transfer)}>
              <Undo2 size={13} />Ortga qaytarish
            </button>
          )}
        </div>
      )}
      {open && (
        <div className="xfer-item-goods">
          {transfer.items.map(item => {
            const received = transfer.status !== 'pending';
            const short = received && Number(item.quantity_received) !== Number(item.quantity_sent);
            return (
              <div key={item.id}>
                <div className="xfer-good">
                  <span>{item.source_product_name}{item.source_variant_name && !/^standart$/i.test(item.source_variant_name) ? ` / ${item.source_variant_name}` : ''}</span>
                  <span>
                    {quantityText(item.quantity_sent)} {item.unit || ''}
                    {short ? ` → keldi ${quantityText(item.quantity_received)}` : ''}
                    {Number(item.quantity_returned) > 0 ? ` · qaytdi ${quantityText(item.quantity_returned)}` : ''}
                  </span>
                </div>
                {item.discrepancy_reason && <div className="xfer-good-reason">{item.discrepancy_reason}</div>}
              </div>
            );
          })}
          {transfer.note && <div className="xfer-meta" style={{ whiteSpace: 'normal' }}>Izoh: {transfer.note}</div>}
          {transfer.discrepancy_resolution && <div className="xfer-meta" style={{ whiteSpace: 'normal' }}>Tafovut yopildi: {transfer.discrepancy_resolution}</div>}
          {transfer.received_by_name && <div className="xfer-meta">Qabul qildi: {transfer.received_by_name}{transfer.received_at ? `, ${formatShortDateTime(transfer.received_at, '')}` : ''}</div>}
        </div>
      )}
      {(actions.receive || actions.closeDiscrepancy) && (
        <div className="xfer-item-actions">
          {actions.receive && (
            <button type="button" className="btn btn-primary xfer-receive-btn" onClick={() => onReceive(transfer)}>
              <PackageCheck size={15} />Qabul qilish
            </button>
          )}
          {actions.closeDiscrepancy && (
            <button type="button" className="btn btn-secondary" onClick={() => onClose(transfer)}>
              <CircleCheck size={15} />Tafovutni yopish
            </button>
          )}
        </div>
      )}
    </article>
  );
}
