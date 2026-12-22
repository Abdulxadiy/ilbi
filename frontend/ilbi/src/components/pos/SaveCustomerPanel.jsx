import React from 'react';
import { UserPlus } from 'lucide-react';
import { salesApi } from '../../api/client';
import PhoneInput from '../common/PhoneInput';
import { useDebouncedValue, usePaginatedList } from '../../hooks/usePaginatedList';
import { EMPTY_CUSTOMER, customerLookupPhone, customerPhones, knownCustomer } from '../../utils/newCustomer';
import './saveCustomer.css';

/** The question under the customer list, for any kind of payment. Not answering it costs nothing. */
export function SaveCustomerQuestion({ onSave }) {
  return (
    <div className="save-customer-ask" data-testid="save-customer-ask">
      <span>Mijozni bazaga saqlaysizmi?</span>
      <button type="button" className="btn btn-secondary" onClick={() => onSave({ ...EMPTY_CUSTOMER })}>
        <UserPlus size={15} aria-hidden="true" /> Ha, saqlash
      </button>
    </div>
  );
}

/**
 * The new customer's name, surname and two optional numbers. They are saved by the sale itself.
 * A number the base already has offers its customer instead, so nobody is saved twice.
 */
export default function SaveCustomerPanel({ draft, onChange, onCancel, onChooseKnown, onCredit, canSearch, tenantId }) {
  const set = (field) => (event) => onChange({ ...draft, [field]: event.target.value });
  const national = useDebouncedValue(customerLookupPhone(draft));
  const matches = usePaginatedList(salesApi.getCounterparties, { search: national },
    { tenantId, enabled: canSearch && Boolean(national) });
  const known = national && national === customerLookupPhone(draft) ? knownCustomer(matches.items, national) : null;

  return (
    <div className="save-customer" data-testid="save-customer">
      <div className="save-customer-head">
        <strong><UserPlus size={16} aria-hidden="true" /> Yangi mijoz</strong>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>Saqlamaslik</button>
      </div>
      <div className="save-customer-fields">
        <label>
          <span>Ism</span>
          <input className="input-field" data-api-field="new_customer.first_name" value={draft.first_name}
            onChange={set('first_name')} required maxLength={75} autoComplete="off" autoFocus />
        </label>
        <label>
          <span>Familiya</span>
          <input className="input-field" data-api-field="new_customer.last_name" value={draft.last_name}
            onChange={set('last_name')} maxLength={74} autoComplete="off" />
        </label>
        <label>
          <span>Telefon <small>(ixtiyoriy)</small></span>
          <PhoneInput data-api-field="new_customer.phone_number" value={draft.phone_number}
            onChange={set('phone_number')} autoComplete="off" />
        </label>
        <label>
          <span>Ikkinchi telefon <small>(ixtiyoriy)</small></span>
          <PhoneInput data-api-field="new_customer.phone_number_2" value={draft.phone_number_2}
            onChange={set('phone_number_2')} autoComplete="off" />
        </label>
      </div>
      {known && (
        <div className="save-customer-known" role="status" data-testid="save-customer-known">
          <span>
            Bu raqam bazada bor: <strong>{known.name}</strong> ({customerPhones(known)}).
            {!onCredit && !known.target_tenant && ' Chek shu mijoz nomiga yoziladi.'}
          </span>
          <button type="button" className="btn btn-secondary" onClick={() => onChooseKnown(known)}>Shu mijozni tanlash</button>
        </div>
      )}
    </div>
  );
}
