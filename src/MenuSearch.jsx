import React, {useState} from 'react';
import {Search} from 'lucide-react';

export default function MenuSearch({modules}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const search = query.trim().toLowerCase();
  const terms = search ? search.split(/\s+/) : [];
  const results = terms.length ? modules.flatMap(module =>
    module.menus.filter(menu => {
      const label = (menu.name + ' ' + module.name).toLowerCase();
      return terms.every(term => label.includes(term));
    }).map(menu => ({...menu, moduleName: module.name})),
  ).sort((left, right) => Number(right.name.toLowerCase().startsWith(search)) -
    Number(left.name.toLowerCase().startsWith(search))) : [];

  function clear() {
    setQuery('');
    setOpen(false);
  }

  function submit(event) {
    event.preventDefault();
    if (!results.length) return;
    window.location.hash = results[0].id;
    clear();
  }

  return <form className="menu-search" role="search" aria-label="Menu pages" onSubmit={submit}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      }
    }}>
    <div className="menu-search-field">
      <Search size={17} aria-hidden="true"/>
      <input type="search" value={query} aria-label="Search menus" placeholder="Search menus..."
        onFocus={() => setOpen(true)} onChange={event => {setQuery(event.target.value); setOpen(true);}}/>
    </div>
    {open && search && <div className="menu-search-results">
      {results.length ? <nav aria-label="Menu search results">
        {results.map(menu => <a key={menu.id} href={'#' + menu.id} onClick={clear}>
          <span>{menu.name}</span><small>{menu.moduleName}</small>
        </a>)}
      </nav> : <p role="status">No matching menus.</p>}
    </div>}
  </form>;
}
