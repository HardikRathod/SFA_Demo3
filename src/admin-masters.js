import masters from './admin-masters.json';

export {masters};

export const pageRoutes = new Map(Object.entries(masters)
  .filter(([, master]) => master.navigation !== false)
  .map(([key]) => ['/admin/' + key, key]));

export function navigationFrom(records) {
  const countryRoute = '/admin/countries';
  const activeModules = records.modules.filter(module => module.status === 'Active');
  const activeIds = new Set(activeModules.map(module => module.id));
  const menus = records.menus
    .filter(menu => activeIds.has(menu.moduleId) && menu.status === 'Active' && pageRoutes.has(menu.route))
    .sort((left, right) => Number(left.sortOrder) - Number(right.sortOrder) || left.name.localeCompare(right.name));
  const countryMenu = menus.find(menu => menu.route === countryRoute);

  return activeModules.map(module => ({
    ...module,
    menus: menus.filter(menu => menu.moduleId === module.id && (menu.route !== countryRoute || menu === countryMenu)),
  })).filter(module => module.menus.length);
}
