import Modal from '../../common/Modal';

/**
 * ⚙ Sozlamalar: which columns the receiving sheet shows. Only columns this person may see are
 * listed, so a hidden price is never even named here.
 */
export default function ColumnSettingsModal({ isOpen, onClose, choices, columns, onChange }) {
  const groups = [
    { key: 'main', title: 'Narx ustunlari' },
    { key: 'extra', title: 'Qo‘shimcha ustunlar' },
  ];
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Sozlamalar" maxWidth={380}>
      <div className="receiving-settings" data-testid="receiving-settings">
        {groups.map(group => {
          const rows = choices.filter(choice => choice.group === group.key);
          if (!rows.length) return null;
          return (
            <section key={group.key}>
              <h4>{group.title}</h4>
              {rows.map(choice => (
                <label key={choice.key}>
                  <span>{choice.label}</span>
                  <input type="checkbox" className="receiving-check" checked={Boolean(columns[choice.key])}
                    aria-label={`Ustun: ${choice.label}`}
                    onChange={event => onChange({ ...columns, [choice.key]: event.target.checked })} />
                </label>
              ))}
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
