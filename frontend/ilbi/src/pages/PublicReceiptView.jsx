import { RetryButton } from '../components/common/RecoveryNotice';
import AppLoadingScreen from '../components/common/AppLoadingScreen';
import React, { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import {
  Printer,
  Download,
  CheckCircle,
  CreditCard,
  AlertTriangle,
  Store,
} from 'lucide-react';
import { salesApi } from '../api/client';
import IlbiLogo from '../components/common/IlbiLogo';
import ReceiptTaxSummary from '../components/common/ReceiptTaxSummary';
import { lineDeductions, receiptDeductions } from '../utils/promotions.js';
import { saleBonus } from '../utils/bonus.js';
import { debtPart, saleHasDebt } from '../utils/paymentLabels.js';
import ReceiptItemCodes from '../components/common/ReceiptItemCodes';
import ShareDocumentButton from '../components/common/ShareDocumentButton';
import { saveSharedDocument } from '../utils/documentShare';
import { formatNumber, formatUSD, formatDateTime } from '../utils/displayFormat';

const NOT_FOUND = 'not-found';
const BAD_LINK = 'bad-link';

export default function PublicReceiptView() {
  const { token } = useParams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');

  useEffect(() => {
    if (!token) {
      setError(BAD_LINK);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    salesApi
      .getPublicReceipt(token)
      .then((data) => {
        setReceipt(data);
      })
      .catch((err) => {
        // A missing receipt is not a failure to retry; anything else shows what went wrong.
        setError(err.status === 404 ? NOT_FOUND : err.message || 'Chek ma’lumotlarini yuklab bo‘lmadi.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [token]);

  const handlePrint = () => {
    window.print();
  };

  const handleDownload = async () => {
    setDownloading(true); setDownloadError('');
    try {
      await saveSharedDocument({ elementId: 'public-receipt-document', title: `ILBI Chek ${receipt.receipt_number || ''}`, paperWidth: '80mm' });
    } catch (failure) { setDownloadError(failure.message || 'PDF faylini yuklab bo‘lmadi. Qayta urinib ko‘ring.'); }
    finally { setDownloading(false); }
  };

  const formatMoney = (val, cur = 'UZS') => {
    const num = Number(val || 0);
    if (cur === 'USD') {
      return formatUSD(num);
    }
    return formatNumber(num, 2) + ' UZS';
  };

  const formatQty = (qty, unit) => {
    const n = Number(qty || 0);
    const unitStr = unit || 'dona';
    return `${formatNumber(n, 3)} ${unitStr}`;
  };

  if (loading) return <AppLoadingScreen message="Elektron chek yuklanmoqda..." />;

  if (error || !receipt) {
    const missing = !error || error === NOT_FOUND || error === BAD_LINK;
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-app)', color: 'var(--text-primary)', padding: 20 }}>
        <div style={{ maxWidth: 460, width: '100%', background: 'var(--bg-card)', border: '1px solid var(--border-card)', borderRadius: 16, padding: '36px 28px', textAlign: 'center', boxShadow: '0 20px 40px rgba(0,0,0,0.4)' }}>
          <AlertTriangle size={48} color="var(--accent-rose)" style={{ margin: '0 auto 14px' }} />
          <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 8, color: 'var(--text-primary)' }}>{missing ? 'Chek topilmadi' : 'Chekni ochib bo‘lmadi'}</h2>
          <p style={{ fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: 24 }}>
            {missing ? 'Bu havola bo‘yicha elektron chek yo‘q yoki uning muddati o‘tgan. Havolani to‘liq ko‘chirganingizni tekshiring.' : error}
          </p>
          {!missing && <RetryButton variant="primary" onClick={() => window.location.reload()}>Qayta urinish</RetryButton>}
        </div>
      </div>
    );
  }

  const cur = receipt.currency || 'UZS';
  const config = receipt.receipt_snapshot || {};
  const storeName = config.version ? config.store_name : receipt.store_name;
  const storeAddress = config.version ? config.store_address : receipt.store_address;
  const storePhone = config.version ? config.receipt_phone : receipt.store_phone;
  const items = receipt.items || [];
  // F-04: a mixed receipt with a credit part was partly given on credit.
  const isDebt = saleHasDebt(receipt);
  const isPartlyDebt = isDebt && receipt.payment_type === 'mixed';
  const isVoided = receipt.status === 'voided';

  return (
    <div className="public-receipt-page" style={{ minHeight: '100vh', background: 'var(--bg-app)', padding: '24px 16px 48px', color: 'var(--text-primary)', fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif" }}>
      <style>{`
        @media print {
          body {
            background: #ffffff !important;
            color: #000000 !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          .public-receipt-page {
            background: #ffffff !important;
            padding: 0 !important;
            min-height: auto !important;
          }
          .public-receipt-container {
            box-shadow: none !important;
            border: 1px solid #000000 !important;
            max-width: 100% !important;
            padding: 0 !important;
            background: #ffffff !important;
          }
          .no-print {
            display: none !important;
          }
          @page {
            size: auto;
            margin: 8mm;
          }
        }
      `}</style>

      {/* Top action bar (No-print) */}
      <div className="no-print" style={{ maxWidth: 520, margin: '0 auto 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ width: 8, height: 8, borderRadius: '50%', background: '#22c55e' }} />
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' }}>Savdo nusxasi</span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <ShareDocumentButton elementId="public-receipt-document" title={`ILBI Chek ${receipt.receipt_number || ''}`} sales={[{ public_token: token }]} paperWidth="80mm" />

          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            title="Chekning PDF nusxasini yuklab olish"
            style={{
              padding: '8px 18px',
              borderRadius: 8,
              border: 'none',
              background: 'var(--primary)',
              color: 'var(--text-on-primary)',
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              boxShadow: 'var(--shadow-sm)',
            }}
          >
            <Download size={15} />
            <span>{downloading ? 'PDF tayyorlanmoqda…' : 'PDF yuklab olish'}</span>
          </button>
        </div>
      </div>
      {downloadError && <p role="alert" className="no-print" style={{ maxWidth: 520, margin: '0 auto 16px', color: 'var(--accent-rose)', fontSize: 13 }}>{downloadError}</p>}

      {/* Customer copy of the sale record; this is not a fiscal receipt. */}
      <div
        id="public-receipt-document"
        className="public-receipt-container"
        data-print-surface="paper"
        style={{
          maxWidth: 520,
          margin: '0 auto',
          background: '#ffffff',
          borderRadius: 16,
          boxShadow: '0 20px 45px rgba(0, 0, 0, 0.4)',
          overflow: 'hidden',
          border: '1px solid rgba(255, 255, 255, 0.08)',
        }}
      >
        {/* Card Header */}
        <div style={{ padding: '24px 28px 20px', background: 'linear-gradient(180deg, #f8fafc 0%, #ffffff 100%)', borderBottom: '1px dashed #e2e8f0', textAlign: 'center' }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 10 }}>
            <IlbiLogo size={36} textColor="#0f172a" />
          </div>
          <h1 style={{ fontSize: 18, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', margin: '0 0 4px', color: '#0f172a' }}>
            {storeName || ''}
          </h1>
          {config.seller_name && <div style={{ fontSize: 12, color: '#334155' }}>Sotuvchi: {config.seller_name}</div>}
          {config.seller_tax_identifier && <div style={{ fontSize: 12, color: '#334155' }}>STIR / JShShIR: {config.seller_tax_identifier}</div>}
          {config.receipt_header && <div style={{ fontSize: 12, color: '#334155', whiteSpace: 'pre-wrap' }}>{config.receipt_header}</div>}
          {(storeAddress || storePhone) && (
            <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>
              {[storeAddress, storePhone && `Tel: ${storePhone}`].filter(Boolean).join(' • ')}
            </div>
          )}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 20, background: '#f1f5f9', fontSize: 12, color: '#475569', fontWeight: 600 }}>
            <Store size={14} color="#64748b" />
            <span>Elektron savdo nusxasi — fiskal chek emas</span>
          </div>

          {/* Status Badge */}
          <div style={{ marginTop: 14 }}>
            {isVoided ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 14px', borderRadius: 8, background: '#fef2f2', color: '#ef4444', fontWeight: 700, fontSize: 13, border: '1px solid #fecaca' }}>
                <AlertTriangle size={15} />
                <span>Bekor qilingan</span>
              </span>
            ) : isDebt ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 14px', borderRadius: 8, background: '#fffbeb', color: '#b45309', fontWeight: 700, fontSize: 13, border: '1px solid #fde68a' }}>
                <CreditCard size={15} />
                <span>{isPartlyDebt ? `Qisman nasiyaga berilgan (${formatNumber(debtPart(receipt))} ${cur})` : 'Nasiya (Qarz) ga berilgan'}</span>
              </span>
            ) : (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 14px', borderRadius: 8, background: '#f0fdf4', color: '#16a34a', fontWeight: 700, fontSize: 13, border: '1px solid #bbf7d0' }}>
                <CheckCircle size={15} />
                <span>To‘langan (Muvaffaqiyatli)</span>
              </span>
            )}
          </div>
        </div>

        {/* Receipt Meta Grid */}
        <div style={{ padding: '20px 28px', background: '#ffffff', borderBottom: '1px dashed #e2e8f0', fontSize: 13 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 16px' }}>
            <div>
              <span style={{ color: '#64748b', fontSize: 12, display: 'block', marginBottom: 2 }}>Chek raqami</span>
              <strong style={{ fontFamily: 'monospace', fontSize: 14, color: '#0f172a' }}>#{receipt.receipt_number}</strong>
            </div>
            <div>
              <span style={{ color: '#64748b', fontSize: 12, display: 'block', marginBottom: 2 }}>Sana va vaqt</span>
              <strong style={{ color: '#0f172a' }}>{formatDateTime(receipt.created_at)}</strong>
            </div>
            <div>
              <span style={{ color: '#64748b', fontSize: 12, display: 'block', marginBottom: 2 }}>Kassir</span>
              <strong style={{ color: '#0f172a' }}>{receipt.sold_by_name || 'Kassir'}</strong>
            </div>
            <div>
              <span style={{ color: '#64748b', fontSize: 12, display: 'block', marginBottom: 2 }}>To‘lov usuli</span>
              <strong style={{ color: '#0f172a' }}>{receipt.payment_type_display || receipt.payment_type}</strong>
            </div>
            {receipt.counterparty_name && (
              <div style={{ gridColumn: 'span 2' }}>
                <span style={{ color: '#64748b', fontSize: 12, display: 'block', marginBottom: 2 }}>Mijoz / Qarz oluvchi</span>
                <strong style={{ color: '#0f172a', fontSize: 14 }}>{receipt.counterparty_name}</strong>
              </div>
            )}
          </div>
        </div>

        {/* Itemized Breakdown */}
        <div style={{ padding: '20px 28px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 8, borderBottom: '2px solid #0f172a', fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#0f172a' }}>
            <span>TOVAR NOMI</span>
            <span style={{ textAlign: 'right' }}>SUMMASI</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
            {items.map((it, idx) => {
              const name = it.product_name || `Tovar #${idx + 1}`;
              const variantName =
                it.product_variant_name && it.product_variant_name.toLowerCase() !== 'standart'
                  ? ` (${it.product_variant_name})`
                  : '';
              const qty = Number(it.quantity || 1);
              const unitPrice = Number(it.unit_price || 0);
              const deducted = lineDeductions(it);
              const lineTotal = deducted ? deducted.gross : Number(it.total_price || (unitPrice * qty) || 0);

              return (
                <div key={it.id || idx} style={{ borderBottom: '1px solid #f1f5f9', paddingBottom: 10 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#0f172a', marginBottom: 3 }}>
                    {idx + 1}. {name}{variantName}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#475569' }}>
                    <span>
                      {formatQty(qty, it.unit)} × {formatMoney(unitPrice, cur)}{config.is_vat_payer && !config.price_includes_vat && ' (QQSsiz)'}
                    </span>
                    <strong style={{ color: '#0f172a', fontSize: 13 }}>
                      {formatMoney(lineTotal, cur)}
                    </strong>
                  </div>
                  {deducted?.promotion && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, color: '#047857', marginTop: 2 }}>
                      <span>{deducted.promotion.text}</span>
                      <span style={{ whiteSpace: 'nowrap' }}>−{formatMoney(deducted.promotion.amount, cur)}</span>
                    </div>
                  )}
                  {deducted?.discount && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#047857', marginTop: 2 }}>
                      <span>{deducted.discount.label}</span>
                      <span>−{formatMoney(deducted.discount.amount, cur)}</span>
                    </div>
                  )}
                  <ReceiptItemCodes item={it} />
                  {config.is_vat_payer && config.receipt_show_item_tax !== false && it.tax_rate != null && <div style={{ fontSize: 11, color: '#475569', marginTop: 3 }}>QQS {Number(it.tax_rate)}%: {formatMoney(it.tax_amount, cur)}</div>}
                </div>
              );
            })}
          </div>

          {receiptDeductions(receipt) && (() => {
            const deductions = receiptDeductions(receipt);
            const saleDiscount = deductions.discount;
            const saved = (deductions.promotion?.amount || 0) + (saleDiscount?.amount || 0);
            return (
              <div data-testid="public-receipt-discount" style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, color: '#475569' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>{deductions.label}</span>
                  <span>{formatMoney(deductions.before, cur)}</span>
                </div>
                {deductions.promotion && (
                  <div data-testid="public-receipt-promotion" style={{ display: 'flex', justifyContent: 'space-between', color: '#047857' }}>
                    <span>Aksiyalar</span>
                    <span>−{formatMoney(deductions.promotion.amount, cur)}</span>
                  </div>
                )}
                {deductions.promotion?.items.map((row) => (
                  <div key={row.id} style={{ fontSize: 12, color: '#047857', paddingLeft: 8 }}>• {row.label}</div>
                ))}
                {saleDiscount?.lines > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#047857' }}>
                    <span>Tovar chegirmalari</span>
                    <span>−{formatMoney(saleDiscount.lines, cur)}</span>
                  </div>
                )}
                {saleDiscount?.receipt > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#047857' }}>
                    <span>{saleDiscount.receiptLabel}</span>
                    <span>−{formatMoney(saleDiscount.receipt, cur)}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: '#047857' }}>
                  <span>Siz tejadingiz</span>
                  <span>{formatMoney(Math.round(saved * 100) / 100, cur)}</span>
                </div>
              </div>
            );
          })()}
          {/* F-10: the customer's own points, as this receipt left them. */}
          {saleBonus(receipt) && (() => {
            const bonus = saleBonus(receipt);
            return (
              <div data-testid="public-receipt-bonus" style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, color: '#475569' }}>
                {bonus.spent > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#047857' }}>
                    <span>Bonus ball bilan to‘landi</span>
                    <span>−{formatMoney(bonus.spent, cur)}</span>
                  </div>
                )}
                {bonus.earned > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Bonus yig‘ildi{bonus.percent ? ` (${bonus.percent}%)` : ''}</span>
                    <span>{formatMoney(bonus.earned, cur)}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                  <span>Bonus qoldiq</span>
                  <span>{formatMoney(bonus.balanceAfter, cur)}</span>
                </div>
              </div>
            );
          })()}
          {Number(receipt.refunded_amount || 0) > 0 && <p>Chekning asl summasi: {formatMoney(receipt.total_amount, cur)} · Qaytarilgan: {formatMoney(receipt.refunded_amount, cur)}</p>}
          {/* Grand Total */}
          <div style={{ marginTop: 20, paddingTop: 14, borderTop: '2px solid #0f172a', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <span style={{ fontSize: 15, fontWeight: 900, textTransform: 'uppercase', color: '#0f172a' }}>
              JAMI TO‘LOV:
            </span>
            <span style={{ fontSize: 22, fontWeight: 900, color: '#0f172a', fontFamily: 'monospace' }}>
              {formatMoney(receipt.net_amount ?? receipt.total_amount, cur)}
            </span>
          </div>
        </div>

        <div style={{ padding: '0 28px 16px', color: '#0f172a' }}>
          <ReceiptTaxSummary sale={receipt} formatMoney={formatMoney} />
          {Number(receipt.refunded_amount || 0) > 0 && config.is_vat_payer && <div style={{ fontSize: 11 }}>QQS asl savdo uchun ko‘rsatilgan.</div>}
        </div>
        {/* Printable customer copy footer */}
        <div style={{ padding: '20px 28px', background: '#f8fafc', borderTop: '1px dashed #cbd5e1', textAlign: 'center' }}>
          <div style={{ marginTop: 14, fontSize: 11, color: '#64748b', lineHeight: 1.5 }}>
            <div style={{ fontWeight: 700, color: '#0f172a' }}>XARIDINGIZ UCHUN TASHAKKUR!</div>
            <div>Ushbu nusxa savdo ma’lumotlarini ko‘rsatadi va rasmiy fiskal chek o‘rnini bosmaydi.</div>
            {config.receipt_footer && <div style={{ whiteSpace: 'pre-wrap' }}>{config.receipt_footer}</div>}
            <div style={{ marginTop: 4, color: '#94a3b8', fontSize: 10 }}>Chek raqami: {receipt.receipt_number}</div>
          </div>
        </div>
      </div>

      {/* Floating Action Button for Mobile (No-print) */}
      <div className="no-print" style={{ maxWidth: 520, margin: '20px auto 0', textAlign: 'center' }}>
        <button
          onClick={handlePrint}
          style={{
            width: '100%',
            padding: '14px 20px',
            borderRadius: 12,
            border: 'none',
            background: 'var(--primary)',
            color: 'var(--text-on-primary)',
            fontWeight: 700,
            fontSize: 15,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            boxShadow: 'var(--shadow-md)',
          }}
        >
          <Printer size={18} />
          <span>Chekni chop etish</span>
        </button>
      </div>
    </div>
  );
}
