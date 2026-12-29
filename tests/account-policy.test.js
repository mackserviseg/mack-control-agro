const test = require('node:test');
const assert = require('node:assert');
const { canControlAccount } = require('../supabase/functions/_shared/account-policy.ts');

const farmAdmin = { isPlatformAdmin: false, isOrganizationAdmin: false, organizationId: 'org', adminFarmIds: ['f1'] };
const orgAdmin = { ...farmAdmin, isOrganizationAdmin: true, adminFarmIds: [] };
const worker = (farmMemberships, extra = {}) => ({
  isPlatformAdmin: false, organizationRoles: [], farmMemberships, ...extra
});
const own = { farm_id: 'f1', role: 'galponero', organization_id: 'org' };

test('un administrador de granja solo controla personal que depende únicamente de él', () => {
  assert.ok(canControlAccount(farmAdmin, worker([own])));
  assert.ok(!canControlAccount(farmAdmin, worker([own, { ...own, farm_id: 'f2' }])));
  assert.ok(!canControlAccount(farmAdmin, worker([{ ...own, role: 'farm_admin' }])));
});

test('nadie por debajo de plataforma controla cuentas privilegiadas o de otra organización', () => {
  const platform = worker([own], { isPlatformAdmin: true });
  const boss = worker([own], { organizationRoles: [{ organization_id: 'org', role: 'organization_admin' }] });
  const outsider = worker([own, { farm_id: 'x', role: 'galponero', organization_id: 'otra' }]);
  for (const caller of [farmAdmin, orgAdmin]) {
    for (const target of [platform, boss, outsider]) assert.ok(!canControlAccount(caller, target));
  }
  assert.ok(canControlAccount(orgAdmin, worker([{ ...own, farm_id: 'f2', role: 'farm_admin' }])));
});
