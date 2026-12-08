import React from 'react';
import {ArrowUpRight, Building2, GitBranch, ShieldCheck, UsersRound} from 'lucide-react';
import './dashboard.css';

const formatCount = new Intl.NumberFormat();
const metrics = [
  {key: 'companies', label: 'Companies', Icon: Building2, color: 'blue'},
  {key: 'branches', label: 'Branches / sites', Icon: GitBranch, color: 'teal'},
  {key: 'users', label: 'Users', Icon: UsersRound, color: 'purple'},
  {key: 'roles', label: 'Roles', Icon: ShieldCheck, color: 'amber'},
];

function UsersByBranch({users, branches}) {
  const groups = new Map(branches.map(branch => [branch.id, {label: branch.name, count: 0}]));
  for (const user of users) {
    const key = groups.has(user.branchId) ? user.branchId : '';
    if (!groups.has(key)) groups.set(key, {label: 'Unassigned', count: 0});
    groups.get(key).count++;
  }
  const rows = [...groups].filter(([, row]) => row.count > 0)
    .sort(([, left], [, right]) => right.count - left.count || left.label.localeCompare(right.label));
  const highest = rows[0]?.[1].count ?? 0;

  return <section className="dashboard-chart" aria-labelledby="users-by-branch">
    <h2 id="users-by-branch">Users by branch</h2>
    {rows.length ? <ul className="dashboard-bars">
      {rows.map(([id, {label, count}]) => <li key={id}>
        <div className="dashboard-bar-label"><span>{label}</span><strong>{formatCount.format(count)}</strong></div>
        <div className="dashboard-bar-track" aria-hidden="true">
          <span style={{width: (count / highest * 100) + '%'}}/>
        </div>
      </li>)}
    </ul> : <p className="dashboard-empty">No users have been added yet.</p>}
  </section>;
}

function BranchStatus({branches}) {
  const total = branches.length;
  const active = branches.filter(branch => branch.status === 'Active').length;
  const inactive = total - active;

  return <section className="dashboard-chart" aria-labelledby="branch-status">
    <h2 id="branch-status">Branch status</h2>
    {total ? <div className="dashboard-status">
      <div className="dashboard-donut" style={{'--active-share': (active / total * 100) + '%'}}>
        <div><strong>{formatCount.format(total)}</strong><span>Total branches</span></div>
      </div>
      <dl className="dashboard-legend">
        <div><dt><i className="dashboard-dot active" aria-hidden="true"/>Active</dt><dd>{formatCount.format(active)}</dd></div>
        <div><dt><i className="dashboard-dot inactive" aria-hidden="true"/>Inactive</dt><dd>{formatCount.format(inactive)}</dd></div>
      </dl>
    </div> : <p className="dashboard-empty">No branches have been added yet.</p>}
  </section>;
}

export default function Dashboard({records, navigation}) {
  const menuIds = new Map(navigation.flatMap(module => module.menus.map(menu => [menu.route, menu.id])));

  return <div className="dashboard">
    <header className="dashboard-heading">
      <h1>Dashboard</h1>
      <p>Overview of your companies, branches, and users.</p>
    </header>
    <section className="dashboard-metrics" aria-label="Key figures">
      {metrics.map(({key, label, Icon, color}) => {
        const link = menuIds.get('/admin/' + key);
        const content = <>
          <span className={'dashboard-metric-icon ' + color}><Icon size={20} aria-hidden="true"/></span>
          <span className="dashboard-metric-label">{label}</span>
          <strong>{formatCount.format(records[key].length)}</strong>
        </>;
        return link
          ? <a className="dashboard-metric" key={key} href={'#' + link}>{content}<ArrowUpRight className="dashboard-metric-link" size={16} aria-hidden="true"/></a>
          : <div className="dashboard-metric" key={key}>{content}</div>;
      })}
    </section>
    <div className="dashboard-charts">
      <UsersByBranch users={records.users} branches={records.branches}/>
      <BranchStatus branches={records.branches}/>
    </div>
  </div>;
}
