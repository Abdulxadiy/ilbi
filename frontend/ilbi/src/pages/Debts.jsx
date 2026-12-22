import { useWorkspaceAction } from '../hooks/useWorkspaceAction';
import IlbiLoader from '../components/common/IlbiLoader';
import { useDebouncedValue, usePaginatedList } from '../hooks/usePaginatedList';
import Pagination from '../components/common/Pagination';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CreditCard,
  Search,
  UserPlus,
  Building,
  History,
  RotateCcw,
  Sparkles,
  ShoppingBag,
  Receipt,
  Clock,
  FileText,
  Upload,
  Archive,
  ArchiveRestore,
  BookUser,
  Pencil,
  Trash2,
} from 'lucide-react';
import { getAuthenticationGeneration, salesApi } from '../api/client';
import { useAuth } from '../hooks/useAuth';
import CreditRefundModal from '../components/common/CreditRefundModal';
import { captureAdjustmentSession, ownerRightsIn, pendingWebAdjustment } from '../utils/debtAdjustmentCommands';
import { safeDisplayText } from '../utils/safePresentation';
import Modal from '../components/common/Modal';
import ExcelExportButton from '../components/common/ExcelExportButton';
import CounterpartyImportModal from '../components/common/CounterpartyImportModal';
import InvoiceA4Modal from '../components/common/InvoiceA4Modal';
import CustomSelect from '../components/common/CustomSelect';
import PriceInput from '../components/common/PriceInput';
import PhoneInput from '../components/common/PhoneInput';
import DebtDueDateField from '../components/common/DebtDueDateField';
import DebtLimitCard from '../components/sales/DebtLimitCard';
import DebtPaymentJournal from '../components/debts/DebtPaymentJournal';
import CustomerLegacyReceipts from '../components/debts/CustomerLegacyReceipts';
import CustomerDeleteModal from '../components/debts/CustomerDeleteModal';
import { useOwnerRights } from '../hooks/useOwnerRights';
import { useConfirm } from '../context/ConfirmContext';
import { useToast } from '../context/ToastContext';
import { useTenant } from '../context/TenantContext';
import { useTenantCurrency } from '../hooks/useTenantCurrency';
import { showFormErrors } from '../utils/formValidation.js';
import { formatNumber, formatUSD, formatDate, formatDateTime } from '../utils/displayFormat';
import { debtPart, debtPaymentText, saleHasDebt } from '../utils/paymentLabels';
import { customerPhones } from '../utils/newCustomer';

export default function Debts() {
  const { activeTenant, tenants } = useTenant();
  const { user } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const canManageCp = activeTenant?.is_owner || activeTenant?.permissions?.includes("sales.manage_counterparty");
  // The owner, or the owner's deputy (o‘rinbosar) in this shop.
  const canCorrectDebt = ownerRightsIn(user, activeTenant) && user.terms_accepted === true;
  // Deleting a customer for good cannot be undone: the owner and the deputy only.
  const { actsAsOwner } = useOwnerRights();
  const canDeleteCp = canManageCp && actsAsOwner;
  const [editingCp, setEditingCp] = useState(null);
  const [deletingCp, setDeletingCp] = useState(null);
  const [importModalOpen, setImportModalOpen] = useState(false);

  const [counterpartyFilter, setCounterpartyFilter] = useState('all'); // 'all' | 'debtors' | 'credit' | 'settled' | 'archived'
  const [counterpartySearch, setCounterpartySearch] = useState('');

  // New Counterparty Modal
  const [newCpModalOpen, setNewCpModalOpen] = useState(false);
  const [newCpName, setNewCpName] = useState('');
  const [newCpPhone, setNewCpPhone] = useState('');
  const [newCpPhone2, setNewCpPhone2] = useState('');
  const [newCpNote, setNewCpNote] = useState('');
  const [newCpDueDate, setNewCpDueDate] = useState('');
  const [newCpCode, setNewCpCode] = useState('');
  // A new customer's debt from before (old notebook, earlier program), without a sale.
  const [newCpOpeningUzs, setNewCpOpeningUzs] = useState('');
  const [newCpOpeningUsd, setNewCpOpeningUsd] = useState('');
  const canSetOpeningDebt = activeTenant?.is_owner || activeTenant?.permissions?.includes('*')
    || activeTenant?.permissions?.includes('sales.record_debt_payment');
  const [submittingCp, setSubmittingCp] = useState(false);

  // Record Debt Payment Modal
  const [debtModalOpen, setDebtModalOpen] = useState(false);
  const [selectedCp, setSelectedCp] = useState(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentCurrency, setPaymentCurrency] = useState('UZS');
  const [paymentBranchId, setPaymentBranchId] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [paymentType, setPaymentType] = useState('cash');
  const [paymentRequestKey, setPaymentRequestKey] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const { settings: paymentSettings } = useTenantCurrency(debtModalOpen && paymentCurrency === 'USD' ? paymentBranchId : null);
  const paymentUsdRate = Number(paymentSettings?.usd_rate || 0);
  const remainingPaymentUsd = Math.max(0, (Number(paymentAmount) || 0) - Math.max(0, Number(selectedCp?.debt_balance_usd) || 0));

  // Original pending refunds survive closing/reloading this shared renderer.
  const [refundState, setRefundState] = useState(null);
  const [refundJournal, setRefundJournal] = useState({ scope: '', present: false, error: '' });
  const refundScope = [user?.id, activeTenant?.id, getAuthenticationGeneration()].join(':');
  const pendingRefund = refundJournal.scope === refundScope ? refundJournal : null;
  useEffect(() => {
    let active = true;
    if (canCorrectDebt) void (async () => {
      try {
        const session = captureAdjustmentSession(user, activeTenant);
        const record = await pendingWebAdjustment(session);
        if (active) setRefundJournal({ scope: refundScope, present: Boolean(record), error: '' });
      } catch (failure) { if (active) setRefundJournal({ scope: refundScope, present: false, error: safeDisplayText(failure.message) }); }
    })();
    return () => { active = false; };
  }, [user, activeTenant, canCorrectDebt, refundScope, refundState]);

  // Customer Purchases & Debts Detail Modal
  const [cpDetailModalOpen, setCpDetailModalOpen] = useState(false);
  const [selectedCpDetail, setSelectedCpDetail] = useState(null);
  const [cpDetailTab, setCpDetailTab] = useState('debt_sales'); // 'debt_sales' | 'all_sales' | 'payments' | 'legacy'
  // Invoice A4 Modal
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [selectedInvoiceSale, setSelectedInvoiceSale] = useState(null);
  // Two views of one page: customers with their balances, or every payment (?bolim=tolovlar).
  const [searchParams, setSearchParams] = useSearchParams();
  const section = searchParams.get('bolim') === 'tolovlar' ? 'journal' : 'customers';
  const showSection = next => setSearchParams(previous => {
    const params = new URLSearchParams(previous);
    if (next === 'journal') params.set('bolim', 'tolovlar');
    else params.delete('bolim');
    return params;
  }, { replace: true });

  const search = useDebouncedValue(counterpartySearch.trim());
  const showingArchive = counterpartyFilter === 'archived';
  const listParams = showingArchive ? { search, active: 'false' } : { search, balance_status: counterpartyFilter };
  const list = usePaginatedList(salesApi.getCounterparties, listParams, { tenantId: activeTenant?.id });
  const counterparties = list.items;
  const loading = list.loading;
  const loadCounterparties = list.refresh;
  const fetchDetailSales = useCallback((params, options) => salesApi.getCounterpartySales(selectedCpDetail?.id, params, options), [selectedCpDetail?.id]);
  const fetchDetailPayments = useCallback((params, options) => salesApi.getCounterpartyPayments(selectedCpDetail?.id, params, options), [selectedCpDetail?.id]);
  const detailSales = usePaginatedList(fetchDetailSales,
    { counterparty_id: selectedCpDetail?.id, payment_type: cpDetailTab === 'debt_sales' ? 'debt' : '' },
    { tenantId: activeTenant?.id, enabled: cpDetailModalOpen && Boolean(selectedCpDetail) });
  const detailPayments = usePaginatedList(fetchDetailPayments, { counterparty_id: selectedCpDetail?.id },
    { tenantId: activeTenant?.id, enabled: cpDetailModalOpen && cpDetailTab === 'payments' && Boolean(selectedCpDetail) });
  // The customer's receipts from the old program ("Eski savdolar"), found by their name.
  const legacyCustomer = String(selectedCpDetail?.name || '').trim();
  const legacyReceipts = usePaginatedList(salesApi.getLegacySales, { customer: legacyCustomer },
    { tenantId: activeTenant?.id, enabled: cpDetailModalOpen && Boolean(legacyCustomer) });
  const cpDetailSales = detailSales.items;
  const cpDetailPayments = detailPayments.items;
  const loadingCpDetailSales = detailSales.loading;
  const loadingCpDetailPayments = detailPayments.loading;
  const cpSalesSummary = detailSales.summary || {};
  useEffect(() => {
    const error = list.error || detailSales.error || detailPayments.error;
    if (error) toast.error(error.message);
  }, [list.error, detailSales.error, detailPayments.error, toast]);

  // Create Counterparty
  const handleCreateCounterparty = async (e) => {
    e.preventDefault();
    if (!newCpName.trim()) {
      toast.warning('Mijoz ismini kiriting');
      return;
    }
    setSubmittingCp(true);
    try {
      const data = {
        name: newCpName.trim(),
        phone_number: newCpPhone.trim(),
        phone_number_2: newCpPhone2.trim(),
        target_tenant_code: newCpCode.trim(),
        note: newCpNote.trim(),
        debt_due_date: newCpDueDate || null,
      };
      const openingUzs = Number(newCpOpeningUzs) || 0, openingUsd = Number(newCpOpeningUsd) || 0;
      if (!editingCp && canSetOpeningDebt) {
        if (openingUzs) data.opening_debt_uzs = String(newCpOpeningUzs);
        if (openingUsd) data.opening_debt_usd = String(newCpOpeningUsd);
      }
      if (editingCp) {
        const saved = await salesApi.updateCounterparty(editingCp.id, {
          name: data.name, phone_number: data.phone_number, phone_number_2: data.phone_number_2, note: data.note, debt_due_date: data.debt_due_date,
        });
        if (saved?.id && selectedCpDetail?.id === saved.id) setSelectedCpDetail(saved);
      } else await salesApi.createCounterparty(data);
      const opening = [openingUzs && `${formatNumber(openingUzs)} UZS`, openingUsd && formatUSD(openingUsd)].filter(Boolean);
      const openingSent = data.opening_debt_uzs !== undefined || data.opening_debt_usd !== undefined;
      toast.success(editingCp
        ? 'Mijoz ma’lumotlari saqlandi'
        : openingSent ? `Mijoz qo‘shildi, boshlang‘ich qarz: ${opening.join(' + ')}` : 'Mijoz qo‘shildi');
      window.dispatchEvent(new CustomEvent('refresh_notifications'));
      setEditingCp(null);
      setNewCpCode('');
      setNewCpModalOpen(false);
      setNewCpName('');
      setNewCpPhone('');
      setNewCpPhone2('');
      setNewCpNote('');
      setNewCpDueDate('');
      setNewCpOpeningUzs('');
      setNewCpOpeningUsd('');
      loadCounterparties();
    } catch (err) {
      toast.error(err.message || 'Mijozni saqlab bo‘lmadi');
    } finally {
      setSubmittingCp(false);
    }
  };

  // Open Counterparty Purchases & Debts Detail Modal
  const handleOpenCounterpartyPurchases = (cp, initialTab = 'debt_sales') => {
    setSelectedCpDetail(cp);
    setCpDetailTab(initialTab);
    setCpDetailModalOpen(true);
    detailSales.refresh();
    detailPayments.refresh();
  };

  // Record Debt Payment
  const handleOpenDebtPayment = (cp) => {
    setSelectedCp(cp);
    setPaymentAmount('');
    setPaymentCurrency('UZS');
    setPaymentBranchId(String(activeTenant?.id || (tenants.length > 0 ? tenants[0]?.id : '')));
    setPaymentNote('');
    setPaymentType('cash');
    setPaymentRequestKey(crypto.randomUUID());
    setDebtModalOpen(true);
  };

  // Add / edit / archive / restore / delete a customer.
  const openNewCustomer = () => {
    setEditingCp(null); setNewCpName(''); setNewCpPhone(''); setNewCpPhone2(''); setNewCpNote(''); setNewCpDueDate(''); setNewCpCode('');
    setNewCpOpeningUzs(''); setNewCpOpeningUsd(''); setNewCpModalOpen(true);
  };
  const openEditCustomer = (cp) => {
    setEditingCp(cp); setNewCpName(cp.name); setNewCpPhone(cp.phone_number || '');
    setNewCpPhone2(cp.phone_number_2 || ''); setNewCpNote(cp.note || ''); setNewCpDueDate(cp.debt_due_date || ''); setNewCpCode(''); setNewCpModalOpen(true);
  };
  const balanceOpen = (cp) => Number(cp.debt_balance_uzs || 0) !== 0 || Number(cp.debt_balance_usd || 0) !== 0;
  const handleArchiveCustomer = async (cp) => {
    if (balanceOpen(cp)) {
      toast.warning(`${cp.name}: avval qarz yoki ortiqcha to‘lovni yoping, keyin arxivlang.`);
      return;
    }
    if (!await confirm({
      title: 'Mijozni arxivlash',
      message: `${cp.name} arxivga olinadi: ro‘yxatda va kassada ko‘rinmaydi, cheklari va to‘lov tarixi to‘liq saqlanadi. Xohlagan payt «Arxiv» bo‘limidan qaytarasiz.`,
      confirmText: 'Arxivlash', cancelText: 'Bekor qilish',
    })) return;
    try {
      await salesApi.deleteCounterparty(cp.id);
      setDeletingCp(null);
      if (cpDetailModalOpen && selectedCpDetail?.id === cp.id) setCpDetailModalOpen(false);
      await loadCounterparties();
      toast.success(`${cp.name} arxivlandi`);
    } catch (error) { toast.error(error.message); }
  };
  const handleRestoreCustomer = async (cp) => {
    try {
      await salesApi.restoreCounterparty(cp.id);
      await loadCounterparties();
      toast.success(`${cp.name} arxivdan qaytarildi`);
    } catch (error) { toast.error(error.message); }
  };
  const handleCustomerDeleted = async (result) => {
    const name = deletingCp?.name || result?.name || 'Mijoz';
    if (cpDetailModalOpen && selectedCpDetail?.id === deletingCp?.id) setCpDetailModalOpen(false);
    setDeletingCp(null);
    await loadCounterparties();
    toast.success(`${name} butunlay o‘chirildi`);
  };

  useWorkspaceAction(({ action, search, id, signal }) => {
    if (search !== null) { setCounterpartySearch(search); setCounterpartyFilter('all'); }
    if (action === 'new_customer' && canManageCp) openNewCustomer();
    if (action === 'archive') setCounterpartyFilter('archived');
    if (action === 'import' && canManageCp) setImportModalOpen(true);
    if (id) salesApi.getCounterparty(id, { signal }).then(cp => {
      if (signal.aborted) return;
      if (action === 'debt_payment') handleOpenDebtPayment(cp);
      else handleOpenCounterpartyPurchases(cp);
    }).catch(error => { if (!signal.aborted) toast.error(error.message); });
  });

  const handleConfirmDebtPayment = async (e) => {
    e.preventDefault();
    if (!paymentAmount || parseFloat(paymentAmount) <= 0) {
      showFormErrors(e.currentTarget, { amount: 'To‘lov summasi noldan katta bo‘lishi kerak.' });
      toast.warning('To‘lov summasini kiriting');
      return;
    }
    setSubmittingPayment(true);
    try {
      await salesApi.recordDebtPayment(selectedCp.id, {
        amount: parseFloat(paymentAmount),
        currency: paymentCurrency,
        payment_type: paymentType, idempotency_key: paymentRequestKey,
        branch_id: paymentBranchId ? parseInt(paymentBranchId, 10) : undefined,
        note: paymentNote,
      });
      toast.success('Qarz to‘lovi muvaffaqiyatli qabul qilindi!');
      setDebtModalOpen(false);
      loadCounterparties();
      if (cpDetailModalOpen && selectedCpDetail && selectedCpDetail.id === selectedCp.id) {
        handleOpenCounterpartyPurchases(selectedCp, cpDetailTab);
      }
    } catch (err) {
      toast.error(err.message || 'To‘lovni qabul qilishda xatolik');
    } finally {
      setSubmittingPayment(false);
    }
  };

  // The modal owns its quote, original request key and durable acknowledgement.
  const handleOpenRefundCredit = (cp = null) => {
    if (!canCorrectDebt) { toast.warning('Mijoz haqqini qaytarish uchun do‘kon egasi vakolati kerak.'); return; }
    setRefundState({ customer: cp, actorId: user.id, tenantId: activeTenant.id, generation: getAuthenticationGeneration() });
  };

  // A journal row opens the customer's own history on its payments tab.
  const handleOpenJournalCustomer = (id) => {
    salesApi.getCounterparty(id)
      .then(cp => handleOpenCounterpartyPurchases(cp, 'payments'))
      .catch(error => toast.error(error.message));
  };

  const handleOpenInvoice = (sale) => {
    setSelectedInvoiceSale(sale);
    setInvoiceModalOpen(true);
  };

  const summary = list.summary || {};
  const totalDebtUzs = Number(summary.total_debt_uzs || 0);
  const totalDebtUsd = Number(summary.total_debt_usd || 0);
  const totalCreditUzs = Number(summary.total_credit_uzs || 0);
  const debtorsCount = summary.debtors_count || 0;
  const creditCount = summary.credit_count || 0;
  const settledCount = summary.settled_count || 0;
  const filteredCounterparties = counterparties;

  // Branch Options for Select
  const branchOptions = useMemo(() => {
    if (!Array.isArray(tenants) || tenants.length === 0) {
      if (activeTenant) {
        return [{ value: String(activeTenant.id), label: activeTenant.name || 'Asosiy filial' }];
      }
      return [{ value: '', label: 'Asosiy filial' }];
    }
    return tenants.map((t) => ({
      value: String(t.id),
      label: `${t.name}${String(t.id) === String(activeTenant?.id) ? ' (Joriy faol)' : ''}`,
    }));
  }, [tenants, activeTenant]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {canCorrectDebt && (pendingRefund?.present || pendingRefund?.error) && <div className="glass-card" role="status" style={{ padding: 16, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}><span>{pendingRefund.error || 'Oldingi qaytarish natijasi tekshirilishi kerak. Asl yozuv saqlangan.'}</span><button type="button" className="btn btn-secondary" onClick={() => handleOpenRefundCredit()}>Oldingi qaytarishni tekshirish</button></div>}
      {/* Top KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>
        <div className="glass-card" style={{ padding: '16px 20px' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Jami Nasiya (UZS)
          </div>
          <div style={{ fontSize: 20, fontWeight: 800, color: totalDebtUzs > 0 ? 'var(--accent-rose)' : 'var(--text-primary)', marginTop: 4 }}>
            {formatNumber(totalDebtUzs)} UZS
          </div>
          <div style={{ fontSize: 12, color: totalDebtUzs > 0 ? 'var(--accent-rose)' : 'var(--accent-amber)', marginTop: 4, fontWeight: 600 }}>
            {debtorsCount} nafar qarzdor mijoz
          </div>
        </div>

        <div className="glass-card" style={{ padding: '16px 20px' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Jami Nasiya (USD)
          </div>
          <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--text-primary)', marginTop: 4 }}>
            {formatUSD(totalDebtUsd)}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            Valyuta hisobidagi qarzlar
          </div>
        </div>

        <div className="glass-card" style={{ padding: '16px 20px' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Mijoz Haqqi (Ortiqcha to‘lov)
          </div>
          <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--accent-emerald)', marginTop: 4 }}>
            +{formatNumber(totalCreditUzs)} UZS
          </div>
          <div style={{ fontSize: 12, color: 'var(--accent-emerald)', marginTop: 4, fontWeight: 600 }}>
            {creditCount} nafar mijoz haqqi bor
          </div>
        </div>

        <div className="glass-card" style={{ padding: '16px 20px' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Hisobi Tozalar
          </div>
          <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--text-secondary)', marginTop: 4 }}>
            {settledCount} nafar
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            Qarzsiz va to‘liq to‘langan
          </div>
        </div>
      </div>

      <div className="glass-card" role="tablist" aria-label="Nasiya bo‘limi" style={{ padding: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {[['customers', 'Mijozlar va qarzlar', BookUser], ['journal', 'Qarz to‘lovlari jurnali', History]].map(([value, label, Icon]) => (
          <button key={value} type="button" role="tab" aria-selected={section === value}
            className={section === value ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '6px 14px' }}
            onClick={() => showSection(value)}>
            <Icon size={15} /> {label}
          </button>
        ))}
      </div>

      {section === 'journal' && <DebtPaymentJournal onOpenCustomer={handleOpenJournalCustomer} />}

      {/* Control & Search Bar */}
      {section === 'customers' && <div
        className="glass-card"
        style={{
          padding: '16px 20px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        {/* Filter chips */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setCounterpartyFilter('all')}
            style={{
              padding: '7px 14px',
              borderRadius: 'var(--radius-xs)',
              border: 'none',
              background: counterpartyFilter === 'all' ? 'var(--primary)' : 'var(--bg-chip)',
              color: counterpartyFilter === 'all' ? 'var(--primary-foreground)' : 'var(--text-secondary)',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Barchasi ({summary.total_count || 0})
          </button>
          <button
            type="button"
            onClick={() => setCounterpartyFilter('debtors')}
            style={{
              padding: '7px 14px',
              borderRadius: 'var(--radius-xs)',
              border: 'none',
              background: counterpartyFilter === 'debtors' ? 'var(--primary)' : 'var(--bg-chip)',
              color: counterpartyFilter === 'debtors' ? 'var(--primary-foreground)' : 'var(--text-secondary)',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Qarzdorlar ({debtorsCount})
          </button>
          <button
            type="button"
            onClick={() => setCounterpartyFilter('credit')}
            style={{
              padding: '7px 14px',
              borderRadius: 'var(--radius-xs)',
              border: 'none',
              background: counterpartyFilter === 'credit' ? 'var(--accent-emerald)' : 'var(--bg-chip)',
              color: counterpartyFilter === 'credit' ? 'var(--on-success)' : 'var(--text-secondary)',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Haqqi Borlar ({creditCount})
          </button>
          <button
            type="button"
            onClick={() => setCounterpartyFilter('settled')}
            style={{
              padding: '7px 14px',
              borderRadius: 'var(--radius-xs)',
              border: 'none',
              background: counterpartyFilter === 'settled' ? 'var(--primary)' : 'var(--bg-chip)',
              color: counterpartyFilter === 'settled' ? 'var(--primary-foreground)' : 'var(--text-secondary)',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Hisob Toza ({settledCount})
          </button>
          <button
            type="button"
            onClick={() => setCounterpartyFilter('archived')}
            title="Arxivlangan mijozlar: qaytarish yoki butunlay o‘chirish"
            style={{
              padding: '7px 14px',
              borderRadius: 'var(--radius-xs)',
              border: 'none',
              background: showingArchive ? 'var(--text-secondary)' : 'var(--bg-chip)',
              color: showingArchive ? 'var(--bg-card)' : 'var(--text-secondary)',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <Archive size={13} /> Arxiv ({summary.archived_count || 0})
          </button>
        </div>

        {/* Right side: Search + Add */}
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', width: 260 }}>
            <Search
              size={14}
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              type="text"
              placeholder="Mijoz nomi yoki telefoni..."
              value={counterpartySearch}
              onChange={(e) => setCounterpartySearch(e.target.value)}
              style={{
                width: '100%',
                padding: '8px 12px 8px 34px',
                borderRadius: 'var(--radius-xs)',
                border: '1px solid var(--border-card)',
                background: 'var(--bg-input)',
                color: 'var(--text-primary)',
                fontSize: 13,
                outline: 'none',
              }}
            />
          </div>

          <ExcelExportButton endpoint="/sales/counterparties/export/" params={listParams} filename="ilbi-qarzlar.xlsx" disabled={loading} />
          {canManageCp && <button type="button" className="btn btn-secondary" onClick={() => setImportModalOpen(true)}>
            <Upload size={15} /> <span>Fayldan yuklash</span>
          </button>}
          {canManageCp && <button
            type="button"
            data-add-customer
            onClick={openNewCustomer}
            style={{
              padding: '8px 16px',
              borderRadius: 'var(--radius-xs)',
              border: 'none',
              background: 'var(--primary)',
              color: 'var(--primary-foreground)',
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <UserPlus size={15} />
            <span>Mijoz qo‘shish</span>
          </button>}
        </div>
      </div>}

      {importModalOpen && <CounterpartyImportModal key={activeTenant?.id}
        onClose={() => setImportModalOpen(false)} onSuccess={loadCounterparties} />}

      {/* Counterparties Table */}
      {section === 'customers' && <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-responsive">
          <table className="table-actions" style={{ width: '100%', minWidth: 840, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
            <thead>
              <tr
                style={{
                  borderBottom: '1px solid var(--border-subtle)',
                  background: 'var(--bg-input)',
                  color: 'var(--text-muted)',
                  fontSize: 11,
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                }}
              >
                <th style={{ padding: '14px 20px', whiteSpace: 'nowrap' }}>Mijoz / Hamkor Nomi</th>
                <th style={{ padding: '14px 12px', whiteSpace: 'nowrap' }}>Telefon Raqami</th>
                <th style={{ padding: '14px 12px', whiteSpace: 'nowrap' }}>B2B Do‘kon Bog‘lanmasi</th>
                <th style={{ padding: '14px 12px', whiteSpace: 'nowrap' }}>Nasiya Qarz (UZS)</th>
                <th style={{ padding: '14px 12px', whiteSpace: 'nowrap' }}>Nasiya Qarz (USD)</th>
                <th style={{ padding: '14px 12px', whiteSpace: 'nowrap' }}>Oxirgi To‘lov</th>
                <th style={{ padding: '14px 20px', textAlign: 'right', whiteSpace: 'nowrap' }}>Amallar</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
                    <IlbiLoader label="Yuklanmoqda..." />
                  </td>
                </tr>
              ) : filteredCounterparties.length > 0 ? (
                filteredCounterparties.map((cp) => {
                  const debtUzs = Number(cp.debt_balance_uzs || 0);
                  const debtUsd = Number(cp.debt_balance_usd || 0);
                  const hasDebt = debtUzs > 0 || debtUsd > 0;
                  const hasCredit = debtUzs < 0 || debtUsd < 0;
                  const isSettled = debtUzs === 0 && debtUsd === 0;

                  return (
                    <tr
                      key={cp.id}
                      style={{
                        borderBottom: '1px solid var(--border-subtle)',
                        background: hasCredit ? 'rgba(21, 128, 61, 0.04)' : undefined,
                      }}
                    >
                      {/* Name */}
                      <td
                        onClick={() => handleOpenCounterpartyPurchases(cp, 'debt_sales')}
                        style={{
                          padding: '14px 20px',
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                          cursor: 'pointer',
                        }}
                        title="Nasiya va xaridlar tafsilotini ko‘rish uchun bosing"
                      >
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ color: 'var(--primary)', borderBottom: '1px dashed var(--primary)' }}>
                            {cp.name}
                          </span>
                          {cp.is_active === false && (
                            <span style={{
                              fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 4,
                              background: 'var(--bg-chip)', color: 'var(--text-secondary)',
                              display: 'inline-flex', alignItems: 'center', gap: 4,
                            }}>
                              <Archive size={11} /> Arxivda
                            </span>
                          )}
                          {hasDebt && (
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 700,
                                padding: '2px 7px',
                                borderRadius: 4,
                                background: 'rgba(var(--danger-rgb), 0.12)',
                                color: 'var(--accent-rose)',
                                border: '1px solid rgba(var(--danger-rgb), 0.25)',
                              }}
                            >
                              Qarzdor
                            </span>
                          )}
                          {hasCredit && (
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 700,
                                padding: '2px 7px',
                                borderRadius: 4,
                                background: 'rgba(21, 128, 61, 0.14)',
                                color: '#15803d',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                              }}
                            >
                              <Sparkles size={11} /> Haqqi bor
                            </span>
                          )}
                          {isSettled && (
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 600,
                                padding: '2px 6px',
                                borderRadius: 4,
                                background: 'var(--bg-chip)',
                                color: 'var(--text-muted)',
                              }}
                            >
                              Hisob toza
                            </span>
                          )}
                        </div>
                        {cp.note && <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{cp.note}</div>}
                        {cp.debt_due_date && <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-secondary)', marginTop: 4 }}>
                          <Clock size={12} /> Qaytarish: {cp.debt_due_date.split('-').reverse().join('.')}
                        </div>}
                      </td>

                      {/* Phone */}
                      <td style={{ padding: '14px 12px', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>
                        {cp.phone_number || '—'}
                        {cp.phone_number_2 && <div style={{ marginTop: 2 }}>{cp.phone_number_2}</div>}
                      </td>

                      {/* B2B target */}
                      <td style={{ padding: '14px 12px', color: 'var(--text-secondary)' }}>
                        {cp.target_tenant_name ? (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              padding: '2px 8px',
                              borderRadius: 4,
                              background: 'var(--primary-light)',
                              color: 'var(--primary)',
                              fontSize: 12,
                              fontWeight: 700,
                            }}
                          >
                            <Building size={12} /> {cp.target_tenant_name}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>

                      {/* Debt UZS */}
                      <td style={{ padding: '14px 12px' }}>
                        {debtUzs > 0 ? (
                          <div>
                            <div style={{ fontWeight: 800, color: 'var(--accent-rose)', fontSize: 13.5 }}>
                              {formatNumber(debtUzs)} UZS
                            </div>
                            <div style={{ fontSize: 10, color: 'var(--accent-rose)', opacity: 0.85, fontWeight: 600 }}>Mijoz qarzi</div>
                          </div>
                        ) : debtUzs < 0 ? (
                          <div>
                            <div style={{ fontWeight: 800, color: 'var(--accent-emerald)', display: 'flex', alignItems: 'center', gap: 4 }}>
                              +{formatNumber(Math.abs(debtUzs))} UZS
                            </div>
                            <div style={{ fontSize: 10.5, color: 'var(--accent-emerald)', fontWeight: 600 }}>Mijoz haqqi bor</div>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>0 UZS</span>
                        )}
                      </td>

                      {/* Debt USD */}
                      <td style={{ padding: '14px 12px' }}>
                        {debtUsd > 0 ? (
                          <div>
                            <div style={{ fontWeight: 800, color: 'var(--accent-rose)', fontSize: 13.5 }}>
                              {formatUSD(debtUsd)}
                            </div>
                            <div style={{ fontSize: 10, color: 'var(--accent-rose)', opacity: 0.85, fontWeight: 600 }}>Mijoz qarzi</div>
                          </div>
                        ) : debtUsd < 0 ? (
                          <div>
                            <div style={{ fontWeight: 800, color: 'var(--accent-emerald)', display: 'flex', alignItems: 'center', gap: 4 }}>
                              +{formatUSD(Math.abs(debtUsd))}
                            </div>
                            <div style={{ fontSize: 10.5, color: 'var(--accent-emerald)', fontWeight: 600 }}>Mijoz haqqi bor</div>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>$0.00</span>
                        )}
                      </td>

                      {/* Last Payment */}
                      <td style={{ padding: '14px 12px', minWidth: 170 }}>
                        {cp.last_payment ? (
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span style={{ fontWeight: 800, color: cp.last_payment.is_correction ? 'var(--accent-amber)' : 'var(--accent-emerald)', fontSize: 13.5 }}>
                                {debtPaymentText(cp.last_payment, formatNumber)}
                              </span>
                              {cp.last_payment.currency === 'USD' && (
                                <span
                                  style={{
                                    fontSize: 10,
                                    fontWeight: 700,
                                    padding: '1px 5px',
                                    borderRadius: 4,
                                    background: 'rgba(59, 130, 246, 0.12)',
                                    color: 'var(--primary)',
                                    border: '1px solid rgba(59, 130, 246, 0.25)',
                                  }}
                                >
                                  Valyuta
                                </span>
                              )}
                            </div>

                            {/* Show conversion note / note */}
                            {cp.last_payment.note ? (
                              <div
                                style={{
                                  fontSize: 11,
                                  color: 'var(--text-secondary)',
                                  marginTop: 3,
                                  lineHeight: 1.35,
                                  maxWidth: 260,
                                  whiteSpace: 'normal',
                                  background: 'var(--bg-card)',
                                  padding: '2px 6px',
                                  borderRadius: 4,
                                  border: '1px dashed var(--border-subtle)',
                                }}
                                title={cp.last_payment.note}
                              >
                                {cp.last_payment.note}
                              </div>
                            ) : cp.last_payment.exchange_rate != null && cp.last_payment.converted_amount_uzs != null ? (
                              <div
                                style={{
                                  fontSize: 10.5,
                                  color: 'var(--text-muted)',
                                  marginTop: 3,
                                  fontStyle: 'italic',
                                }}
                              >
                                (Kurs: 1 USD = {formatNumber(Number(cp.last_payment.exchange_rate))} UZS → {formatNumber(Number(cp.last_payment.converted_amount_uzs))} UZS so‘m qarzidan ayirildi)
                              </div>
                            ) : null}

                            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 3, display: 'flex', alignItems: 'center', gap: 4 }}>
                              <Clock size={10} />
                              <span>{formatDateTime(cp.last_payment.paid_at)}</span>
                              {cp.last_payment.branch_name && (
                                <span style={{ color: 'var(--primary)', fontWeight: 600 }}>
                                  · {cp.last_payment.branch_name}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>To‘lov yo‘q</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td style={{ padding: '14px 20px', textAlign: 'right' }}>
                        <div className="table-actions-wrap">
                          {canManageCp && cp.is_active !== false && <>
                            <button type="button" className="table-action-btn" data-customer-edit
                              title="Ism, telefon, izoh va qarz muddatini tahrirlash" aria-label={`${cp.name}: tahrirlash`}
                              onClick={() => openEditCustomer(cp)}>
                              <Pencil size={13} /> <span className="action-label-wide">Tahrirlash</span>
                            </button>
                            <button type="button" className="table-action-btn" data-customer-archive
                              title="Arxivlash: ro‘yxatdan olinadi, tarix saqlanadi, keyin qaytarsa bo‘ladi" aria-label={`${cp.name}: arxivlash`}
                              onClick={() => handleArchiveCustomer(cp)}>
                              <Archive size={13} /> <span className="action-label-wide">Arxivlash</span>
                            </button>
                          </>}
                          {canManageCp && cp.is_active === false && (
                            <button type="button" className="table-action-btn" data-customer-restore
                              title="Arxivdan qaytarish" aria-label={`${cp.name}: arxivdan qaytarish`}
                              onClick={() => handleRestoreCustomer(cp)}>
                              <ArchiveRestore size={13} /> <span>Qaytarish</span>
                            </button>
                          )}
                          {canDeleteCp && (
                            <button type="button" className="table-action-btn" data-customer-delete-open
                              title="Butunlay o‘chirish (qaytarib bo‘lmaydi)" aria-label={`${cp.name}: butunlay o‘chirish`}
                              style={{ color: 'var(--accent-rose)', borderColor: 'rgba(var(--danger-rgb), 0.3)' }}
                              onClick={() => setDeletingCp(cp)}>
                              <Trash2 size={13} /> <span className="action-label-wide">O‘chirish</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenCounterpartyPurchases(cp, 'debt_sales')}
                            style={{
                              padding: '6px 11px',
                              borderRadius: 'var(--radius-xs)',
                              border: '1px solid var(--border-card)',
                              background: 'var(--bg-card)',
                              color: 'var(--text-primary)',
                              fontSize: 12,
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                            }}
                            title="Nasiya tovarlari va xaridlar tarixi"
                          >
                            <ShoppingBag size={13} color="var(--accent-amber)" />
                            <span>Xaridlar</span>
                          </button>

                          {hasDebt ? (
                            <button
                              type="button"
                              onClick={() => handleOpenDebtPayment(cp)}
                              style={{
                                padding: '6px 12px',
                                borderRadius: 'var(--radius-xs)',
                                border: 'none',
                                background: 'var(--primary)',
                                color: 'var(--primary-foreground)',
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                              }}
                            >
                              <CreditCard size={13} />
                              <span>Qarz To‘lash</span>
                            </button>
                          ) : null}
                          {hasCredit && canCorrectDebt ? (
                            <button
                              type="button"
                              onClick={() => handleOpenRefundCredit(cp)}
                              style={{
                                padding: '6px 12px',
                                borderRadius: 'var(--radius-xs)',
                                border: 'none',
                                background: '#15803d',
                                color: '#ffffff',
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                              }}
                              title="Mijozga ortiqcha haqidan qisman yoki to‘liq qaytarish"
                            >
                              <RotateCcw size={13} />
                              <span>Haqni Qaytarish</span>
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
                    {showingArchive
                      ? 'Arxivda mijoz yo‘q'
                      : counterpartyFilter === 'all' && !search && canManageCp
                        ? <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                            <span>Hali mijoz qo‘shilmagan</span>
                            <button type="button" className="btn btn-primary" onClick={openNewCustomer}>
                              <UserPlus size={15} /> Mijoz qo‘shish
                            </button>
                          </div>
                        : 'Mijozlar topilmadi'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>}

      {/* Modal 1: Create Counterparty */}
      {section === 'customers' && <Pagination currentPage={list.page} totalItems={list.total} onPageChange={list.setPage} />}
      <Modal isOpen={newCpModalOpen} onClose={() => setNewCpModalOpen(false)} title={editingCp ? `Mijozni tahrirlash: ${editingCp.name}` : 'Yangi mijoz qo‘shish'}>
        <form onSubmit={handleCreateCounterparty} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <label htmlFor="debts-name" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
              Mijoz / Do‘kon Nomi <span style={{ color: 'var(--accent-rose)' }}>*</span>
            </label>
            <input
              id="debts-name"
              type="text"
              placeholder="Masalan: Sardor aka yoki Smartfon Savdo MCHJ"
              data-api-field="name" value={newCpName}
              onChange={(e) => setNewCpName(e.target.value)}
              required
              className="input-field"
            />
          </div>

          {!editingCp && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <label htmlFor="debts-target-tenant-code" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' }}>
                  B2B Hamkor Do‘kon Kodi
                </label>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>(ixtiyoriy)</span>
              </div>
              <input
                id="debts-target-tenant-code"
                type="text"
                className="input-field"
                data-api-field="target_tenant_code" value={newCpCode}
                maxLength={12}
                onChange={(event) => setNewCpCode(event.target.value.toUpperCase())}
                placeholder="Hamkor bergan public kod (masalan: T-ABCD12)"
              />
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                B2B hamkor bilan tovar va hisob-kitoblarni sinxronlashtirish uchun uning public kodini kiriting
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
            <div>
              <label htmlFor="debts-phone-number" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Telefon <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-muted)' }}>(ixtiyoriy)</span>
              </label>
              <PhoneInput
                id="debts-phone-number"
                placeholder="+998 90 123 45 67"
                data-api-field="phone_number" value={newCpPhone}
                onChange={(e) => setNewCpPhone(e.target.value)}
                className="input-field"
              />
            </div>
            <div>
              <label htmlFor="debts-phone-number-2" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Ikkinchi telefon <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-muted)' }}>(ixtiyoriy)</span>
              </label>
              <PhoneInput
                id="debts-phone-number-2"
                placeholder="+998 90 123 45 67"
                data-api-field="phone_number_2" value={newCpPhone2}
                onChange={(e) => setNewCpPhone2(e.target.value)}
                className="input-field"
              />
            </div>
          </div>

          <div>
            <label htmlFor="debts-note" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
              Qo‘shimcha Izoh
            </label>
            <input
              id="debts-note"
              type="text"
              placeholder="Masalan: Doimiy ulgurji hamkor, Abu Saxiy 3-qator"
              data-api-field="note" value={newCpNote}
              onChange={(e) => setNewCpNote(e.target.value)}
              className="input-field"
            />
          </div>

          {!editingCp && canSetOpeningDebt && (
            <div data-opening-debt style={{ padding: 14, borderRadius: 'var(--radius-xs)', border: '1px dashed var(--border-card)', background: 'var(--bg-input)' }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                Boshlang‘ich qarz <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-muted)' }}>(ixtiyoriy)</span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', margin: '4px 0 10px' }}>
                Savdosiz, avvaldan qolgan qarz (daftar yoki boshqa dastur). Kassaga tushum bo‘lib yozilmaydi; to‘lovlarda «Boshlang‘ich qarz» bo‘lib ko‘rinadi.
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label htmlFor="debts-opening-uzs" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>So‘mda (UZS)</label>
                  <PriceInput id="debts-opening-uzs" placeholder="Masalan: 250 000" min={0}
                    data-api-field="opening_debt_uzs" value={newCpOpeningUzs}
                    onChange={(e) => setNewCpOpeningUzs(e.target.value)} className="input-field" />
                </div>
                <div>
                  <label htmlFor="debts-opening-usd" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>Dollarda (USD)</label>
                  <PriceInput id="debts-opening-usd" placeholder="Masalan: 50" min={0}
                    data-api-field="opening_debt_usd" value={newCpOpeningUsd}
                    onChange={(e) => setNewCpOpeningUsd(e.target.value)} className="input-field" />
                </div>
              </div>
            </div>
          )}

          <DebtDueDateField value={newCpDueDate} onChange={setNewCpDueDate} />

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setNewCpModalOpen(false)}
            >
              Bekor qilish
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submittingCp}
            >
              {submittingCp ? 'Saqlanmoqda...' : 'Saqlash'}
            </button>
          </div>
        </form>
      </Modal>

      <CustomerDeleteModal key={deletingCp?.id ?? 'none'} customer={deletingCp} onClose={() => setDeletingCp(null)}
        onDeleted={handleCustomerDeleted} onArchive={handleArchiveCustomer} />

      {/* Modal 2: Record Debt Payment */}
      <Modal isOpen={debtModalOpen} onClose={() => setDebtModalOpen(false)} title={`Qarz To‘lovini Qabul Qilish (${selectedCp?.name})`}>
        <form onSubmit={handleConfirmDebtPayment} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Last payment info banner */}
          {selectedCp?.last_payment ? (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 'var(--radius-sm)',
                background: 'rgba(59, 130, 246, 0.08)',
                border: '1px solid rgba(59, 130, 246, 0.25)',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--primary)', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'flex', alignItems: 'center', gap: 6 }}>
                <History size={13} />
                <span>Oxirgi To‘lov Ma’lumoti</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                <div style={{ fontSize: 16, fontWeight: 800, color: selectedCp.last_payment.is_correction ? 'var(--accent-amber)' : 'var(--accent-emerald)' }}>
                  {debtPaymentText(selectedCp.last_payment, formatNumber)}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {formatDateTime(selectedCp.last_payment.paid_at)}
                </div>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 2 }}>
                {selectedCp.last_payment.branch_name && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Building size={11} /> Filial: <strong style={{ color: 'var(--text-primary)' }}>{selectedCp.last_payment.branch_name}</strong>
                  </span>
                )}
                {selectedCp.last_payment.recorded_by_name && (
                  <span>Qabul qildi: <strong>{selectedCp.last_payment.recorded_by_name}</strong></span>
                )}
                {selectedCp.last_payment.note && (
                  <div style={{ width: '100%', fontSize: 11.5, color: 'var(--text-primary)', background: 'var(--bg-card)', padding: '5px 8px', borderRadius: 4, marginTop: 4, border: '1px dashed var(--border-subtle)' }}>
                    💬 <strong>Hisobot / Izoh:</strong> {selectedCp.last_payment.note}
                  </div>
                )}
                {selectedCp.last_payment.exchange_rate != null && selectedCp.last_payment.converted_amount_uzs != null && !selectedCp.last_payment.note?.includes('Kurs:') && (
                  <div style={{ width: '100%', fontSize: 11.5, color: 'var(--primary)', background: 'rgba(59, 130, 246, 0.08)', padding: '5px 8px', borderRadius: 4, marginTop: 4 }}>
                    💱 <strong>Valyuta hisobi:</strong> (Kurs: 1 USD = {formatNumber(Number(selectedCp.last_payment.exchange_rate))} UZS → {formatNumber(Number(selectedCp.last_payment.converted_amount_uzs))} UZS so‘m qarzidan ayirilgan)
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-card)',
                border: '1px dashed var(--border-subtle)',
                fontSize: 12,
                color: 'var(--text-muted)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <History size={13} />
              <span>Ushbu mijoz bo‘yicha avval to‘lovlar amalga oshirilmagan</span>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <div>
              <label htmlFor="debts-amount" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                To‘lov Summasi <span style={{ color: 'var(--accent-rose)' }}>*</span>
              </label>
              <PriceInput
                id="debts-amount"
                placeholder="Masalan: 500 000"
                data-api-field="amount" value={paymentAmount}
                onChange={(e) => setPaymentAmount(e.target.value)}
                required
                className="input-field"
              />
            </div>
            <div>
              <label id="debts-currency-label" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Valyuta <span style={{ color: 'var(--accent-rose)' }}>*</span>
              </label>
              <CustomSelect
                aria-labelledby="debts-currency-label"
                data-api-field="currency" value={paymentCurrency}
                onChange={(val) => setPaymentCurrency(val)}
                options={[
                  { value: 'UZS', label: 'UZS (So‘m)' },
                  { value: 'USD', label: 'USD (Dollar)' },
                ]}
                fullWidth
              />
            </div>

            <div>
              <label id="debts-payment-type-label" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                To‘lov Turi <span style={{ color: 'var(--accent-rose)' }}>*</span>
              </label>
              <CustomSelect
                aria-labelledby="debts-payment-type-label"
                data-api-field="payment_type" value={paymentType}
                onChange={setPaymentType}
                options={[
                  { value: 'cash', label: 'Naqd pul' },
                  { value: 'card', label: 'Bank karta' },
                ]}
                fullWidth
              />
            </div>

            <div>
              <label id="debts-branch-id-label" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Qaysi Filialga *
              </label>
              <CustomSelect
                aria-labelledby="debts-branch-id-label"
                data-api-field="branch_id" value={paymentBranchId}
                onChange={(val) => setPaymentBranchId(val)}
                options={branchOptions}
                fullWidth
              />
            </div>
          </div>

          {paymentCurrency === 'USD' && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 'var(--radius-xs)',
                background: 'rgba(59, 130, 246, 0.08)',
                border: '1px solid rgba(59, 130, 246, 0.25)',
                fontSize: 12.5,
                color: 'var(--text-secondary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span>💱</span>
                <span>
                  Do‘kon kursi (1 USD = <strong>{paymentUsdRate > 0 ? formatNumber(paymentUsdRate) : '—'} UZS</strong>)
                </span>
              </span>
              <span style={{ fontWeight: 800, color: 'var(--accent-rose)' }}>
                {paymentUsdRate > 0
                  ? `~${formatNumber(remainingPaymentUsd * paymentUsdRate)} UZS so‘m qarzidan ayiriladi`
                  : 'Kursni olishning imkoni bo‘lmadi. Qayta urinib ko‘ring.'}
              </span>
            </div>
          )}

          <div>
            <label htmlFor="debts-note-2" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
              Izoh / Kassa kvitansiyasi
            </label>
            <input
              id="debts-note-2"
              type="text"
              className="input-field"
              placeholder="Masalan: Kassa orqali naqd berildi"
              data-api-field="note" value={paymentNote}
              onChange={(e) => setPaymentNote(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setDebtModalOpen(false)}
            >
              Bekor qilish
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submittingPayment}
            >
              {submittingPayment ? 'Qabul qilinmoqda...' : 'To‘lovni Saqlash'}
            </button>
          </div>
        </form>
      </Modal>

      <CreditRefundModal state={refundState} onClose={() => setRefundState(null)} onDone={async result => {
        const session = captureAdjustmentSession(user, activeTenant);
        const latest = await salesApi.getCounterparty(result.counterparty);
        session.assertCurrent();
        await loadCounterparties(); session.assertCurrent();
        if (cpDetailModalOpen && selectedCpDetail?.id === result.counterparty) {
          setSelectedCpDetail(latest);
          if (cpDetailTab === 'payments') await detailPayments.refresh();
        }
        session.assertCurrent(); setRefundJournal({ scope: refundScope, present: false, error: '' }); setRefundState(null);
        toast.success('Mijozga haq qaytarish serverda tasdiqlandi.');
      }} />

      {/* Modal 4: Customer Purchases & Debt History */}
      <Modal
        isOpen={cpDetailModalOpen}
        onClose={() => setCpDetailModalOpen(false)}
        title={`Mijoz Nasiya & Xarid Tarixi — ${selectedCpDetail?.name || ''}`}
        maxWidth={900}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {selectedCpDetail?.debt_due_date && <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13 }}>
            Qarzni qaytarish sanasi: <strong>{selectedCpDetail.debt_due_date.split('-').reverse().join('.')}</strong>
          </p>}
          {/* Summary Card */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 12,
              padding: 14,
              borderRadius: 'var(--radius-sm)',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-card)',
            }}
          >
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Mijoz Ma‘lumotlari
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', marginTop: 2 }}>
                {selectedCpDetail?.name}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2, fontFamily: 'monospace' }}>
                {customerPhones(selectedCpDetail) || 'Telefon kiritilmagan'}
              </div>
              {selectedCpDetail?.note && (
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2, fontStyle: 'italic' }}>
                  {selectedCpDetail.note}
                </div>
              )}
            </div>

            <div>
              <div style={{ fontSize: 11, color: Number(selectedCpDetail?.debt_balance_uzs || 0) < 0 ? 'var(--accent-emerald)' : Number(selectedCpDetail?.debt_balance_uzs || 0) > 0 ? 'var(--accent-rose)' : 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 700 }}>
                {Number(selectedCpDetail?.debt_balance_uzs || 0) < 0 ? 'Mijoz Haqqi (UZS)' : 'Nasiya Qarzi (UZS)'}
              </div>
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 800,
                  color: Number(selectedCpDetail?.debt_balance_uzs || 0) > 0 ? 'var(--accent-rose)' : Number(selectedCpDetail?.debt_balance_uzs || 0) < 0 ? 'var(--accent-emerald)' : 'var(--text-secondary)',
                  marginTop: 3,
                }}
              >
                {Number(selectedCpDetail?.debt_balance_uzs || 0) < 0
                  ? `+${formatNumber(Math.abs(Number(selectedCpDetail?.debt_balance_uzs || 0)))} UZS`
                  : `${formatNumber(Number(selectedCpDetail?.debt_balance_uzs || 0))} UZS`}
              </div>
              <div style={{ fontSize: 11, color: Number(selectedCpDetail?.debt_balance_uzs || 0) < 0 ? 'var(--accent-emerald)' : Number(selectedCpDetail?.debt_balance_uzs || 0) > 0 ? 'var(--accent-rose)' : 'var(--text-muted)', marginTop: 2, fontWeight: Number(selectedCpDetail?.debt_balance_uzs || 0) !== 0 ? 600 : 400 }}>
                {Number(selectedCpDetail?.debt_balance_uzs || 0) < 0 ? 'Mijoz haqqi (ortiqcha to‘lov)' : Number(selectedCpDetail?.debt_balance_uzs || 0) > 0 ? 'Mijoz qarzi' : 'Joriy so‘m balansi'}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, color: Number(selectedCpDetail?.debt_balance_usd || 0) < 0 ? 'var(--accent-emerald)' : Number(selectedCpDetail?.debt_balance_usd || 0) > 0 ? 'var(--accent-rose)' : 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 700 }}>
                {Number(selectedCpDetail?.debt_balance_usd || 0) < 0 ? 'Mijoz Haqqi (USD)' : 'Nasiya Qarzi (USD)'}
              </div>
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 800,
                  color: Number(selectedCpDetail?.debt_balance_usd || 0) > 0 ? 'var(--accent-rose)' : Number(selectedCpDetail?.debt_balance_usd || 0) < 0 ? 'var(--accent-emerald)' : 'var(--text-secondary)',
                  marginTop: 3,
                }}
              >
                {Number(selectedCpDetail?.debt_balance_usd || 0) < 0
                  ? `+${formatUSD(Math.abs(Number(selectedCpDetail?.debt_balance_usd || 0)))}`
                  : formatUSD(selectedCpDetail?.debt_balance_usd)}
              </div>
              <div style={{ fontSize: 11, color: Number(selectedCpDetail?.debt_balance_usd || 0) < 0 ? 'var(--accent-emerald)' : Number(selectedCpDetail?.debt_balance_usd || 0) > 0 ? 'var(--accent-rose)' : 'var(--text-muted)', marginTop: 2, fontWeight: Number(selectedCpDetail?.debt_balance_usd || 0) !== 0 ? 600 : 400 }}>
                {Number(selectedCpDetail?.debt_balance_usd || 0) < 0 ? 'Mijoz haqqi (ortiqcha to‘lov)' : Number(selectedCpDetail?.debt_balance_usd || 0) > 0 ? 'Mijoz qarzi' : 'Joriy dollar balansi'}
              </div>
            </div>

            {/* Last payment stat card */}
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 700 }}>
                Oxirgi To‘lov
              </div>
              {selectedCpDetail?.last_payment ? (
                <>
                  <div style={{ fontSize: 16, fontWeight: 800, color: selectedCpDetail.last_payment.is_correction ? 'var(--accent-amber)' : 'var(--accent-emerald)', marginTop: 3 }}>
                    {debtPaymentText(selectedCpDetail.last_payment, formatNumber)}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                    {formatDate(selectedCpDetail.last_payment.paid_at)}
                    {selectedCpDetail.last_payment.branch_name ? ` · ${selectedCpDetail.last_payment.branch_name}` : ''}
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
                  To‘lov qilinmagan
                </div>
              )}
            </div>
          </div>

          <DebtLimitCard
            key={selectedCpDetail?.id}
            customer={selectedCpDetail}
            onSaved={(limit) => {
              setSelectedCpDetail((current) => (current ? { ...current, debt_limit_uzs: limit } : current));
              loadCounterparties();
            }}
          />

          {/* Action buttons inside header */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            {canCorrectDebt && (Number(selectedCpDetail?.debt_balance_uzs || 0) < 0 || Number(selectedCpDetail?.debt_balance_usd || 0) < 0) ? (
              <button
                type="button"
                onClick={() => handleOpenRefundCredit(selectedCpDetail)}
                style={{
                  padding: '8px 16px',
                  borderRadius: 'var(--radius-xs)',
                  border: 'none',
                  background: 'var(--accent-emerald)',
                  color: 'var(--on-success)',
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Sparkles size={14} />
                <span>Haqni Qaytarish</span>
              </button>
            ) : null}
            {(Number(selectedCpDetail?.debt_balance_uzs || 0) > 0 || Number(selectedCpDetail?.debt_balance_usd || 0) > 0) ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedCp(selectedCpDetail);
                  setPaymentAmount('');
                  setPaymentCurrency('UZS');
                  setPaymentBranchId(String(activeTenant?.id || (tenants.length > 0 ? tenants[0]?.id : '')));
                  setPaymentNote('');
                  setDebtModalOpen(true);
                }}
                style={{
                  padding: '8px 16px',
                  borderRadius: 'var(--radius-xs)',
                  border: 'none',
                  background: 'var(--primary)',
                  color: 'var(--primary-foreground)',
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <CreditCard size={14} />
                <span>Qarz To‘lash</span>
              </button>
            ) : null}
          </div>

          {/* Tab buttons */}
          <div
            style={{
              display: 'flex',
              gap: 8,
              borderBottom: '1px solid var(--border-subtle)',
              paddingBottom: 8,
            }}
          >
            <button
              type="button"
              onClick={() => setCpDetailTab('debt_sales')}
              style={{
                padding: '7px 14px',
                borderRadius: 'var(--radius-xs)',
                border: 'none',
                background: cpDetailTab === 'debt_sales' ? 'var(--primary)' : 'var(--bg-chip)',
                color: cpDetailTab === 'debt_sales' ? 'var(--primary-foreground)' : 'var(--text-secondary)',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <ShoppingBag size={13} />
              <span>Nasiya Xaridlari</span>
              <span
                style={{
                  padding: '1px 6px',
                  borderRadius: 'var(--radius-full)',
                  background: cpDetailTab === 'debt_sales' ? 'rgba(255,255,255,0.25)' : 'var(--bg-card)',
                  fontSize: 11,
                }}
              >
                {cpSalesSummary.debt_sales_count}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setCpDetailTab('all_sales')}
              style={{
                padding: '7px 14px',
                borderRadius: 'var(--radius-xs)',
                border: 'none',
                background: cpDetailTab === 'all_sales' ? 'var(--primary)' : 'var(--bg-chip)',
                color: cpDetailTab === 'all_sales' ? 'var(--primary-foreground)' : 'var(--text-secondary)',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Receipt size={13} />
              <span>Barcha Xaridlar</span>
              <span
                style={{
                  padding: '1px 6px',
                  borderRadius: 'var(--radius-full)',
                  background: cpDetailTab === 'all_sales' ? 'rgba(255,255,255,0.25)' : 'var(--bg-card)',
                  fontSize: 11,
                }}
              >
                {cpSalesSummary.total_sales_count}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setCpDetailTab('payments')}
              style={{
                padding: '7px 14px',
                borderRadius: 'var(--radius-xs)',
                border: 'none',
                background: cpDetailTab === 'payments' ? 'var(--primary)' : 'var(--bg-chip)',
                color: cpDetailTab === 'payments' ? 'var(--primary-foreground)' : 'var(--text-secondary)',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <History size={13} />
              <span>To‘lovlar Tarixi</span>
              <span
                style={{
                  padding: '1px 6px',
                  borderRadius: 'var(--radius-full)',
                  background: cpDetailTab === 'payments' ? 'rgba(255,255,255,0.25)' : 'var(--bg-card)',
                  fontSize: 11,
                }}
              >
                {cpSalesSummary.payments_count ?? detailPayments.total}
              </span>
            </button>

            {legacyReceipts.total > 0 && (
              <button
                type="button"
                data-testid="customer-legacy-tab"
                onClick={() => setCpDetailTab('legacy')}
                style={{
                  padding: '7px 14px',
                  borderRadius: 'var(--radius-xs)',
                  border: 'none',
                  background: cpDetailTab === 'legacy' ? 'var(--primary)' : 'var(--bg-chip)',
                  color: cpDetailTab === 'legacy' ? 'var(--primary-foreground)' : 'var(--text-secondary)',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Archive size={13} />
                <span>Eski cheklar</span>
                <span
                  style={{
                    padding: '1px 6px',
                    borderRadius: 'var(--radius-full)',
                    background: cpDetailTab === 'legacy' ? 'rgba(255,255,255,0.25)' : 'var(--bg-card)',
                    fontSize: 11,
                  }}
                >
                  {legacyReceipts.total}
                </span>
              </button>
            )}
          </div>

          {cpDetailTab === 'legacy' && <CustomerLegacyReceipts list={legacyReceipts} customerName={legacyCustomer} />}

          {/* Tab 1 & 2: Sales List */}
          {(cpDetailTab === 'debt_sales' || cpDetailTab === 'all_sales') && (
            <div>
              {loadingCpDetailSales ? (
                <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}><IlbiLoader label="Yuklanmoqda..." /></div>
              ) : cpDetailSales.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: '52vh', overflowY: 'auto' }}>
                  {cpDetailSales
                    
                    .map((sale) => (
                      <div
                        key={sale.id}
                        style={{
                          padding: '12px 14px',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--bg-input)',
                          border: '1px solid var(--border-subtle)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span style={{ fontWeight: 700, color: 'var(--text-primary)', fontFamily: 'monospace' }}>
                              #{sale.receipt_number}
                            </span>
                            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {formatDateTime(sale.created_at)}
                            </span>
                            {saleHasDebt(sale) && (
                              <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 4, background: 'rgba(var(--primary-rgb), 0.15)', color: 'var(--accent-amber)' }}>
                                {sale.payment_type === 'mixed' ? `Nasiya ${formatNumber(debtPart(sale))} · aralash` : 'Nasiya'}
                              </span>
                            )}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text-primary)' }}>
                              {formatNumber(Number(sale.total_amount))} {sale.currency}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleOpenInvoice(sale)}
                              style={{
                                padding: '5px 10px',
                                borderRadius: 'var(--radius-xs)',
                                border: '1px solid var(--border-card)',
                                background: 'var(--bg-card)',
                                color: 'var(--text-primary)',
                                fontSize: 11,
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                              }}
                            >
                              <FileText size={13} style={{ color: 'var(--primary)' }} />
                              <span>A4 Faktura</span>
                            </button>
                          </div>
                        </div>

                        {/* Items */}
                        <div className="table-responsive">
                          <table style={{ width: '100%', minWidth: 500, borderCollapse: 'collapse', fontSize: 12 }}>
                            <thead>
                              <tr style={{ borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase' }}>
                                <th style={{ padding: '6px 8px' }}>Tovar</th>
                                <th style={{ padding: '6px 8px', textAlign: 'center' }}>Soni</th>
                                <th style={{ padding: '6px 8px', textAlign: 'right' }}>Narxi</th>
                                <th style={{ padding: '6px 8px', textAlign: 'right' }}>Jami</th>
                              </tr>
                            </thead>
                            <tbody>
                              {(sale.items || []).map((it, idx) => (
                                <tr key={it.id || idx} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                                  <td style={{ padding: '6px 8px', color: 'var(--text-primary)', fontWeight: 600 }}>
                                    {it.product_name || 'Tovar'}{it.product_variant_name ? ` (${it.product_variant_name})` : ''}
                                  </td>
                                  <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                                    {Number(it.quantity)} {it.unit || 'dona'}
                                  </td>
                                  <td style={{ padding: '6px 8px', textAlign: 'right', color: 'var(--text-secondary)' }}>
                                    {formatNumber(Number(it.unit_price))} {sale.currency}
                                  </td>
                                  <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 700 }}>
                                    {formatNumber(Number(it.total_price))} {sale.currency}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))}
                </div>
              ) : (
                <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>
                  Xaridlar topilmadi
                </div>
              )}
            </div>
          )}

          {(cpDetailTab === 'debt_sales' || cpDetailTab === 'all_sales') && <Pagination currentPage={detailSales.page} totalItems={detailSales.total} onPageChange={detailSales.setPage} />}
          {cpDetailTab === 'payments' && <Pagination currentPage={detailPayments.page} totalItems={detailPayments.total} onPageChange={detailPayments.setPage} />}
          {/* Tab 3: Debt Payments History */}
          {cpDetailTab === 'payments' && (
            <div>
              {loadingCpDetailPayments ? (
                <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}><IlbiLoader label="Yuklanmoqda..." /></div>
              ) : cpDetailPayments.length > 0 ? (
                <div className="table-responsive" style={{ maxHeight: '52vh' }}>
                  <table style={{ width: '100%', minWidth: 640, borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-muted)', textAlign: 'left', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        <th style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>Sana & Vaqt</th>
                        <th style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>Filial (Qayerga to‘langan)</th>
                        <th style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>Qabul qildi (Kassir)</th>
                        <th style={{ padding: '10px 14px' }}>Izoh</th>
                        <th style={{ padding: '10px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>To‘langan Summa</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cpDetailPayments.map((p) => (
                        <tr key={p.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          <td style={{ padding: '10px 14px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                            {formatDateTime(p.paid_at)}
                          </td>
                          <td style={{ padding: '10px 14px', color: 'var(--text-primary)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Building size={12} style={{ color: 'var(--primary)' }} />
                              <span>{p.branch_name || 'Asosiy'}</span>
                            </span>
                          </td>
                          <td style={{ padding: '10px 14px', color: 'var(--text-primary)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                            {p.recorded_by_name || 'Kassir'}
                          </td>
                          <td style={{ padding: '10px 14px', color: 'var(--text-muted)' }}>{p.note || '—'}</td>
                          <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700, color: p.is_correction ? 'var(--accent-amber)' : 'var(--accent-emerald)', whiteSpace: 'nowrap' }}>
                            {debtPaymentText(p, formatNumber)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>
                  Ushbu mijoz bo‘yicha to‘lovlar tarixi mavjud emas
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {canManageCp && selectedCpDetail && selectedCpDetail.is_active !== false && <>
                <button type="button" className="btn btn-secondary" onClick={() => openEditCustomer(selectedCpDetail)}>
                  <Pencil size={14} /> Tahrirlash
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => handleArchiveCustomer(selectedCpDetail)}>
                  <Archive size={14} /> Arxivlash
                </button>
              </>}
              {canManageCp && selectedCpDetail?.is_active === false && (
                <button type="button" className="btn btn-secondary" onClick={async () => {
                  await handleRestoreCustomer(selectedCpDetail);
                  setCpDetailModalOpen(false);
                }}>
                  <ArchiveRestore size={14} /> Arxivdan qaytarish
                </button>
              )}
              {canDeleteCp && selectedCpDetail && (
                <button type="button" className="btn btn-danger" onClick={() => setDeletingCp(selectedCpDetail)}>
                  <Trash2 size={14} /> O‘chirish
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setCpDetailModalOpen(false)}
              style={{
                padding: '9px 20px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border-subtle)',
                background: 'transparent',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              Yopish
            </button>
          </div>
        </div>
      </Modal>

      {/* Invoice Modal */}
      {invoiceModalOpen && selectedInvoiceSale && (
        <InvoiceA4Modal
          isOpen={invoiceModalOpen}
          onClose={() => {
            setInvoiceModalOpen(false);
            setSelectedInvoiceSale(null);
          }}
          sale={selectedInvoiceSale}
        />
      )}
    </div>
  );
}
