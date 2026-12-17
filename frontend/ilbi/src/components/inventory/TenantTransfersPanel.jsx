import { useEffect, useState } from 'react';
import { History, Inbox, PackageCheck } from 'lucide-react';
import IlbiLoader from '../common/IlbiLoader';
import Pagination from '../common/Pagination';
import { inventoryApi } from '../../api/client';
import { usePaginatedList } from '../../hooks/usePaginatedList';
import { formatShortDateTime } from '../../utils/displayFormat';
import TransferComposer from './transfers/TransferComposer';
import TransferReceiveModal from './transfers/TransferReceiveModal';
import TransferCard from './transfers/TransferCard';
import { TransferCloseModal, TransferReturnModal } from './transfers/TransferActionModals';
import { quantityText, transferAmount } from './transfers/transferModel.js';
import './transfers/transfers.css';

const PAGE_SIZE = 20;
const FILTERS = [
  { value: '', label: 'Hammasi' },
  { value: 'incoming', label: 'Kelganlar' },
  { value: 'outgoing', label: 'Jo‘natilganlar' },
];

const goodsLine = transfer => (transfer.items || [])
  .slice(0, 3)
  .map(item => `${item.source_product_name} × ${quantityText(item.quantity_sent)}`)
  .join(', ') + ((transfer.items || []).length > 3 ? `, yana ${transfer.items.length - 3} xil` : '');

/** «Filialga o‘tkazish»: goods waiting to be received come first, then the send form and the
 * history. Every transfer, the owner's own ones included, reaches the other shop only when it
 * receives the goods there, and the receiver chooses their category. */
export default function TenantTransfersPanel({ activeTenant, isOwner, targets, loadingTargets, toast, confirm, onPendingCount }) {
  const tenantId = activeTenant?.id;
  const [direction, setDirection] = useState('');
  const history = usePaginatedList(inventoryApi.getTransfers, { direction: direction || undefined }, { tenantId, pageSize: PAGE_SIZE });
  const waiting = usePaginatedList(inventoryApi.getTransfers, { direction: 'incoming', status: 'pending' }, { tenantId, pageSize: 50 });
  const [receiving, setReceiving] = useState(null);
  const [givingBack, setGivingBack] = useState(null);
  const [closing, setClosing] = useState(null);

  const pendingCount = history.summary?.pending_incoming_count ?? waiting.summary?.pending_incoming_count;
  useEffect(() => { if (pendingCount !== undefined) onPendingCount?.(pendingCount); }, [pendingCount, onPendingCount]);
  useEffect(() => {
    const error = history.error || waiting.error;
    if (error) toast.error(error.message || 'O‘tkazmalar yuklanmadi');
  }, [history.error, waiting.error, toast]);

  const reload = () => { history.refresh(); waiting.refresh(); };
  const done = setter => () => { setter(null); reload(); };

  return (
    <div className="xfer">
      {waiting.items.length > 0 && (
        <section className="xfer-inbox" aria-label="Qabul qilish kerak">
          <div className="xfer-inbox-head">
            <span className="xfer-title-icon"><Inbox size={17} /></span>
            <div>
              <h3 className="xfer-title" style={{ fontSize: 16 }}>Qabul qilish kerak · {waiting.total}</h3>
              <p className="xfer-sub">Tovar yo‘lda. Kelganini tekshirib «Qabul qilish»ni bosing — shunda omboringizga qo‘shiladi.</p>
            </div>
          </div>
          {waiting.items.map(transfer => (
            <div key={transfer.id} className="xfer-arrival">
              <div style={{ minWidth: 0, display: 'grid', gap: 3 }}>
                <div className="xfer-route">
                  <b>#{transfer.id}</b>{transfer.kind === 'return' ? 'Qaytgan tovar: ' : ''}{transfer.source_tenant_name} dan
                </div>
                <div className="xfer-meta">{[transferAmount(transfer), formatShortDateTime(transfer.sent_at, ''), transfer.created_by_name].filter(Boolean).join(' · ')}</div>
                <div className="xfer-arrival-goods">{goodsLine(transfer)}</div>
                {transfer.note && <div className="xfer-meta" style={{ whiteSpace: 'normal' }}>Izoh: {transfer.note}</div>}
              </div>
              <button type="button" className="btn btn-primary xfer-receive-btn" onClick={() => setReceiving(transfer)}>
                <PackageCheck size={16} />Qabul qilish
              </button>
            </div>
          ))}
        </section>
      )}

      <div className="xfer-layout">
        <TransferComposer targets={targets} loadingTargets={loadingTargets} isOwner={isOwner}
          toast={toast} confirm={confirm} onSent={reload} />

        <section className="xfer-card" aria-label="O‘tkazmalar tarixi">
          <div className="xfer-card-head" style={{ flexWrap: 'wrap' }}>
            <h3 className="xfer-title"><span className="xfer-title-icon"><History size={17} /></span>O‘tkazmalar</h3>
            <div className="xfer-tabs" role="group" aria-label="Qaysi o‘tkazmalar">
              {FILTERS.map(filter => (
                <button key={filter.value || 'all'} type="button" aria-pressed={direction === filter.value}
                  onClick={() => setDirection(filter.value)}>{filter.label}</button>
              ))}
            </div>
          </div>
          {history.loading && !history.items.length ? (
            <IlbiLoader label="Yuklanmoqda…" />
          ) : history.items.length === 0 ? (
            <div className="xfer-empty">
              <History size={26} />
              <span>{direction === 'incoming' ? 'Hali tovar kelmagan.' : direction === 'outgoing' ? 'Hali tovar jo‘natilmagan.' : 'Hali o‘tkazma yo‘q.'}</span>
            </div>
          ) : (
            <div className="xfer-history">
              {history.items.map(transfer => (
                <TransferCard key={transfer.id} transfer={transfer} tenantId={tenantId} isOwner={isOwner}
                  onReceive={setReceiving} onGiveBack={setGivingBack} onClose={setClosing} />
              ))}
            </div>
          )}
          {history.total > PAGE_SIZE && (
            <div style={{ marginTop: 12 }}>
              <Pagination currentPage={history.page} totalItems={history.total} pageSize={PAGE_SIZE} onPageChange={history.setPage} />
            </div>
          )}
        </section>
      </div>

      {receiving && <TransferReceiveModal key={receiving.id} transfer={receiving} toast={toast}
        onClose={() => setReceiving(null)} onReceived={done(setReceiving)} />}
      {givingBack && <TransferReturnModal key={givingBack.id} transfer={givingBack} toast={toast}
        onClose={() => setGivingBack(null)} onDone={done(setGivingBack)} />}
      {closing && <TransferCloseModal key={closing.id} transfer={closing} toast={toast}
        onClose={() => setClosing(null)} onDone={done(setClosing)} />}
    </div>
  );
}
