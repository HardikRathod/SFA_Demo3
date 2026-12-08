import React, {useCallback, useState} from 'react';
import BranchMap from './BranchMap.jsx';
import {Pencil, Plus, Search, Trash2} from 'lucide-react';
import {masters, pageRoutes} from './admin-masters.js';
import {adminRequest} from './admin-api.js';
import './admin.css';

const normalize = value => String(value ?? '').trim().toLowerCase();

function recordLabel(record) {
  if (record?.username) {
    const name = [record.firstName, record.middleName, record.lastName].filter(Boolean).join(' ');
    return name ? name + ' (' + record.username + ')' : record.username;
  }
  return record?.name ?? record?.key ?? record?.id ?? '\u2014';
}

function displayValue(field, value, records) {
  if (!field.source) return value || '—';
  const label = id => recordLabel(records[field.source].find(record => record.id === id));
  return field.multiple ? (value ?? []).map(label).join(', ') || '—' : label(value);
}

async function readForm(form, fields, draft) {
  const data = new FormData(form);
  const values = Object.fromEntries(fields.filter(field => !['photo', 'bankGrid'].includes(field.type) && (!field.readOnly || field.submitDerived)).map(field => {
    if (field.submitDerived) return [field.key, draft[field.key] ?? ''];
    if (field.multiple) return [field.key, data.getAll(field.key)];
    const value = String(data.get(field.key) ?? '');
    return [field.key, field.writeOnly ? value : value.trim()];
  }));
  for (const {key, label} of fields.filter(field => field.type === 'photo')) {
    const image = data.get(key);
    values[key] = data.has('remove-' + key) ? '' : draft[key] ?? '';
    if (image instanceof File && image.name) {
      if (image.size > 2_097_152) throw new Error(label + ' must be at most 2 MB.');
      values[key] = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error(label + ' could not be read.'));
        reader.readAsDataURL(image);
      });
    }
  }
  for (const {key} of fields.filter(field => field.type === 'bankGrid')) {
    values[key] = draft[key] ?? [];
  }
  return values;
}

export function BankDetailsGrid({field, accounts = [], onChange}) {
  const emptyAccount = Object.fromEntries(field.fields.map(column => [
    column.key, column.type === 'checkbox' ? false : '',
  ]));

  function updateAccount(index, column, value) {
    onChange(accounts.map((account, position) => {
      if (position === index) return {...account, [column.key]: value};
      if (column.key === 'isDefault' && value) return {...account, isDefault: false};
      return account;
    }));
  }

  return <div className="admin-bank-grid admin-wide">
    <div className="admin-table-scroll">
      <table className="admin-table" aria-label={field.label}>
        <thead><tr>
          {field.fields.map(column => <th scope="col" key={column.key}>{column.label}</th>)}
          <th scope="col">Actions</th>
        </tr></thead>
        <tbody>
          {accounts.map((account, index) => <tr key={index}>
            {field.fields.map(column => <td key={column.key}>
              {column.type === 'checkbox'
                ? <input type="checkbox" aria-label={column.label + ', account ' + (index + 1)}
                    checked={account[column.key]}
                    onChange={event => updateAccount(index, column, event.target.checked)}/>
                : <input type="text" aria-label={column.label + ', account ' + (index + 1)}
                    required={!column.optional} value={account[column.key] ?? ''}
                    onChange={event => updateAccount(index, column, event.target.value)}/>}
            </td>)}
            <td><button type="button" className="icon" aria-label={'Remove bank account ' + (index + 1)}
              onClick={() => onChange(accounts.filter((_, position) => position !== index))}><Trash2 size={15}/></button></td>
          </tr>)}
          {!accounts.length && <tr><td className="admin-empty" colSpan={field.fields.length + 1}>No bank accounts added.</td></tr>}
        </tbody>
      </table>
    </div>
    <button type="button" className="outline" onClick={() => onChange([...accounts, emptyAccount])}>
      <Plus size={15}/> Add bank account
    </button>
  </div>;
}

export function RecordField({field, value, draft, records, assignedRoleIds, original, onChange}) {
  const {key, label, optional, choices, source, initial, multiple, match, type = 'text', pattern, min, hint} = field;
  const condition = field.requiredWhen && Object.entries(field.requiredWhen).every(([key, expected]) => draft[key] === expected);
  const required = (!optional || condition) && !(field.writeOnly && draft.hasPassword);
  const props = {name: key, required, value: value ?? initial ?? '', onChange, disabled: Boolean(field.derivedFrom && draft[field.derivedFrom])};
  let control;
  let hasOptions = false;
  if (field.readOnly) {
    const display = field.disabled && field.derivedFrom ? draft[field.derivedFrom] : value;
    return <label className="admin-field">
      <span>{label}{field.derivedFrom && required && <span className="admin-required"> *</span>}</span>
      <input readOnly disabled={field.disabled} value={type === 'timestamp' && display ? new Date(display).toLocaleString() : display || (field.key === 'branchNumber' || field.key === 'roleId' ? 'Assigned on save' : '')}/>
    </label>;
  }
  if (type === 'photo') {
    const imageTypes = field.imageTypes ?? ['jpeg', 'png', 'webp'];
    const formats = new Intl.ListFormat('en', {type: 'disjunction'}).format(imageTypes.map(item => item.toUpperCase()));
    return <div className="admin-field">
      <label className="admin-field">
        <span>{label}</span>
        <input type="file" name={key} accept={imageTypes.map(item => 'image/' + item).join(',')}/>
      </label>
      <small>{formats}, up to 2 MB.</small>
      {value && <div className="admin-photo">
        <img src={value} alt={'Current ' + label.toLowerCase()} width="72" height="72"/>
        <label><input type="checkbox" name={'remove-' + key}/> Remove current {label.toLowerCase()}</label>
      </div>}
    </div>;
  }
  if (source || choices) {
    const options = source
      ? records[source].filter(record =>
        (!match || field.copyFromSource || record[match] === draft[match]) &&
        Object.entries(field.sourceFilter ?? {}).every(([key, expected]) => normalize(record[key]) === normalize(expected)) &&
        ((key !== 'reportsToRoleId' && !field.excludeSelf) || record.id !== draft.id) &&
        (source !== 'branches' || key !== 'branchId' || record.status === 'Active' || original?.branchId === record.id) &&
        (source !== 'roles' || key === 'reportsToRoleId' || record.status === 'Active' || assignedRoleIds.includes(record.id)),
      )
        .map(record => [record.id, record.code ? `${recordLabel(record)} (${record.code})` : recordLabel(record)])
      : choices.map(choice => [choice, choice]);
    hasOptions = options.length > 0;
    control = multiple
      ? <div className="admin-checkboxes">
          {options.map(([id, text]) => <label key={id}>
            <input type="checkbox" name={key} value={id} checked={value?.includes(id) ?? false} onChange={onChange}/> {text}
          </label>)}
          {!options.length && <span>Add records in {masters[source].title} first.</span>}
        </div>
      : <select {...props}>
          <option value="">Select {label.toLowerCase()}</option>
          {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        </select>;
  } else {
    control = type === 'textarea' ? <textarea {...props} rows={3}/> : <input {...props} type={type === 'decimal' ? 'number' : type} pattern={pattern} min={min} max={field.max} step={type === 'decimal' ? 'any' : undefined} autoComplete={field.writeOnly ? 'new-password' : undefined}/>;
  }
  if (key === 'route') {
    control = <><input {...props} type="text" pattern={pattern} list="admin-page-routes"/>
      <datalist id="admin-page-routes">
        {Array.from(pageRoutes, ([route, master]) => <option key={route} value={route}>{masters[master].title}</option>)}
      </datalist></>;
  }
  const note = field.writeOnly && draft.hasPassword ? 'Leave blank to keep the current password.' : hint ?? (source && !multiple && !hasOptions ? field.emptyHint ?? (!records[source].length ? `Add a record in ${masters[source].title} first.` : '') : '');
  const caption = <>{label}{required && <span className="admin-required"> *</span>}</>;
  return multiple
    ? <fieldset className="admin-field"><legend>{caption}</legend>{control}</fieldset>
    : <label className={`admin-field ${type === 'textarea' ? 'admin-wide' : ''}`}>
        <span>{caption}</span>{control}{note && <small>{note}</small>}
      </label>;
}

function BulkPermissionCheckbox({label, selected, total, onChange}) {
  const checked = total > 0 && selected === total;
  const mixed = selected > 0 && !checked;
  return <input type="checkbox" aria-label={label} aria-checked={mixed ? 'mixed' : checked}
    checked={checked} disabled={!total}
    ref={input => { if (input) input.indeterminate = mixed; }}
    onChange={event => onChange(event.target.checked)}/>;
}

export function RolePermissions({records, draft, onToggle, onBulkChange}) {
  const operations = masters.roles.fields.filter(field => field.source === 'menus');
  const moduleNames = new Map(records.modules.map(module => [module.id, module.name]));
  const menus = [...records.menus].sort((left, right) =>
    (moduleNames.get(left.moduleId) ?? '').localeCompare(moduleNames.get(right.moduleId) ?? '') ||
      Number(left.sortOrder) - Number(right.sortOrder) ||
      left.name.localeCompare(right.name),
  );

  const menuIds = menus.map(menu => menu.id);
  const selectedByOperation = new Map(operations.map(({key}) => [key, new Set(draft[key] ?? [])]));
  const counts = new Map(operations.map(({key}) => [
    key, menuIds.filter(id => selectedByOperation.get(key).has(id)).length,
  ]));
  const selected = [...counts.values()].reduce((sum, count) => sum + count, 0);

  return <div className="admin-permission-grid admin-table-scroll">
    <table className="admin-table">
      <caption>
        <span className="admin-permission-caption">
          <span>Menu permissions</span>
          <label>
            <BulkPermissionCheckbox label="Select all permissions" selected={selected}
              total={menuIds.length * operations.length}
              onChange={checked => onBulkChange(operations.map(({key}) => key), checked ? menuIds : [])}/>
            Select all permissions
          </label>
        </span>
      </caption>
      <thead><tr>
        <th scope="col">Menu label</th>
        <th scope="col">Module</th>
        {operations.map(operation => <th key={operation.key} scope="col">
          <label className="admin-permission-operation">
            {operation.label}
            <BulkPermissionCheckbox label={'Select all ' + operation.label + ' permissions'}
              selected={counts.get(operation.key)} total={menuIds.length}
              onChange={checked => onBulkChange([operation.key], checked ? menuIds : [])}/>
          </label>
        </th>)}
      </tr></thead>
      <tbody>
        {menus.map(menu => <tr key={menu.id}>
          <th scope="row">{menu.name}</th>
          <td>{moduleNames.get(menu.moduleId) ?? '?'}</td>
          {operations.map(operation => <td key={operation.key}>
            <input type="checkbox" name={operation.key} value={menu.id}
              aria-label={operation.label + ' ' + menu.name + ' (' + menu.code + ')'}
              checked={selectedByOperation.get(operation.key).has(menu.id)}
              onChange={event => onToggle(operation.key, menu.id, event.target.checked)}/>
          </td>)}
        </tr>)}
        {!menus.length && <tr><td className="admin-empty" colSpan={operations.length + 2}>No menus configured.</td></tr>}
      </tbody>
    </table>
  </div>;
}

export default function Admin({masterKey, records, setRecords}) {
  const master = masters[masterKey];
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const pickBranchLocation = useCallback((point, placeId) => {
    setDraft(previous => ({...previous, latitude: String(point.lat), longitude: String(point.lng), googlePlaceId: placeId}));
  }, []);
  const original = records[masterKey].find(record => draft?.id === record.id);
  const assignedRoleIds = masterKey === 'users' ? original?.roleIds ?? []
    : original?.roleId ? [original.roleId] : [];
  const columns = master.columns.map(key => master.fields.find(field => field.key === key));
  const rows = records[masterKey].filter(record => columns.some(field =>
    normalize(displayValue(field, record[field.key], records)).includes(normalize(query)),
  ));

  async function mutate(path, method, payload, id, message) {
    setSaving(true);
    setError('');
    try {
      const record = await adminRequest(path, method, payload);
      setRecords(previous => {
        const current = previous[masterKey];
        const next = method === 'DELETE' ? current.filter(row => row.id !== id)
          : method === 'PUT' ? current.map(row => row.id === id ? record : row)
          : [...current, record];
        return {...previous, [masterKey]: next};
      });
      setDraft(null);
      setPendingDelete(null);
      setNotice(message);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setSaving(false);
    }
  }

  function openForm(record) {
    const defaults = Object.fromEntries(master.fields.map(field => [
      field.key, field.initial ?? field.choices?.[0] ?? (field.multiple ? [] : ''),
    ]));
    setDraft(record ?? defaults);
    setPendingDelete(null);
    setError('');
    setNotice('');
  }

  function changeField(field, {value, checked}) {
    setDraft(previous => {
      const ids = previous[field.key] ?? [];
      const updated = {...previous, [field.key]: field.multiple
        ? (checked ? [...ids, value] : ids.filter(id => id !== value))
        : field.uppercase ? value.toUpperCase() : value};
      if (field.copyFromSource) {
        const selected = records[field.source].find(record => record.id === value);
        for (const key of field.copyFromSource) updated[key] = selected?.[key] ?? '';
        return updated;
      }
      const changed = new Set([field.key]);
      if (masterKey === 'branches' && field.key === 'companyId') {
        const company = records.companies.find(record => record.id === value);
        const previousCompany = records.companies.find(record => record.id === previous.companyId);
        if (!previous.cityId && company?.countryId && (!previous.countryId || previous.countryId === previousCompany?.countryId) && company.countryId !== previous.countryId) {
          updated.countryId = company.countryId;
          changed.add('countryId');
        }
        if (company?.panNumber && (!previous.panNumber || previous.panNumber === previousCompany?.panNumber)) {
          updated.panNumber = company.panNumber;
        }
      }
      if (masterKey === 'branches' && (field.key === 'latitude' || field.key === 'longitude')) updated.googlePlaceId = '';
      for (const dependent of master.fields) {
        if (changed.has(dependent.match)) {
          updated[dependent.key] = '';
          changed.add(dependent.key);
        }
      }
      return updated;
    });
  }

  async function save(event) {
    event.preventDefault();
    const id = draft.id;
    const base = '/' + masterKey;
    setSaving(true);
    try {
      const payload = await readForm(event.currentTarget, master.fields, draft);
      await mutate(id ? base + '/' + id : base, id ? 'PUT' : 'POST',
        payload, id, id ? 'Record updated.' : 'Record added.');
    } catch (problem) {
      setError(problem.message);
      setSaving(false);
    }
  }

  function remove() {
    const id = pendingDelete.id;
    mutate('/' + masterKey + '/' + id, 'DELETE', undefined, id, 'Record deleted.');
  }

  return <section className="admin-panel" aria-label={master.title}>
    {masterKey === 'rights' && <p className="admin-note">Assignments record menu permissions. Fieldline access enforcement is configured separately.</p>}
    <div className="admin-toolbar">
      <label className="search admin-search"><Search size={17}/><input aria-label="Search records" placeholder="Search records" value={query} onChange={event => setQuery(event.target.value)}/></label>
      <button className="admin-primary" disabled={saving} onClick={() => openForm()}><Plus size={17}/> Add record</button>
    </div>
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    {draft && <form key={draft.id ?? "new"} className="admin-editor" onSubmit={save}>
      <h2>{draft.id ? 'Edit record' : 'New record'}</h2>
      {(master.sections ?? [{fields: master.fields.map(field => field.key)}]).map(section =>
        <div className="admin-form-section" key={section.title ?? masterKey}>
          {section.title && <h3>{section.title}</h3>}
          <div className="admin-fields">
            {section.fields.map(key => master.fields.find(field => field.key === key))
              .filter(field => masterKey !== 'roles' || field.source !== 'menus')
              .map(field => field.type === 'bankGrid'
                ? <BankDetailsGrid key={field.key} field={field} accounts={draft[field.key] || undefined}
                    onChange={accounts => setDraft(previous => ({...previous, [field.key]: accounts}))}/>
                : <RecordField key={field.key} field={field} value={field.key === 'gstStateCode' ? (draft.gstNumber ?? '').slice(0, 2) : draft[field.key]}
                    draft={draft} records={records} assignedRoleIds={assignedRoleIds} original={original} onChange={event => changeField(field, event.target)}/>)}
          </div>
          {masterKey === 'branches' && section.title === 'Location' && <BranchMap
            address={[draft.addressLine1, draft.addressLine2, ...['cityId', 'stateId', 'countryId'].map((key, index) =>
              records[['cities', 'states', 'countries'][index]].find(record => record.id === draft[key])?.name),
              draft.postalCode].filter(Boolean).join(', ')}
            latitude={draft.latitude} longitude={draft.longitude} onPick={pickBranchLocation}/>}
        </div>)}
      {masterKey === 'roles' && <RolePermissions records={records} draft={draft}
        onToggle={(key, menuId, checked) => {
          setDraft(previous => {
            const ids = previous[key] ?? [];
            return {...previous, [key]: checked ? [...ids, menuId] : ids.filter(id => id !== menuId)};
          });
        }}
        onBulkChange={(keys, ids) => {
          setDraft(previous => ({...previous, ...Object.fromEntries(keys.map(key => [key, ids]))}));
        }}/>}
      {error && <p className="admin-error" role="alert">{error}</p>}
      <div className="admin-actions">
        <button type="button" className="outline" disabled={saving} onClick={() => {setDraft(null); setError('');}}>Cancel</button>
        <button type="submit" className="admin-primary" disabled={saving}>Save record</button>
      </div>
    </form>}
    {pendingDelete && <div className="admin-editor">
      <h2>Delete {recordLabel(pendingDelete)}?</h2>
      {error && <p className="admin-error" role="alert">{error}</p>}
      <div className="admin-actions">
        <button className="outline" disabled={saving} onClick={() => {setPendingDelete(null); setError('');}}>Cancel</button>
        <button className="admin-danger" disabled={saving} onClick={remove}>Delete record</button>
      </div>
    </div>}
    <div className="admin-table-scroll">
      <table className="admin-table">
        <thead><tr>{columns.map(field => <th key={field.key} scope="col">{field.label}</th>)}<th scope="col">Actions</th></tr></thead>
        <tbody>
          {rows.map(record => <tr key={record.id}>
            {columns.map(field => <td key={field.key}>{field.key === 'status'
              ? <span className={`admin-status ${record.status === 'Active' ? 'is-active' : ''}`}>{record.status}</span>
              : displayValue(field, record[field.key], records)}</td>)}
            <td><div className="admin-row-actions">
              <button className="icon" disabled={saving} aria-label={`Edit ${recordLabel(record)}`} onClick={() => openForm(record)}><Pencil size={15}/></button>
              <button className="icon" disabled={saving} aria-label={`Delete ${recordLabel(record)}`} onClick={() => {
                setDraft(null); setError(''); setNotice(''); setPendingDelete(record);
              }}><Trash2 size={15}/></button>
            </div></td>
          </tr>)}
          {!rows.length && <tr><td className="admin-empty" colSpan={columns.length + 1}>{query ? 'No records match your search.' : 'No records yet.'}</td></tr>}
        </tbody>
      </table>
    </div>
    <footer className="admin-footer">{rows.length} of {records[masterKey].length} records</footer>
  </section>;
}
