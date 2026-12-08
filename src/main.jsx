import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Activity, ChevronDown, ChevronRight, House, LayoutGrid, Menu, UserRound} from 'lucide-react';
import Admin from './Admin.jsx';
import AccountMenu from './AccountMenu.jsx';
import Dashboard from './Dashboard.jsx';
import MenuSearch from './MenuSearch.jsx';
import SignIn from './SignIn.jsx';
import {adminRequest, authRequest} from './admin-api.js';
import {navigationFrom, pageRoutes} from './admin-masters.js';
import './style.css';

function Brand() {
  return <span className="brand"><span className="brand-mark"><Activity size={21}/></span>Fieldline</span>;
}

function App() {
  const [user, setUser] = useState(undefined);
  const [sessionError, setSessionError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    authRequest('/session', 'GET', undefined, controller.signal)
      .then(account => { if (!controller.signal.aborted) setUser(account); })
      .catch(problem => {
        if (controller.signal.aborted) return;
        if (problem.status === 401) setUser(null);
        else setSessionError(problem.message);
      });
    function expire() {
      setUser(null);
    }
    window.addEventListener('fieldline-session-expired', expire);
    return () => {
      controller.abort();
      window.removeEventListener('fieldline-session-expired', expire);
    };
  }, [retry]);

  if (user) return <Workspace user={user} onSignedOut={() => setUser(null)}/>;
  if (user === null) return <SignIn onSuccess={account => {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setUser(account);
  }}/>
  return <>
    <header className="topbar"><Brand/></header>
    <main>
      {sessionError ? <div className="placeholder" role="alert">
        <p>{sessionError}</p>
        <button className="outline" onClick={() => {setSessionError(''); setRetry(retry + 1);}}>Retry</button>
      </div> : <p className="placeholder" role="status">Checking sign-in?</p>}
    </main>
  </>;
}

function Workspace({user, onSignedOut}) {
  const [records, setRecords] = useState(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [menuId, setMenuId] = useState(() => location.hash.slice(1));
  const [sidebar, setSidebar] = useState(false);
  const [openModuleId, setOpenModuleId] = useState(null);
  const [signingOut, setSigningOut] = useState(false);
  const [accountError, setAccountError] = useState('');
  const profile = records?.users.find(record => record.id === user.id) ?? user;
  useEffect(() => {
    const controller = new AbortController();
    adminRequest('', 'GET', undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) setRecords(result); })
      .catch(problem => { if (!controller.signal.aborted) setError(problem.message); });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    function onHashChange() {
      setMenuId(location.hash.slice(1));
      setSidebar(false);
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigation = records ? navigationFrom(records) : [];
  const openModule = navigation.find(module => module.id === openModuleId);
  const currentModule = navigation.find(module => module.menus.some(menu => menu.id === menuId));
  const page = currentModule?.menus.find(menu => menu.id === menuId);

  useEffect(() => {
    document.title = (page?.name ?? 'Dashboard') + ' | Fieldline';
  }, [page?.name]);

  async function signOut() {
    setSigningOut(true);
    setAccountError('');
    try {
      await authRequest('/logout', 'POST');
      onSignedOut();
    } catch (problem) {
      setAccountError(problem.message);
      setSigningOut(false);
    }
  }

  function closeNavigation() {
    setSidebar(false);
    setOpenModuleId(null);
  }

  return <>
    <header className={navigation.length ? 'topbar topbar-with-search' : 'topbar'}>
      {records && <button className="icon mobile-toggle" aria-label="Toggle navigation"
        aria-expanded={sidebar} aria-controls="application-navigation" onClick={() => sidebar ? closeNavigation() : setSidebar(true)}>
        <Menu size={20}/>
      </button>}
      <Brand/>
      {navigation.length > 0 && <MenuSearch modules={navigation}/>}
      <AccountMenu profile={profile} signingOut={signingOut} onSignOut={signOut}/>
    </header>
    <div className={records ? 'shell' : 'shell shell-empty'}>
      {sidebar && <button className="scrim" aria-label="Close navigation" onClick={closeNavigation}/>}
      {records && <div className={sidebar ? 'navigation-panels is-open' : 'navigation-panels'} id="application-navigation" onPointerLeave={event => {
        if (event.pointerType === 'mouse') setOpenModuleId(null);
      }} onKeyDown={event => {
        if (event.key === 'Escape' && openModule) {
          event.currentTarget.querySelector('[aria-expanded="true"]')?.focus();
          setOpenModuleId(null);
        }
      }}>
        <aside className="sidebar">
          <nav aria-label="Application navigation">
            <a href="#home" className="nav-home nav-module" aria-current={!page ? 'page' : undefined} onClick={closeNavigation}>
              <House size={21} aria-hidden="true"/><span>Home</span>
            </a>
            {navigation.map(module => {
              const Icon = module.code.toUpperCase() === 'ADMIN' ? UserRound : LayoutGrid;
              return <button className="nav-module" key={module.id} type="button"
                aria-label={module.name} title={module.name}
                aria-expanded={openModule?.id === module.id} aria-controls="module-submenu"
                onClick={() => setOpenModuleId(previous => previous === module.id ? null : module.id)}>
                <Icon size={21} aria-hidden="true"/>
                <span>{module.name}</span>
              </button>;
            })}
          </nav>
        </aside>
        <aside className="module-submenu" id="module-submenu" hidden={!openModule}>
          {openModule && <details className="module-menu-group" key={openModule.id}>
            <summary>{openModule.name}<ChevronDown size={16} aria-hidden="true"/></summary>
            <nav aria-label={openModule.name + ' menu'}>
              {openModule.menus.map(menu => <a key={menu.id} href={'#' + menu.id}
                aria-current={page?.id === menu.id ? 'page' : undefined} onClick={() => { if (sidebar) closeNavigation(); }}>
                {menu.name}
              </a>)}
            </nav>
          </details>}
        </aside>
      </div>}
      <main>
        {accountError && <p className="placeholder" role="alert">{accountError}</p>}
        {page && <>
          <div className="heading">
            <div className="breadcrumb">{currentModule.name}<ChevronRight size={13}/></div>
            <h1>{page.name}</h1>
          </div>
          <Admin key={page.id} masterKey={pageRoutes.get(page.route)} records={records} setRecords={setRecords}/>
        </>}
        {!records && !error && <p className="placeholder" role="status">Loading navigation…</p>}
        {error && <div className="placeholder" role="alert">
          <p>{error}</p>
          <button className="outline" onClick={() => {setError(''); setReload(reload + 1);}}>Retry</button>
        </div>}
        {records && !page && <Dashboard records={records} navigation={navigation}/>}
      </main>
    </div>
  </>;
}

createRoot(document.getElementById('root')).render(<App/>);
