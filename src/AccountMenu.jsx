import React, {useRef} from 'react';
import {Bell, LogOut, MessageCircle, UserRound, X} from 'lucide-react';

const shortcuts = [
  {id: 'notifications', label: 'Notifications', Icon: Bell, empty: 'No notifications yet.'},
  {id: 'messages', label: 'Messages', Icon: MessageCircle, empty: 'No messages yet.'},
];

export default function AccountMenu({profile, signingOut, onSignOut}) {
  const trigger = useRef(null);
  const menu = useRef(null);
  const dialog = useRef(null);
  const displayName = [profile.firstName, profile.lastName].filter(Boolean).join(' ') || profile.username;
  const fullName = [profile.firstName, profile.middleName, profile.lastName].filter(Boolean).join(' ');

  function openProfile() {
    menu.current.hidePopover();
    dialog.current.showModal();
  }

  return <div className="topbar-account">
    {shortcuts.map(({id, label, Icon, empty}) => <React.Fragment key={id}>
      <button type="button" className="icon account-trigger" aria-label={label} title={label} popoverTarget={id}>
        <Icon size={19} aria-hidden="true"/>
      </button>
      <div id={id} className="account-menu account-shortcut" popover="auto">
        <h2 className="account-greeting">{label}</h2>
        <p>{empty}</p>
      </div>
    </React.Fragment>)}
    <button ref={trigger} type="button" className="icon account-trigger account-user-trigger" aria-label={'User account: ' + displayName}
      title={displayName} popoverTarget="account-menu" disabled={signingOut}>
      <span className="account-avatar">
        {profile.photo ? <img src={profile.photo} alt=""/> : <UserRound size={18} aria-hidden="true"/>}
      </span>
      <span className="account-username">{displayName}</span>
    </button>
    <div ref={menu} id="account-menu" className="account-menu" popover="auto">
      <strong className="account-greeting">Hi, {displayName}</strong>
      <button type="button" onClick={openProfile}><UserRound size={16} aria-hidden="true"/> User Profile</button>
      <button type="button" disabled={signingOut} onClick={() => {
        menu.current.hidePopover();
        onSignOut();
      }}><LogOut size={16} aria-hidden="true"/> Sign out</button>
    </div>
    <dialog ref={dialog} className="account-profile" aria-labelledby="account-profile-title"
      onClose={() => trigger.current?.focus()}>
      <div className="account-profile-heading">
        <h2 id="account-profile-title">User Profile</h2>
        <button type="button" className="icon" aria-label="Close user profile"
          onClick={() => dialog.current.close()}><X size={19} aria-hidden="true"/></button>
      </div>
      <dl>
        {fullName && <div><dt>Name</dt><dd>{fullName}</dd></div>}
        <div><dt>User name</dt><dd>{profile.username}</dd></div>
        {profile.email && <div><dt>Email</dt><dd>{profile.email}</dd></div>}
      </dl>
    </dialog>
  </div>;
}
