/* ==========================================================================
   MACK CONTROL AGRO — MACKSERVISEG SAS
   Motor Operativo Multi-Tenant, RBAC, Feature Flags, PDF QR & Excel
   ========================================================================== */

const MAX_REPORT_PHOTO_BYTES = 150 * 1000;
const authCallbackParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
const authCallbackType = authCallbackParams.get('type') ||
  new URLSearchParams(window.location.search).get('type') || '';
let passwordSetupPending = authCallbackType === 'invite' || authCallbackType === 'recovery';
const supabaseConfig = window.MACK_SUPABASE_CONFIG;
const supabaseClient = window.supabase && supabaseConfig
  ? window.supabase.createClient(supabaseConfig.url, supabaseConfig.publishableKey)
  : null;

const ALL_ROLES = [
  { id: 'vigilante', label: 'Vigilante / Portero', category: 'vigia' },
  { id: 'galponero', label: 'Galponero', category: 'operativo' },
  { id: 'aux_galpon', label: 'Auxiliar de Galpón', category: 'operativo' },
  { id: 'mantenimiento', label: 'Mantenimiento', category: 'operativo' },
  { id: 'aux_mantenimiento', label: 'Auxiliar de Mantenimiento', category: 'operativo' },
  { id: 'veterinario', label: 'Veterinario', category: 'integral' },
  { id: 'agronomo', label: 'Ingeniero Agrónomo', category: 'integral' },
  { id: 'vacunador', label: 'Vacunador / Técnico Sanidad', category: 'integral' },
  { id: 'personalizado', label: 'Rol Personalizado', category: 'integral' }
];

const ROLE_ACTIONS = {
  vigilante: [
    { label: 'Ronda sin novedad', type: 'ok', quick: true, icon: 'check-circle-2' },
    { label: 'Reportar ronda con novedad / incidente', type: 'alert', quick: false, icon: 'alert-triangle' },
    { label: 'Cierre y aseguramiento de galpón', type: 'ok', quick: true, icon: 'lock' }
  ],
  galponero: [
    { label: 'Suministro de alimento / concentrado', type: 'ok', quick: false, icon: 'package' },
    { label: 'Retiro y conteo de mortalidad', type: 'alert', quick: false, icon: 'clipboard-list' },
    { label: 'Alistamiento / preparación de galpón', type: 'ok', quick: true, icon: 'sparkles' }
  ],
  aux_galpon: [
    { label: 'Limpieza de bebederos y comederos', type: 'ok', quick: true, icon: 'droplets' },
    { label: 'Manejo de cortinas y temperatura', type: 'ok', quick: true, icon: 'thermometer' }
  ],
  mantenimiento: [
    { label: 'Reparación de equipo / infraestructura', type: 'ok', quick: false, icon: 'wrench' },
    { label: 'Revisión eléctrica / planta de emergencia', type: 'ok', quick: true, icon: 'zap' }
  ],
  aux_mantenimiento: [
    { label: 'Apoyo mantenimiento preventivo', type: 'ok', quick: true, icon: 'hammer' }
  ],
  veterinario: [
    { label: 'Inspección sanitaria y necropsia', type: 'alert', quick: false, icon: 'stethoscope' },
    { label: 'Formulación tratamiento en agua', type: 'ok', quick: false, icon: 'flask-conical' }
  ],
  agronomo: [
    { label: 'Auditoría ambiental y bioseguridad', type: 'ok', quick: false, icon: 'sprout' }
  ],
  vacunador: [
    { label: 'Vacunación de lote completada', type: 'ok', quick: false, icon: 'syringe' },
    { label: 'Fumigación y desinfección', type: 'ok', quick: true, icon: 'shield' }
  ],
  personalizado: [
    { label: 'Registro de actividad especial', type: 'ok', quick: false, icon: 'file-check' }
  ]
};

let db = {
  organizations: [],
  organizationMembers: [],
  customRoles: [],
  farms: [],
  users: [],
  farmMemberSheds: [],
  sheds: [],
  logs: [],
  inventoryItems: [],
  inventoryMovements: [],
  flockCycles: [],
  flockEvents: [],
  featureMigrationStatus: { quota: false, geofence: false, inventory: false, reportData: false, flock: false }
};
let currentUser = null;
let pendingReportAction = null;
let deferredInstallPrompt = null;
let compressedReportPhoto = null;
let reportPhotoPreviewUrl = null;
let activeQrScanner = null;
let activeBarcodeScanner = null;
let currentFarmDetailId = null;
let currentOrganizationDetailId = null;
let activeScanActions = [];
let scanEntryMethod = 'qr';
let currentShedDetailId = null;
let metricsRows = [];
let metricsInventoryRows = [];
let metricsFlockRows = [];
let metricsLowStockCount = null;
let metricsRequestSequence = 0;
let metricsContext = null;
let pendingReports = [];
let pendingSyncInProgress = false;
let swipeStartY = 0;
let pullRefreshInProgress = false;

function showAppLoading(message = 'Cargando Mack Control Agro…') {
  const screen = document.getElementById('app-loading-screen');
  if (!screen) return;
  screen.querySelector('span:last-child').textContent = message;
  screen.classList.remove('hidden');
  screen.classList.add('flex');
}

function hideAppLoading() {
  const screen = document.getElementById('app-loading-screen');
  if (!screen) return;
  screen.classList.add('hidden');
  screen.classList.remove('flex');
}

function applyAppTheme(theme) {
  const validThemes = ['negro', 'blanco', 'sky'];
  const selectedTheme = validThemes.includes(theme) ? theme : 'negro';
  document.getElementById('app-view').dataset.theme = selectedTheme;
  document.getElementById('landing-view').dataset.theme = selectedTheme;
  localStorage.setItem('mack-control-theme', selectedTheme);
  document.querySelectorAll('[data-theme-option]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.themeOption === selectedTheme));
  });
  document.querySelectorAll('[data-app-theme]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.appTheme === selectedTheme));
  });
  document.querySelector('meta[name="theme-color"]').content = {
    negro: '#0B0E14',
    blanco: '#F8FAFC',
    sky: '#E8F5FF'
  }[selectedTheme];
}

document.querySelectorAll('[data-app-theme]').forEach(button => {
  button.addEventListener('click', () => applyAppTheme(button.dataset.appTheme));
});

function getRoleLabel(roleId, customRoleId = null) {
  if (roleId === 'super_admin') return 'SuperAdmin Mackserviseg';
  if (roleId === 'organization_admin') return 'Administrador de Avícola';
  if (roleId === 'granja_admin' || roleId === 'farm_admin') return 'Administrador de Granja';
  if (roleId === 'personalizado' && customRoleId) {
    const customRole = db.customRoles.find(role => role.id === customRoleId);
    if (customRole) return customRole.name;
  }
  const found = ALL_ROLES.find(r => r.id === roleId);
  return found ? found.label : roleId;
}

function isManagementUser(user = currentUser) {
  return Boolean(user && ['super_admin', 'organization_admin', 'granja_admin'].includes(user.role));
}

function canManageOrganization(organizationId, user = currentUser) {
  return Boolean(user && (
    user.role === 'super_admin' ||
    (user.organizationMemberships || []).some(item =>
      item.organizationId === organizationId && item.role === 'organization_admin'
    )
  ));
}

function isActiveOrganization(organization) {
  return Boolean(organization && !organization.archivedAt);
}

function hasActiveOrganizationScope(organizationId) {
  return isActiveOrganization(db.organizations.find(item => item.id === organizationId)) ||
    db.farms.some(farm => farm.organizationId === organizationId && isActiveFarm(farm));
}

function isActiveFarm(farm) {
  return Boolean(farm && !farm.archivedAt);
}

function isActiveShed(shed) {
  if (!shed || shed.archivedAt) return false;
  return isActiveFarm(db.farms.find(item => item.id === shed.farmId));
}

function isFarmAdmin(user = currentUser, farmId = user?.farmId) {
  if (!user || !farmId) return false;
  const farm = db.farms.find(item => item.id === farmId);
  if (!isActiveFarm(farm)) return false;
  if (user.role === 'super_admin') return true;
  if (user.role === 'organization_admin') {
    return user.organizationMemberships?.some(item =>
      item.organizationId === farm.organizationId && item.role === 'organization_admin'
    ) === true;
  }
  return user.memberships?.some(membership =>
    membership.farmId === farmId && membership.role === 'farm_admin'
  ) || false;
}

function getAccessibleFarmIds() {
  if (!currentUser) return [];
  if (currentUser.role === 'super_admin') return db.farms.map(farm => farm.id);
  const ids = new Set((currentUser.memberships || []).map(membership => membership.farmId));
  const organizationIds = new Set((currentUser.organizationMemberships || [])
    .filter(membership => membership.role === 'organization_admin')
    .map(membership => membership.organizationId));
  db.farms.forEach(farm => {
    if (organizationIds.has(farm.organizationId)) ids.add(farm.id);
  });
  return [...ids];
}

function hasShedAccess(shed) {
  if (!currentUser || !isActiveShed(shed)) return false;
  if (currentUser.role === 'super_admin' || isFarmAdmin(currentUser, shed.farmId)) return true;
  const membership = currentUser.memberships?.find(item => item.farmId === shed.farmId);
  if (!membership) return false;
  return membership.allSheds || membership.shedIds.includes(shed.id);
}

function showToast(msg, type = 'ok') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  const color = type === 'alert' ? 'border-ducati/60 text-red-200' : 'border-emerald-500/50 text-emerald-200';
  el.className = `pointer-events-auto px-4 py-3 rounded-xl glass-panel border ${color} text-xs font-semibold shadow-xl`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

// Menú móvil
document.getElementById('mobile-menu-btn')?.addEventListener('click', () => {
  const menu = document.getElementById('mobile-menu');
  const button = document.getElementById('mobile-menu-btn');
  const isOpening = menu.classList.contains('hidden');
  menu.classList.toggle('hidden', !isOpening);
  button.setAttribute('aria-expanded', String(isOpening));
  button.setAttribute('aria-label', isOpening ? 'Cerrar menú' : 'Abrir menú');
});

document.querySelectorAll('#mobile-menu a').forEach(link => {
  link.addEventListener('click', () => {
    document.getElementById('mobile-menu').classList.add('hidden');
    document.getElementById('mobile-menu-btn').setAttribute('aria-expanded', 'false');
    document.getElementById('mobile-menu-btn').setAttribute('aria-label', 'Abrir menú');
  });
});

document.querySelectorAll('[data-theme-option]').forEach(button => {
  button.addEventListener('click', () => {
    const theme = button.dataset.themeOption;
    localStorage.setItem('mack-control-theme', theme);
    applyAppTheme(theme);
    document.getElementById('landing-view').dataset.theme = theme;
    document.querySelectorAll('[data-theme-option]').forEach(option => {
      option.setAttribute('aria-pressed', String(option === button));
    });
    const themeColors = {
      negro: '#0B0E14',
      blanco: '#F8FAFC',
      sky: '#E8F5FF'
    };
    document.querySelector('meta[name="theme-color"]').content = themeColors[theme];
  });
});

document.querySelectorAll('.install-app-button').forEach(button => {
  button.addEventListener('click', async () => {
    if (!deferredInstallPrompt) {
      showToast(isIosDevice
        ? 'En iPhone/iPad: abre Compartir y elige “Agregar a pantalla de inicio”.'
        : 'Busca “Instalar aplicación” o “Agregar a pantalla de inicio” en el menú del navegador.');
      return;
    }

    try {
      await deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
    } catch (error) {
      console.error('No se pudo iniciar la instalación de la app:', error);
      showToast('No se pudo iniciar la instalación. Inténtalo desde el menú del navegador.', 'alert');
    }
  });
});

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  deferredInstallPrompt = event;
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  document.querySelectorAll('.install-app-button').forEach(button => {
    button.classList.add('is-installed');
  });
});

const isIosDevice = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
const isStandaloneApp = window.matchMedia('(display-mode: standalone)').matches;

document.querySelectorAll(
  '#landing-view section:not(:first-of-type), #landing-view footer, #landing-view section:first-of-type .grid > div'
).forEach(section => {
  if (!section.hasAttribute('data-reveal')) section.setAttribute('data-reveal', '');
});

const revealObserver = 'IntersectionObserver' in window
  ? new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12 })
  : null;

function observeLandingReveals(root) {
  const targets = [];
  if (root instanceof Element && root.matches('#landing-view [data-reveal]')) targets.push(root);
  if (root.querySelectorAll) targets.push(...root.querySelectorAll('#landing-view [data-reveal]'));
  targets.forEach(target => {
    if (revealObserver) revealObserver.observe(target);
    else target.classList.add('is-visible');
  });
}

observeLandingReveals(document);
const pricingRevealGrid = document.getElementById('calc-plans-grid');
if (pricingRevealGrid && 'MutationObserver' in window && revealObserver) {
  new MutationObserver(records => {
    records.forEach(record => record.addedNodes.forEach(node => {
      if (node instanceof Element) observeLandingReveals(node);
    }));
  }).observe(pricingRevealGrid, { childList: true });
}

if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
  navigator.serviceWorker.register('./service-worker.js').catch(error => {
    console.error('No se pudo registrar el modo PWA:', error);
  });
}

if (isStandaloneApp) {
  document.querySelectorAll('.install-app-button').forEach(button => button.classList.add('is-installed'));
}

// Simulador Hero
function simulateHeroScan(type) {
  const box = document.getElementById('hero-sim-feedback');
  const now = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
  if (type === 'ok') {
    box.className = 'phone-feedback phone-feedback-success p-3 rounded-xl text-[11px] text-center';
    box.textContent = `Ronda sin novedad registrada • ${now} • GPS en rango (8m)`;
  } else {
    box.className = 'phone-feedback phone-feedback-alert p-3 rounded-xl text-[11px] text-center';
    box.textContent = `Alerta de incidente enviada al administrador • ${now}`;
  }
}

// Modales
function openModal(id) {
  const el = document.getElementById(id);
  el.classList.remove('hidden');
  el.classList.add('flex');
  if (window.lucide) lucide.createIcons();
}

function closeModal(id) {
  const el = document.getElementById(id);
  el.classList.add('hidden');
  el.classList.remove('flex');
  if (id === 'modal-report') resetReportPhoto();
}

function goToLogin(notice = '') {
  if (notice) sessionStorage.setItem('mack-login-notice', notice);
  window.location.replace('login.html');
}

function blobFromCanvas(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('El navegador no pudo procesar la imagen.'));
    }, 'image/jpeg', quality);
  });
}

async function compressReportPhoto(file) {
  if (!file.type.startsWith('image/')) {
    throw new Error('Selecciona un archivo de imagen válido.');
  }

  const sourceUrl = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('No se pudo leer esta imagen. Prueba con JPG, PNG o WebP.'));
      image.src = sourceUrl;
    });
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }

  let scale = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight));
  const qualities = [0.86, 0.78, 0.70, 0.62, 0.54, 0.46];

  for (let sizeAttempt = 0; sizeAttempt < 10; sizeAttempt += 1) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No se pudo preparar la imagen en este navegador.');

    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    for (const quality of qualities) {
      const blob = await blobFromCanvas(canvas, quality);
      if (blob.size <= MAX_REPORT_PHOTO_BYTES) return blob;
    }

    scale *= 0.82;
  }

  throw new Error('No se pudo reducir la imagen a 150 KB. Intenta con otra foto.');
}

function clearReportPhotoPreview() {
  if (reportPhotoPreviewUrl) URL.revokeObjectURL(reportPhotoPreviewUrl);
  reportPhotoPreviewUrl = null;
  compressedReportPhoto = null;
  document.getElementById('report-photo-preview').classList.add('hidden');
  document.getElementById('report-photo-preview-image').removeAttribute('src');
  document.getElementById('report-photo-status').textContent = '';
}

function resetReportPhoto() {
  clearReportPhotoPreview();
  document.getElementById('report-photo').value = '';
  document.getElementById('report-photo-error').textContent = '';
}

function formatPhotoSize(bytes) {
  return bytes >= 1000 * 1000
    ? `${(bytes / (1000 * 1000)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

document.getElementById('report-photo')?.addEventListener('change', async event => {
  const input = event.currentTarget;
  const file = input.files[0];
  if (!file) return;

  clearReportPhotoPreview();
  document.getElementById('report-photo-error').textContent = '';
  input.disabled = true;
  document.getElementById('report-photo-status').textContent = 'Comprimiendo en este dispositivo…';

  try {
    compressedReportPhoto = await compressReportPhoto(file);
    reportPhotoPreviewUrl = URL.createObjectURL(compressedReportPhoto);
    document.getElementById('report-photo-preview-image').src = reportPhotoPreviewUrl;
    document.getElementById('report-photo-preview').classList.remove('hidden');
    document.getElementById('report-photo-status').textContent =
      `${formatPhotoSize(file.size)} → ${formatPhotoSize(compressedReportPhoto.size)} (máximo 150 KB)`;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo comprimir la imagen.';
    document.getElementById('report-photo-error').textContent = message;
    input.value = '';
    showToast(message, 'alert');
  } finally {
    input.disabled = false;
  }
});

function getEnabledRoles(plan) {
  const maxCategory = plan === 'integral' ? 2 : plan === 'operational' ? 1 : 0;
  return Object.fromEntries(ALL_ROLES.map(role => [
    role.id,
    role.id === 'vigilante' || (role.category === 'operativo' && maxCategory >= 1) ||
      (role.category === 'integral' && maxCategory >= 2)
  ]));
}

function formatPersonName(fullName = '') {
  const [name = '', ...lastName] = fullName.trim().split(/\s+/);
  return { name, lastName: lastName.join(' ') };
}

function formatReportTime(timestamp) {
  return new Date(timestamp).toLocaleString('es-CO', {
    dateStyle: 'short',
    timeStyle: 'short'
  });
}

function createClientUuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isMissingMigrationColumn(error) {
  return error?.code === '42703' || error?.code === 'PGRST204' ||
    /column .* does not exist|could not find .* column/i.test(error?.message || '');
}

function isMissingMigrationFeature(error) {
  return isMissingMigrationColumn(error) || error?.code === '42P01' ||
    error?.code === 'PGRST205' ||
    /relation .* does not exist|could not find the table|schema cache.*table/i.test(error?.message || '');
}

async function loadAuthenticatedWorkspace(authUser) {
  const { data: profile, error: profileError } = await supabaseClient
    .from('profiles')
    .select('id, email, full_name')
    .eq('id', authUser.id)
    .single();
  if (profileError) throw profileError;

  const { data: platformAdmin, error: adminError } = await supabaseClient
    .from('platform_admins')
    .select('user_id')
    .eq('user_id', authUser.id)
    .maybeSingle();
  if (adminError) throw adminError;

  const { data: memberships, error: membershipError } = await supabaseClient
    .from('farm_members')
    .select('farm_id, user_id, role, custom_role_id, all_sheds');
  if (membershipError) throw membershipError;

  const { data: organizationMemberships, error: organizationMembershipError } = await supabaseClient
    .from('organization_members')
    .select('organization_id, user_id, role');
  if (organizationMembershipError) throw organizationMembershipError;

  const isPlatformAdmin = Boolean(platformAdmin);
  if (!isPlatformAdmin && !memberships.length && !organizationMemberships.length) {
    throw new Error('Tu cuenta todavía no está asignada a una avícola o granja. Contacta al administrador.');
  }

  const [
    { data: organizations, error: organizationsError },
    { data: farms, error: farmsError },
    { data: sheds, error: shedsError },
    { data: reports, error: reportsError },
    { data: customRoles, error: customRolesError },
    { data: farmMemberSheds, error: farmMemberShedsError }
  ] = await Promise.all([
    supabaseClient.from('organizations').select('id, name, slug, spreadsheet_id, archived_at').order('name'),
    supabaseClient.from('farms').select('id, organization_id, name, city, plan_tier, spreadsheet_tab, enabled_roles, archived_at').order('name'),
    supabaseClient.from('sheds').select('id, farm_id, name, qr_token, archived_at').order('name'),
    supabaseClient.from('reports')
      .select('id, farm_id, shed_id, action_label, report_type, notes, gps_latitude, gps_longitude, gps_accuracy_meters, reporter_name, reporter_role, created_at')
      .order('created_at', { ascending: false })
      .limit(250),
    supabaseClient.from('custom_roles').select('id, organization_id, name, capabilities').order('name'),
    supabaseClient.from('farm_member_sheds').select('farm_id, user_id, shed_id')
  ]);
  if (organizationsError) throw organizationsError;
  if (farmsError) throw farmsError;
  if (shedsError) throw shedsError;
  if (reportsError) throw reportsError;
  if (customRolesError) throw customRolesError;
  if (farmMemberShedsError) throw farmMemberShedsError;

  const [
    quotaResult,
    shedLocationResult,
    inventoryPermissionResult,
    reportMetadataResult,
    reportDataResult,
    flockSchemaResult
  ] = await Promise.all([
    supabaseClient.from('organizations').select('id, max_farms'),
    supabaseClient.from('sheds').select('id, latitude, longitude, radius_meters'),
    supabaseClient.from('farm_members').select('farm_id, user_id, can_manage_inventory'),
    supabaseClient.from('reports').select('id, entry_method, client_uuid'),
    supabaseClient.from('reports').select('id, operational_data').limit(1),
    supabaseClient.from('flock_cycles').select('id').limit(1)
  ]);
  [quotaResult, shedLocationResult, inventoryPermissionResult, reportMetadataResult].forEach(result => {
    if (result.error && !isMissingMigrationColumn(result.error)) throw result.error;
  });
  [reportDataResult, flockSchemaResult].forEach(result => {
    if (result.error && !isMissingMigrationFeature(result.error)) throw result.error;
  });
  const migrationStatus = {
    quota: !quotaResult.error,
    geofence: !shedLocationResult.error && !reportMetadataResult.error,
    inventory: !inventoryPermissionResult.error,
    reportData: !reportDataResult.error,
    flock: !flockSchemaResult.error
  };
  const organizationQuota = new Map((quotaResult.data || []).map(item => [item.id, item.max_farms]));
  const shedLocations = new Map((shedLocationResult.data || []).map(item => [item.id, item]));
  const memberPermissions = new Map((inventoryPermissionResult.data || []).map(item => [
    `${item.farm_id}:${item.user_id}`,
    item.can_manage_inventory
  ]));
  const reportMetadata = new Map((reportMetadataResult.data || []).map(item => [item.id, item]));

  const userIds = [...new Set([
    ...memberships.map(member => member.user_id),
    ...organizationMemberships.map(member => member.user_id)
  ])];
  const { data: profiles, error: profilesError } = userIds.length
    ? await supabaseClient.from('profiles').select('id, email, full_name').in('id', userIds)
    : { data: [], error: null };
  if (profilesError) throw profilesError;

  db.organizations = organizations.map(organization => ({
    ...organization,
    spreadsheetId: organization.spreadsheet_id,
    archivedAt: organization.archived_at,
    maxFarms: organizationQuota.get(organization.id) ?? 1
  }));
  db.organizationMembers = organizationMemberships.map(member => {
    const memberProfile = profiles.find(item => item.id === member.user_id);
    return {
      organizationId: member.organization_id,
      userId: member.user_id,
      role: member.role,
      name: memberProfile?.full_name || '',
      email: memberProfile?.email || ''
    };
  });
  db.customRoles = customRoles.map(role => ({
    id: role.id,
    organizationId: role.organization_id,
    name: role.name,
    capabilities: role.capabilities || []
  }));
  db.farms = farms.map(farm => ({
    id: farm.id,
    organizationId: farm.organization_id,
    name: farm.name,
    city: farm.city || '',
    spreadsheetTab: farm.spreadsheet_tab,
    archivedAt: farm.archived_at,
    organizationName: organizations.find(item => item.id === farm.organization_id)?.name || '',
    plan: farm.plan_tier,
    enabledRoles: { ...getEnabledRoles(farm.plan_tier), ...(farm.enabled_roles || {}) }
  }));
  db.sheds = sheds.map(shed => ({
    id: shed.id,
    farmId: shed.farm_id,
    name: shed.name,
    qrToken: shed.qr_token,
    archivedAt: shed.archived_at,
    latitude: shedLocations.get(shed.id)?.latitude ?? null,
    longitude: shedLocations.get(shed.id)?.longitude ?? null,
    radiusMeters: shedLocations.get(shed.id)?.radius_meters ?? 30
  }));
  db.farmMemberSheds = farmMemberSheds.map(assignment => ({
    farmId: assignment.farm_id,
    userId: assignment.user_id,
    shedId: assignment.shed_id
  }));
  db.logs = reports.map(report => {
    const shed = db.sheds.find(item => item.id === report.shed_id);
    return {
      id: report.id,
      farmId: report.farm_id,
      shedId: report.shed_id,
      shedName: shed ? shed.name : 'Galpón',
      userName: report.reporter_name,
      userRole: getRoleLabel(report.reporter_role),
      action: report.action_label,
      type: report.action_label.toLowerCase().includes('novedad') || report.action_label.toLowerCase().includes('incidente') ? 'alert' : 'ok',
      notes: report.notes,
      entryMethod: reportMetadata.get(report.id)?.entry_method || 'qr',
      clientUuid: reportMetadata.get(report.id)?.client_uuid || null,
      gps: report.gps_latitude === null
        ? 'Ubicación no registrada'
        : `${report.gps_latitude}, ${report.gps_longitude} (±${Math.round(report.gps_accuracy_meters || 0)} m)`,
      timestamp: formatReportTime(report.created_at)
    };
  });
  db.users = memberships.map(member => {
    const memberProfile = profiles.find(item => item.id === member.user_id);
    const person = formatPersonName(memberProfile ? memberProfile.full_name : '');
    const assignedShedIds = db.farmMemberSheds
      .filter(assignment => assignment.farmId === member.farm_id && assignment.userId === member.user_id)
      .map(assignment => assignment.shedId);
    const customRole = db.customRoles.find(role => role.id === member.custom_role_id);
    return {
      id: member.user_id,
      farmId: member.farm_id,
      name: person.name,
      lastName: person.lastName,
      email: memberProfile ? memberProfile.email : '',
      role: member.role === 'farm_admin' ? 'granja_admin' : member.role,
      customRoleId: member.custom_role_id,
      customRoleName: customRole?.name || '',
      allSheds: member.all_sheds,
      canManageInventory: memberPermissions.get(`${member.farm_id}:${member.user_id}`) === true,
      shedIds: assignedShedIds
    };
  });

  const userMemberships = memberships.filter(item => item.user_id === authUser.id).map(item => ({
    farmId: item.farm_id,
    role: item.role,
    customRoleId: item.custom_role_id,
    allSheds: item.all_sheds,
    canManageInventory: memberPermissions.get(`${item.farm_id}:${item.user_id}`) === true,
    shedIds: db.farmMemberSheds
      .filter(assignment => assignment.farmId === item.farm_id && assignment.userId === authUser.id)
      .map(assignment => assignment.shedId)
  }));
  const userOrganizationMemberships = organizationMemberships
    .filter(item => item.user_id === authUser.id)
    .map(item => ({ organizationId: item.organization_id, role: item.role }));
  const storedFarmId = localStorage.getItem(`mack-control-farm:${authUser.id}`);
  const organizationAdminIds = new Set(userOrganizationMemberships
    .filter(item => item.role === 'organization_admin')
    .map(item => item.organizationId));
  const defaultOrganizationFarm = db.farms.find(farm => organizationAdminIds.has(farm.organizationId));
  const currentMembership = userMemberships.find(item => item.farmId === storedFarmId) ||
    userMemberships[0] ||
    (defaultOrganizationFarm ? { farmId: defaultOrganizationFarm.id } : null);
  const isOrganizationAdmin = userOrganizationMemberships.some(item => item.role === 'organization_admin');
  if (!isPlatformAdmin && !currentMembership && !isOrganizationAdmin) {
    throw new Error('Tu cuenta no tiene acceso operativo a una granja. Contacta al administrador.');
  }
  const person = formatPersonName(profile.full_name || '');
  return {
    id: authUser.id,
    email: profile.email || authUser.email,
    name: person.name || 'Usuario',
    lastName: person.lastName,
    role: isPlatformAdmin
      ? 'super_admin'
      : isOrganizationAdmin
        ? 'organization_admin'
        : currentMembership?.role === 'farm_admin' ? 'granja_admin' : currentMembership?.role,
    farmId: currentMembership?.farmId || db.farms[0]?.id || null,
    memberships: userMemberships,
    organizationMemberships: userOrganizationMemberships,
    customRoleId: currentMembership?.customRoleId || null,
    featureMigrationStatus: migrationStatus
  };
}

function togglePasswordVisibility(inputId, button) {
  const input = document.getElementById(inputId);
  const isVisible = input.type === 'text';
  input.type = isVisible ? 'password' : 'text';
  button.setAttribute('aria-label', isVisible ? 'Mostrar contraseña' : 'Ocultar contraseña');
  button.setAttribute('title', isVisible ? 'Mostrar contraseña' : 'Ocultar contraseña');
  button.innerHTML = `<i data-lucide="${isVisible ? 'eye' : 'eye-off'}" class="w-4 h-4"></i>`;
  if (window.lucide) lucide.createIcons();
}

function saveNavigationState() {
  if (!currentUser) return;
  sessionStorage.setItem(`mack-control-view:${currentUser.id}`, JSON.stringify({
    tab: document.querySelector('.tab-btn.active')?.dataset.tab || 'logs',
    organizationId: currentOrganizationDetailId,
    farmId: currentFarmDetailId,
    shedId: currentShedDetailId,
    farmSection: document.getElementById('farm-inventory-view')?.classList.contains('hidden')
      ? 'sheds'
      : 'inventory'
  }));
}

function startSession(user, { notify = true } = {}) {
  currentUser = user;
  db.featureMigrationStatus = user.featureMigrationStatus || db.featureMigrationStatus;
  applyAppTheme(localStorage.getItem('mack-control-theme') || 'negro');
  document.getElementById('landing-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
  hideAppLoading();
  document.getElementById('app-user-name').textContent = `${user.name} ${user.lastName}`;
  document.getElementById('app-user-role').textContent = getRoleLabel(user.role, user.customRoleId);

  const isAdmin = isManagementUser(user);
  document.getElementById('nav-tab-admin').classList.toggle('hidden', user.role !== 'super_admin');
  document.getElementById('nav-tab-metrics').classList.toggle('hidden', !isAdmin);
  document.querySelector('[data-tab="sheds"]').classList.toggle('hidden', !isAdmin);
  document.getElementById('profile-name').textContent = `${user.name} ${user.lastName}`.trim();
  document.getElementById('profile-email').textContent = user.email;
  document.getElementById('profile-role').textContent = getRoleLabel(user.role, user.customRoleId);
  document.getElementById('profile-name-input').value = `${user.name} ${user.lastName}`.trim();

  populateFiltersAndSelects();
  renderOrganizationCards();
  renderLogs();
  renderSheds();
  renderScanActions();
  if (isAdmin) renderAdminPanel();
  renderProfileView();
  loadPendingReports().then(syncPendingReports);
  const storedState = sessionStorage.getItem(`mack-control-view:${user.id}`);
  if (storedState) {
    try {
      const state = JSON.parse(storedState);
      if (state.organizationId) openOrganizationProfile(state.organizationId);
      if (state.farmId) {
        openFarmSheds(state.farmId);
        if (state.shedId) openShedDetail(state.shedId);
        else if (state.farmSection === 'inventory') openFarmInventory();
      }
      switchTab(state.tab || 'logs');
    } catch (error) {
      console.error('Could not restore the previous app view:', error);
      sessionStorage.removeItem(`mack-control-view:${user.id}`);
      switchTab('logs');
    }
  } else {
    switchTab('logs');
  }
  if (notify && (Object.values(db.featureMigrationStatus).some(ready => !ready))) {
    showToast('Algunas mejoras necesitan actualizar la base de datos de Supabase antes de usarse.', 'alert');
  }
  if (notify) showToast(`Bienvenido, ${user.name}`);
}

async function logout() {
  const signedOutUserId = currentUser?.id;
  await stopQrScan();
  const { error } = await supabaseClient.auth.signOut();
  if (error) {
    showToast(`No se pudo cerrar sesión: ${error.message}`, 'alert');
    return;
  }
  if (signedOutUserId) sessionStorage.removeItem(`mack-control-view:${signedOutUserId}`);
  currentUser = null;
  goToLogin();
}

async function changePassword(e) {
  e.preventDefault();
  const form = e.currentTarget;
  const password = document.getElementById('new-password').value;
  const confirmation = document.getElementById('confirm-password').value;
  if (password.length < 12) {
    showToast('La contraseña debe tener al menos 12 caracteres.', 'alert');
    return;
  }
  if (password !== confirmation) {
    showToast('Las contraseñas no coinciden.', 'alert');
    return;
  }
  const submit = e.currentTarget.querySelector('[type="submit"]');
  submit.disabled = true;
  submit.textContent = 'Guardando…';
  showAppLoading('Guardando tu contraseña de forma segura…');
  try {
    const { data, error } = await supabaseClient.auth.updateUser({ password });
    if (error) {
      showToast(`No se guardó la contraseña: ${error.message}`, 'alert');
      return;
    }
    passwordSetupPending = false;
    history.replaceState(null, document.title, window.location.pathname);
    form.reset();
    closeModal('modal-password-update');
    if (data.user) {
      try {
        startSession(await loadAuthenticatedWorkspace(data.user), { notify: false });
      } catch (workspaceError) {
        const { error: signOutError } = await supabaseClient.auth.signOut();
        if (signOutError) console.error('Could not clear the session after workspace loading failed:', signOutError);
        const message = workspaceError instanceof Error ? workspaceError.message : 'No se pudo cargar tu perfil.';
        goToLogin(`Contraseña guardada correctamente. Para ingresar, revisa el acceso de tu cuenta: ${message}`);
        return;
      }
    }
    form.reset();
    showToast('Contraseña guardada y cuenta lista.');
  } catch (error) {
    showToast(`No se pudo guardar la contraseña: ${error instanceof Error ? error.message : 'Error de conexión.'}`, 'alert');
  } finally {
    submit.disabled = false;
    submit.textContent = 'Guardar contraseña';
    hideAppLoading();
  }
}

async function restoreAuthSession() {
  if (!supabaseClient) {
    hideAppLoading();
    return;
  }
  try {
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (!data.session) {
      hideAppLoading();
      return;
    }
    if (passwordSetupPending) {
      openModal('modal-password-update');
      hideAppLoading();
      return;
    }
    showAppLoading('Preparando tu espacio…');
    startSession(await loadAuthenticatedWorkspace(data.session.user));
  } catch (workspaceError) {
    const { error: signOutError } = await supabaseClient.auth.signOut();
    if (signOutError) console.error('Could not clear an invalid restored session:', signOutError);
    const message = workspaceError instanceof Error ? workspaceError.message : 'No se pudo restaurar la sesión.';
    goToLogin(message);
  }
}

function switchTab(tab) {
  const isAdmin = isManagementUser();
  if ((tab === 'sheds' && !isAdmin) || (tab === 'admin' && currentUser?.role !== 'super_admin') ||
    (tab === 'metrics' && !isAdmin)) tab = 'logs';
  if (tab !== 'scan') stopQrScan();
  ['logs', 'scan', 'sheds', 'admin', 'metrics', 'profile'].forEach(t => {
    document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== tab);
  });
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  saveNavigationState();
  if (tab === 'metrics') loadMetrics();
  if (window.lucide) lucide.createIcons();
}

function openProfile() {
  if (currentUser) switchTab('profile');
}

function renderProfileView() {
  if (!currentUser) return;
  const accessibleFarmIds = new Set(getAccessibleFarmIds());
  const farms = db.farms.filter(farm => accessibleFarmIds.has(farm.id) && isActiveFarm(farm));
  const organizations = db.organizations.filter(organization =>
    isActiveOrganization(organization) && (
      currentUser.role === 'super_admin' ||
      (currentUser.organizationMemberships || []).some(item => item.organizationId === organization.id) ||
      farms.some(farm => farm.organizationId === organization.id)
    )
  );
  const accessList = document.getElementById('profile-access-list');
  accessList.innerHTML = organizations.length
    ? organizations.map(organization => {
      const organizationFarms = farms.filter(farm => farm.organizationId === organization.id);
      return `<article class="rounded-xl glass-panel border border-white/10 p-4">
        <p class="font-semibold text-white">${escapeHtml(organization.name)}</p>
        ${organizationFarms.length
          ? organizationFarms.map(farm => {
            const sheds = db.sheds.filter(shed => shed.farmId === farm.id && hasShedAccess(shed));
            return `<div class="mt-3 border-l-2 border-klein/60 pl-3">
              <p class="text-sm text-slate-200">${escapeHtml(farm.name)}</p>
              <p class="mt-1 text-xs text-slate-400">${sheds.length
                ? sheds.map(shed => escapeHtml(shed.name)).join(' · ')
                : 'Sin galpones asignados'}</p>
            </div>`;
          }).join('')
          : '<p class="mt-2 text-xs text-slate-400">Acceso de administración de avícola.</p>'}
      </article>`;
    }).join('')
    : '<p class="text-sm text-slate-400">No hay accesos vinculados.</p>';

  const usersSection = document.getElementById('profile-users-section');
  usersSection.classList.toggle('hidden', !isManagementUser());
  if (!isManagementUser()) return;
  const organizationFilter = document.getElementById('profile-users-organization-filter');
  const filterWrap = document.getElementById('profile-users-filter-wrap');
  filterWrap.classList.toggle('hidden', currentUser.role !== 'super_admin');
  if (currentUser.role === 'super_admin') {
    const selectedOrganizationId = organizationFilter.value;
    organizationFilter.innerHTML = `<option value="all">Todas las avícolas</option>` +
      organizations.map(organization =>
      `<option value="${escapeHtml(organization.id)}">${escapeHtml(organization.name)}</option>`
      ).join('');
    organizationFilter.value = organizations.some(item => item.id === selectedOrganizationId)
      ? selectedOrganizationId
      : 'all';
  }
  const selectedOrganizationId = currentUser.role === 'super_admin'
    ? organizationFilter.value
    : null;
  const visibleUsers = db.users.filter(user =>
    accessibleFarmIds.has(user.farmId) &&
    isActiveFarm(db.farms.find(farm => farm.id === user.farmId)) &&
    (!selectedOrganizationId || selectedOrganizationId === 'all' ||
      db.farms.find(farm => farm.id === user.farmId)?.organizationId === selectedOrganizationId));
  const groupedUsers = [];
  visibleUsers.forEach(user => {
    let group = groupedUsers.find(item => item.id === user.id);
    if (!group) {
      group = { ...user, accesses: [] };
      groupedUsers.push(group);
    }
    if (!group.accesses.some(access => access.farmId === user.farmId)) {
      group.accesses.push(user);
    }
  });
  const farmUserCards = groupedUsers.map(user => {
    const entityId = `profile-${user.id}`;
    const accessRows = user.accesses.map(access => {
      const farm = db.farms.find(item => item.id === access.farmId);
      return `<div class="border-l-2 border-klein/60 pl-3">
        <p class="text-xs text-blue-300">${escapeHtml(farm?.name || 'Granja')} · ${escapeHtml(getRoleLabel(access.role, access.customRoleId))}</p>
      </div>`;
    }).join('');
    const canManage = user.accesses.some(access =>
      isFarmAdmin(currentUser, access.farmId) && access.id !== currentUser.id);
    return `<article class="entity-card rounded-xl glass-panel border border-white/10 p-4 space-y-3"
      data-entity-id="${escapeHtml(entityId)}" ontouchstart="beginEntitySwipe(event)"
      ontouchend="finishEntitySwipe(event, '${escapeHtml(entityId)}')">
        ${canManage ? `<button type="button" class="entity-action-toggle" onclick="openUserAccessModal('${escapeHtml(user.id)}')" aria-label="Gestionar accesos de ${escapeHtml(user.name || user.email)}"><i data-lucide="ellipsis" class="h-5 w-5"></i></button>` : ''}
        <div>
          <p class="font-semibold text-white">${escapeHtml(`${user.name} ${user.lastName}`.trim() || user.email)}</p>
          <p class="text-xs text-slate-400">${escapeHtml(user.email)}</p>
          <div class="mt-3 space-y-3">${accessRows}</div>
        </div>
      </article>`;
  });
  const organizationAdminCards = db.organizationMembers
    .filter(member => member.role === 'organization_admin' &&
      isActiveOrganization(db.organizations.find(item => item.id === member.organizationId)) &&
      (currentUser.role === 'super_admin' ||
        (currentUser.organizationMemberships || []).some(item => item.organizationId === member.organizationId)) &&
      (!selectedOrganizationId || selectedOrganizationId === 'all' ||
        member.organizationId === selectedOrganizationId))
    .map(member => {
      const organization = db.organizations.find(item => item.id === member.organizationId);
      const canManage = currentUser.role === 'super_admin' && member.userId !== currentUser.id;
      const entityId = `profile-${member.userId}-${member.organizationId}`;
      return `<article class="entity-card rounded-xl glass-panel border border-white/10 p-4 space-y-3"
        data-entity-id="${escapeHtml(entityId)}" ontouchstart="beginEntitySwipe(event)"
        ontouchend="finishEntitySwipe(event, '${escapeHtml(entityId)}')">
        ${canManage ? `<button type="button" class="entity-action-toggle" onclick="toggleEntityActions('${escapeHtml(entityId)}')" aria-label="Acciones de ${escapeHtml(member.name || member.email)}"><i data-lucide="ellipsis" class="h-5 w-5"></i></button>` : ''}
        <div>
          <p class="font-semibold text-white">${escapeHtml(member.name || member.email)}</p>
          <p class="text-xs text-slate-400">${escapeHtml(member.email)}</p>
          <p class="mt-1 text-xs text-blue-300">${escapeHtml(organization?.name || 'Avícola')} · Administrador</p>
        </div>
        ${canManage ? `<div class="entity-actions flex flex-wrap gap-2">
          <button type="button" data-email="${escapeHtml(member.email)}" onclick="sendMemberRecovery(this.dataset.email)" class="btn-outline rounded-lg px-3 py-2 text-xs">Enviar recuperación</button>
          <button type="button" onclick="removeOrganizationMember('${escapeHtml(member.organizationId)}', '${escapeHtml(member.userId)}')" class="btn-outline rounded-lg px-3 py-2 text-xs text-red-300">Quitar acceso</button>
        </div>` : ''}
      </article>`;
    });
  const userCards = [...farmUserCards, ...organizationAdminCards];
  document.getElementById('profile-users-list').innerHTML = userCards.length
    ? userCards.join('')
    : '<p class="text-sm text-slate-400">No hay usuarios para administrar.</p>';
  if (window.lucide) lucide.createIcons();
}

function openUserAccessModal(userId) {
  const user = db.users.find(item => item.id === userId);
  if (!user) {
    showToast('No se encontró el usuario seleccionado.', 'alert');
    return;
  }
  const accesses = db.users.filter(item =>
    item.id === userId && isActiveFarm(db.farms.find(farm => farm.id === item.farmId)));
  document.getElementById('user-access-modal-title').textContent =
    `${user.name || ''} ${user.lastName || ''}`.trim() || user.email;
  document.getElementById('user-access-modal-email').textContent = user.email;
  document.getElementById('user-access-recovery').onclick = () => sendMemberRecovery(user.email);
  document.getElementById('user-access-add').onclick = () => {
    closeModal('modal-user-access');
    openNewUserModal('add-access', userId);
  };
  document.getElementById('user-access-list').innerHTML = accesses.map(access => {
    const farm = db.farms.find(item => item.id === access.farmId);
    const canManage = isFarmAdmin(currentUser, access.farmId) && access.id !== currentUser.id;
    return `<div class="rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <div>
        <p class="font-semibold text-white">${escapeHtml(farm?.name || 'Granja')}</p>
        <p class="text-xs text-blue-300">${escapeHtml(getRoleLabel(access.role, access.customRoleId))}</p>
      </div>
      ${canManage ? `<div class="mt-3 flex flex-wrap gap-2">
        <button type="button" onclick="closeModal('modal-user-access'); editUserProfile('${escapeHtml(access.id)}', '${escapeHtml(access.farmId)}')" class="btn-secondary rounded-lg px-2.5 py-1.5 text-[11px]">Modificar</button>
        <button type="button" onclick="closeModal('modal-user-access'); removeFarmMember('${escapeHtml(access.id)}', '${escapeHtml(access.farmId)}')" class="btn-outline rounded-lg px-2.5 py-1.5 text-[11px] text-red-300">Quitar acceso</button>
      </div>` : '<p class="mt-2 text-[11px] text-slate-500">Sin acciones disponibles para esta granja.</p>'}
    </div>`;
  }).join('');
  openModal('modal-user-access');
}

async function saveOwnProfile(event) {
  event.preventDefault();
  const fullName = document.getElementById('profile-name-input').value.trim();
  if (fullName.length < 2) {
    showToast('Escribe tu nombre para guardarlo.', 'alert');
    return;
  }
  const { error } = await supabaseClient.from('profiles').update({ full_name: fullName }).eq('id', currentUser.id);
  if (error) {
    showToast(`No se pudo guardar el nombre: ${error.message}`, 'alert');
    return;
  }
  const person = formatPersonName(fullName);
  currentUser.name = person.name;
  currentUser.lastName = person.lastName;
  document.getElementById('app-user-name').textContent = fullName;
  document.getElementById('profile-name').textContent = fullName;
  showToast('Nombre de perfil actualizado.');
}

async function sendMemberRecovery(email) {
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin + window.location.pathname
  });
  if (error) {
    showToast(`No se pudo enviar la recuperación: ${error.message}`, 'alert');
    return;
  }
  showToast(`Enlace de recuperación enviado a ${email}.`);
}

async function removeOrganizationMember(organizationId, userId) {
  if (currentUser.role !== 'super_admin' || userId === currentUser.id ||
    !window.confirm('¿Quitar este administrador de la avícola? Su cuenta y accesos a otras granjas no se eliminarán.')) return;
  const { data, error } = await supabaseClient.from('organization_members')
    .delete().eq('organization_id', organizationId).eq('user_id', userId)
    .select('user_id').maybeSingle();
  if (error) {
    showToast(`No se pudo quitar el acceso: ${error.message}`, 'alert');
    return;
  }
  db.organizationMembers = db.organizationMembers.filter(member =>
    !(member.organizationId === organizationId && member.userId === userId));
  renderProfileView();
  renderOrganizationCards();
  showToast('Acceso de administración retirado.');
}

async function refreshWorkspace() {
  if (!currentUser || pullRefreshInProgress) return;
  pullRefreshInProgress = true;
  showAppLoading('Actualizando esta sección…');
  try {
    const { data, error } = await supabaseClient.auth.getUser();
    if (error) throw error;
    if (!data.user) throw new Error('Tu sesión terminó. Ingresa de nuevo.');
    startSession(await loadAuthenticatedWorkspace(data.user), { notify: false });
    showToast('Sección actualizada.');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo actualizar la sección.';
    showToast(message, 'alert');
  } finally {
    hideAppLoading();
    pullRefreshInProgress = false;
  }
}

function getVisibleSheds() {
  if (!currentUser) return [];
  const farmIds = new Set(getAccessibleFarmIds());
  return db.sheds.filter(shed =>
    farmIds.has(shed.farmId) && isActiveShed(shed) && hasShedAccess(shed)
  );
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function populateFiltersAndSelects() {
  const sheds = getVisibleSheds();
  const filterShed = document.getElementById('filter-shed');
  const scanSelect = document.getElementById('scan-shed-select');
  filterShed.innerHTML = `<option value="all">Todos los Galpones</option>` +
    sheds.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('');
  scanSelect.innerHTML = sheds.map(s => {
    const farm = db.farms.find(item => item.id === s.farmId);
    return `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} · ${escapeHtml(farm?.name || 'Granja')}</option>`;
  }).join('');
  scanSelect.value = '';
  document.getElementById('scanned-shed-card').classList.add('hidden');
  renderManualShedCards();

  const farmSelect = document.getElementById('admin-farm-select');
  if (farmSelect) {
    const farms = db.farms.filter(farm =>
      getAccessibleFarmIds().includes(farm.id) && isActiveFarm(farm)
    );
    farmSelect.innerHTML = farms.map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)}${f.city ? ` (${escapeHtml(f.city)})` : ''}</option>`).join('');
    if (currentUser.farmId && farms.some(farm => farm.id === currentUser.farmId)) {
      farmSelect.value = currentUser.farmId;
    }
    const organizationSelect = document.getElementById('admin-organization-select');
    if (organizationSelect) {
      const organizations = db.organizations.filter(organization =>
        isActiveOrganization(organization) && (
          currentUser.role === 'super_admin' ||
          (currentUser.organizationMemberships || []).some(item => item.organizationId === organization.id) ||
          farms.some(farm => farm.organizationId === organization.id)
        )
      );
      organizationSelect.innerHTML = organizations.map(organization =>
        `<option value="${escapeHtml(organization.id)}">${escapeHtml(organization.name)}</option>`
      ).join('');
      const selectedOrganizationId = db.farms.find(farm => farm.id === currentUser.farmId)?.organizationId;
      if (selectedOrganizationId && organizations.some(item => item.id === selectedOrganizationId)) {
        organizationSelect.value = selectedOrganizationId;
      }
    }
  }
  const organizationSelect = document.getElementById('new-farm-org');
  if (organizationSelect) {
    const organizationIds = currentUser.role === 'super_admin'
      ? new Set(db.organizations.map(organization => organization.id))
      : new Set((currentUser.organizationMemberships || [])
        .filter(membership => membership.role === 'organization_admin')
        .map(membership => membership.organizationId));
    organizationSelect.innerHTML = db.organizations.filter(organization =>
      organizationIds.has(organization.id) && isActiveOrganization(organization)
    )
      .map(organization => `<option value="${escapeHtml(organization.id)}">${escapeHtml(organization.name)}</option>`)
      .join('');
  }
}

function renderLogs() {
  const shedFilter = document.getElementById('filter-shed').value;
  const typeFilter = document.getElementById('filter-type').value;
  const accessibleFarmIds = new Set(getAccessibleFarmIds());
  let list = db.logs.filter(log => accessibleFarmIds.has(log.farmId));

  if (shedFilter !== 'all') list = list.filter(l => l.shedId === shedFilter);
  if (typeFilter !== 'all') list = list.filter(l => l.type === typeFilter);

  const container = document.getElementById('logs-list');
  const pendingCount = pendingReports.filter(report => report.userId === currentUser?.id).length;
  const pendingStatus = document.getElementById('pending-reports-status');
  pendingStatus.classList.toggle('hidden', pendingCount === 0);
  pendingStatus.textContent = pendingCount
    ? `${pendingCount} reporte${pendingCount === 1 ? '' : 's'} guardado${pendingCount === 1 ? '' : 's'} en este dispositivo; se sincronizará${pendingCount === 1 ? '' : 'n'} cuando haya conexión.`
    : '';
  if (!list.length) {
    container.innerHTML = `<div class="p-8 text-center rounded-2xl glass-panel border border-white/10 text-sm text-slate-400">No hay registros para este filtro.</div>`;
    return;
  }

  container.innerHTML = list.map(l => `
    <div class="p-4 rounded-2xl glass-panel border ${l.type === 'alert' ? 'border-ducati/40' : 'border-white/10'} flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div class="space-y-1">
        <div class="flex flex-wrap items-center gap-2">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${l.type === 'alert' ? 'bg-ducati/20 text-red-300' : 'bg-emerald-500/20 text-emerald-300'}">${escapeHtml(l.action)}</span>
          ${l.pending ? '<span class="rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">Pendiente de sincronizar</span>' : ''}
          <span class="text-sm font-bold text-white">${escapeHtml(l.shedName)}</span>
        </div>
        <p class="text-xs text-slate-300">${escapeHtml(l.notes || 'Sin detalle adicional.')}</p>
        <p class="text-[11px] text-slate-400">${escapeHtml(l.userName)} (${escapeHtml(l.userRole)}) • ${escapeHtml(l.gps)}</p>
      </div>
      <div class="flex items-center justify-between gap-3 shrink-0">
        <span class="text-[11px] text-slate-400">${escapeHtml(l.timestamp)}</span>
        <button type="button" onclick="shareLogWhatsApp('${escapeHtml(l.id)}')"
          class="rounded-lg bg-emerald-600/20 border border-emerald-500/40 px-3 py-2 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-600/30"
          aria-label="Compartir reporte de ${escapeHtml(l.shedName)} por WhatsApp">
          <i data-lucide="message-circle" class="inline h-4 w-4 align-middle"></i> WhatsApp
        </button>
      </div>
    </div>
  `).join('');
  if (window.lucide) lucide.createIcons();
}

function renderScanActions() {
  const container = document.getElementById('scan-actions-container');
  const selectedShed = db.sheds.find(shed => shed.id === document.getElementById('scan-shed-select').value);
  if (!selectedShed) {
    container.innerHTML = '<p class="sm:col-span-2 text-xs text-slate-400">Escanea un QR o selecciona un galpón para continuar.</p>';
    return;
  }
  const actions = getCurrentUserScanActions();
  activeScanActions = actions;
  if (!actions.length) {
    container.innerHTML = '<p class="sm:col-span-2 text-xs text-slate-400">Este rol aún no tiene acciones habilitadas. Contacta al administrador de la avícola.</p>';
    return;
  }

  container.innerHTML = actions.map((a, idx) => `
    <button onclick="triggerScanAction(${idx})"
      class="p-4 rounded-xl border text-left flex items-center gap-3 transition squash-btn ${
        a.type === 'alert'
          ? 'bg-ducati/15 border-ducati/40 text-red-200 hover:bg-ducati/25'
          : 'bg-emerald-600/15 border-emerald-500/40 text-emerald-200 hover:bg-emerald-600/25'
      }">
      <i data-lucide="${a.icon}" class="w-5 h-5 shrink-0"></i>
      <span class="text-sm font-semibold">${a.label}</span>
    </button>
  `).join('');
  if (window.lucide) lucide.createIcons();
}

function getCurrentUserScanActions() {
  if (currentUser?.role === 'super_admin') {
    return Object.values(ROLE_ACTIONS).flat();
  }
  const roleKey = ['super_admin', 'organization_admin', 'granja_admin'].includes(currentUser?.role)
    ? 'vigilante'
    : currentUser?.role;
  const customRole = roleKey === 'personalizado'
    ? db.customRoles.find(role => role.id === currentUser.customRoleId)
    : null;
  return customRole
    ? customRole.capabilities.map(capability => {
      const [sourceRole, index] = capability.split('.');
      return ROLE_ACTIONS[sourceRole]?.[Number(index)];
    }).filter(Boolean)
    : ROLE_ACTIONS[roleKey] || ROLE_ACTIONS.vigilante;
}

async function triggerShedReport(actionLabel) {
  const shed = db.sheds.find(item => item.id === currentShedDetailId);
  const actions = getCurrentUserScanActions();
  const actionIndex = actions.findIndex(action => action.label === actionLabel);
  if (!shed || actionIndex < 0) {
    showToast('Este rol no tiene habilitada esa acción.', 'alert');
    return;
  }
  document.getElementById('scan-shed-select').value = shed.id;
  activeScanActions = actions;
  scanEntryMethod = 'manual';
  await triggerScanAction(actionIndex);
}

function renderManualShedCards() {
  const container = document.getElementById('scan-shed-cards');
  if (!container) return;
  const search = document.getElementById('scan-shed-search').value.trim().toLocaleLowerCase();
  const selectedShedId = document.getElementById('scan-shed-select').value;
  const visibleSheds = getVisibleSheds().filter(shed => {
    if (!isActiveShed(shed)) return false;
    const farmName = db.farms.find(farm => farm.id === shed.farmId)?.name || 'Granja';
    return !search || `${shed.name} ${farmName}`.toLocaleLowerCase().includes(search);
  });
  container.innerHTML = visibleSheds.length
    ? visibleSheds.map(shed => {
      const farmName = db.farms.find(farm => farm.id === shed.farmId)?.name || 'Granja';
      const selected = shed.id === selectedShedId;
      return `<button type="button" onclick="selectShedManually('${escapeHtml(shed.id)}')"
        aria-pressed="${selected}"
        class="rounded-xl border ${selected ? 'border-emerald-400/60 bg-emerald-500/10' : 'border-white/10 bg-obsidian/50 hover:border-blue-400/50 hover:bg-blue-500/5'} p-3 text-left transition">
        <span class="block text-sm font-bold text-white">${escapeHtml(shed.name)}</span>
        <span class="mt-1 block text-xs text-slate-400">Granja: ${escapeHtml(farmName)}</span>
        <span class="mt-2 inline-flex items-center gap-1.5 text-[10px] ${shed.latitude === null || shed.longitude === null ? 'text-amber-300' : 'text-emerald-300'}">
          <i data-lucide="${shed.latitude === null || shed.longitude === null ? 'map-pin-off' : 'map-pin-check'}" class="h-3.5 w-3.5"></i>
          ${shed.latitude === null || shed.longitude === null ? 'Ubicación por calibrar' : 'Ubicación configurada'}
        </span>
      </button>`;
    }).join('')
    : '<p class="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs text-slate-400">No encontramos galpones con esa búsqueda.</p>';
  if (window.lucide) lucide.createIcons();
}

function selectShedManually(shedId = null) {
  const scanSelect = document.getElementById('scan-shed-select');
  if (shedId) scanSelect.value = shedId;
  const shed = db.sheds.find(item => item.id === scanSelect.value);
  if (shed) {
    scanEntryMethod = 'manual';
    showScannedShed(shed, { manual: true });
    if (shed.latitude === null || shed.longitude === null) {
      document.getElementById('qr-scan-status').textContent =
        'La ubicación de este galpón debe calibrarse antes de permitir registros manuales.';
    }
  }
  else renderScanActions();
}

function showScannedShed(shed, { manual = false } = {}) {
  const farm = db.farms.find(item => item.id === shed.farmId);
  const organization = db.organizations.find(item => item.id === farm?.organizationId);
  document.getElementById('scan-shed-select').value = shed.id;
  document.getElementById('scanned-shed-name').textContent = shed.name;
  document.getElementById('scanned-farm-name').textContent =
    `${farm?.name || 'Granja'}${organization ? ` · ${organization.name}` : ''}`;
  document.getElementById('scanned-shed-card').classList.remove('hidden');
  document.getElementById('qr-scan-status').textContent = manual
    ? 'Galpón seleccionado. Confirma la acción que corresponde a tu labor.'
    : 'QR reconocido. Confirma la acción que corresponde a tu labor.';
  renderManualShedCards();
  renderScanActions();
}

async function startQrScan() {
  if (!window.Html5Qrcode) {
    document.getElementById('qr-scan-status').textContent = 'No se pudo cargar el lector QR. Usa la selección manual.';
    return;
  }
  const reader = document.getElementById('qr-reader');
  reader.classList.remove('hidden');
  document.getElementById('stop-qr-scan').classList.remove('hidden');
  document.getElementById('qr-scan-status').textContent = 'Solicitando permiso para usar la cámara…';
  activeQrScanner = new Html5Qrcode('qr-reader');
  try {
    await activeQrScanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 240, height: 240 } },
      async decodedText => {
        await stopQrScan();
        const token = decodedText.trim();
        const shed = db.sheds.find(item => item.qrToken === token || item.id === token);
        if (!shed || !hasShedAccess(shed)) {
          document.getElementById('qr-scan-status').textContent = 'Ese código no corresponde a un galpón asignado a tu cuenta.';
          return;
        }
        scanEntryMethod = 'qr';
        showScannedShed(shed);
      },
      () => {}
    );
    document.getElementById('qr-scan-status').textContent = 'Apunta la cámara al código QR del galpón.';
  } catch (error) {
    activeQrScanner = null;
    reader.classList.add('hidden');
    document.getElementById('stop-qr-scan').classList.add('hidden');
    document.getElementById('qr-scan-status').textContent =
      error instanceof Error ? `No se pudo abrir la cámara: ${error.message}` : 'No se pudo abrir la cámara.';
  }
}

async function stopQrScan() {
  if (!activeQrScanner) return;
  const scanner = activeQrScanner;
  activeQrScanner = null;
  try {
    if (scanner.isScanning) await scanner.stop();
    scanner.clear();
  } catch (error) {
    showToast(`No se pudo cerrar la cámara: ${error.message}`, 'alert');
  }
  document.getElementById('qr-reader').classList.add('hidden');
  document.getElementById('stop-qr-scan').classList.add('hidden');
}

function getCurrentLocation() {
  if (!navigator.geolocation) {
    return Promise.reject(new Error('Este dispositivo no ofrece ubicación GPS.'));
  }
  const status = document.getElementById('gps-status');
  if (status) {
    status.innerHTML = '<i data-lucide="locate-fixed" class="w-3.5 h-3.5"></i> Solicitando GPS';
    if (window.lucide) lucide.createIcons();
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      position => {
        if (status) {
          status.innerHTML = '<i data-lucide="map-pin" class="w-3.5 h-3.5"></i> GPS listo';
          if (window.lucide) lucide.createIcons();
        }
        resolve(position.coords);
      },
      error => {
        if (status) {
          status.innerHTML = '<i data-lucide="map-pin-off" class="w-3.5 h-3.5"></i> GPS no disponible';
          if (window.lucide) lucide.createIcons();
        }
        reject(new Error(error.code === error.PERMISSION_DENIED
          ? 'Activa el permiso de ubicación para registrar la ronda.'
          : 'No se pudo obtener la ubicación GPS. Inténtalo de nuevo.'));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}

function getDistanceMeters(lat1, lng1, lat2, lng2) {
  const radians = value => value * Math.PI / 180;
  const deltaLat = radians(lat2 - lat1);
  const deltaLng = radians(lng2 - lng1);
  const a = Math.sin(deltaLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) *
    Math.sin(deltaLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function validateReportLocation(shed, coords, entryMethod) {
  if (!Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude) ||
    !Number.isFinite(coords.accuracy) || coords.accuracy > 65) {
    throw new Error('La precisión del GPS es insuficiente. Espera una mejor señal e inténtalo de nuevo.');
  }
  if (shed.latitude === null || shed.longitude === null) {
    if (entryMethod === 'manual') {
      throw new Error('El galpón aún no tiene ubicación calibrada. Solicita al administrador que registre el GPS en el sitio.');
    }
    return;
  }
  const distance = getDistanceMeters(
    coords.latitude,
    coords.longitude,
    shed.latitude,
    shed.longitude
  );
  if (distance > (shed.radiusMeters || 30)) {
    throw new Error(`Debes estar a menos de ${shed.radiusMeters || 30} m del galpón para registrar.`);
  }
}

function openPendingReportsDb() {
  if (!window.indexedDB) {
    return Promise.reject(new Error('Este navegador no permite guardar reportes sin conexión.'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('mack-control-agro-offline', 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('reports')) {
        request.result.createObjectStore('reports', { keyPath: 'clientUuid' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('No se pudo abrir la cola local de reportes.'));
  });
}

async function getPendingReports() {
  const database = await openPendingReportsDb();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('reports', 'readonly');
    const request = transaction.objectStore('reports').getAll();
    request.onsuccess = () => {
      database.close();
      resolve(request.result.sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
    };
    request.onerror = () => {
      database.close();
      reject(request.error || new Error('No se pudo leer la cola local de reportes.'));
    };
  });
}

async function savePendingReport(report) {
  const database = await openPendingReportsDb();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('reports', 'readwrite');
    transaction.objectStore('reports').put(report);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('No se pudo guardar el reporte sin conexión.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('Se canceló el guardado local del reporte.'));
    };
  });
}

async function deletePendingReport(clientUuid) {
  const database = await openPendingReportsDb();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('reports', 'readwrite');
    transaction.objectStore('reports').delete(clientUuid);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('No se pudo retirar el reporte sincronizado de la cola.'));
    };
  });
}

function isRetryableReportError(error) {
  const message = error instanceof Error ? error.message : String(error || '');
  return navigator.onLine === false || error instanceof TypeError ||
    error?.status === 0 || error?.status >= 500 ||
    /failed to fetch|network|load failed|fetch error|timeout/i.test(message);
}

async function persistReportRecord(record) {
  if (!currentUser || currentUser.id !== record.userId) {
    throw new Error('Vuelve a iniciar sesión con la cuenta que creó este reporte para sincronizarlo.');
  }
  let photoPath = null;
  if (record.photo) {
    photoPath = `${record.farmId}/${record.shedId}/${record.clientUuid}.jpg`;
    const { error: uploadError } = await supabaseClient.storage
      .from('report-evidence')
      .upload(photoPath, record.photo, { contentType: 'image/jpeg', upsert: true });
    if (uploadError) throw uploadError;
  }
  const reportPayload = {
    farm_id: record.farmId,
    shed_id: record.shedId,
    action_label: record.action,
    report_type: record.type,
    notes: record.notes,
    gps_latitude: record.latitude,
    gps_longitude: record.longitude,
    gps_accuracy_meters: record.accuracy,
    photo_path: photoPath
  };
  if (record.operationalData) {
    if (!currentUser.featureMigrationStatus?.reportData) {
      throw new Error('Aplica la migración de lotes y reportes estructurados antes de registrar cantidades.');
    }
    reportPayload.operational_data = record.operationalData;
  }
  if (currentUser.featureMigrationStatus?.geofence) {
    reportPayload.client_uuid = record.clientUuid;
    reportPayload.entry_method = record.entryMethod;
  }
  const { data, error } = await supabaseClient.from('reports')
    .insert(reportPayload)
    .select('id, created_at, reporter_name, reporter_role')
    .single();
  if (!error) return data;
  if (error.code === '23505' && currentUser.featureMigrationStatus?.geofence) {
    const { data: existing, error: existingError } = await supabaseClient.from('reports')
      .select('id, created_at, reporter_name, reporter_role')
      .eq('client_uuid', record.clientUuid)
      .maybeSingle();
    if (existingError) throw existingError;
    if (existing) return existing;
  }
  throw error;
}

function addQueuedReportToLog(record) {
  const shed = db.sheds.find(item => item.id === record.shedId);
  const log = {
    id: record.clientUuid,
    clientUuid: record.clientUuid,
    farmId: record.farmId,
    shedId: record.shedId,
    shedName: shed?.name || 'Galpón',
    userName: record.reporterName,
    userRole: record.reporterRole,
    action: record.action,
    type: record.type,
    notes: record.notes,
    entryMethod: record.entryMethod,
    gps: `${record.latitude.toFixed(5)}, ${record.longitude.toFixed(5)} (±${Math.round(record.accuracy)} m)`,
    timestamp: formatReportTime(record.createdAt),
    pending: true
  };
  db.logs = [log, ...db.logs.filter(item => item.clientUuid !== record.clientUuid)];
  renderLogs();
}

async function loadPendingReports() {
  try {
    pendingReports = await getPendingReports();
    pendingReports
      .filter(report => report.userId === currentUser?.id)
      .forEach(addQueuedReportToLog);
    renderLogs();
  } catch (error) {
    showToast(`No se pudo revisar la cola sin conexión: ${error.message}`, 'alert');
  }
}

async function syncPendingReports() {
  if (!currentUser || navigator.onLine === false ||
    !currentUser.featureMigrationStatus?.geofence || pendingSyncInProgress) return;
  pendingSyncInProgress = true;
  try {
    await syncPendingReportsQueue();
  } catch (error) {
    showToast(`Falló la sincronización de reportes pendientes: ${error.message}`, 'alert');
  } finally {
    pendingSyncInProgress = false;
  }
}

async function syncPendingReportsQueue() {
  let queue;
  try {
    queue = await getPendingReports();
  } catch (error) {
    showToast(`No se pudo abrir la cola de sincronización: ${error.message}`, 'alert');
    return;
  }
  pendingReports = queue;
  const userQueue = queue.filter(report => report.userId === currentUser.id);
  if (!userQueue.length) {
    renderLogs();
    return;
  }
  for (const queuedReport of userQueue) {
    try {
      const savedReport = await persistReportRecord(queuedReport);
      await deletePendingReport(queuedReport.clientUuid);
      db.logs = db.logs.map(log => log.clientUuid === queuedReport.clientUuid
        ? {
          ...log,
          id: savedReport.id,
          timestamp: formatReportTime(savedReport.created_at),
          userName: savedReport.reporter_name,
          userRole: getRoleLabel(savedReport.reporter_role),
          pending: false
        }
        : log);
      pendingReports = pendingReports.filter(report => report.clientUuid !== queuedReport.clientUuid);
    } catch (error) {
      if (isRetryableReportError(error)) {
        queuedReport.lastError = error.message;
        await savePendingReport(queuedReport);
        showToast('Hay reportes guardados que se enviarán cuando vuelva la conexión.', 'alert');
        break;
      }
      queuedReport.lastError = error.message;
      await savePendingReport(queuedReport);
      showToast(`El reporte pendiente no pudo sincronizarse: ${error.message}`, 'alert');
      break;
    }
  }
  renderLogs();
}

function getStructuredReportType(action) {
  if (action.label === 'Suministro de alimento / concentrado') return 'feed';
  if (action.label === 'Retiro y conteo de mortalidad') return 'mortality';
  return null;
}

function getFlockCycleAgeDays(startedAt, closedAt = null) {
  const endTime = closedAt ? new Date(closedAt).getTime() : Date.now();
  return Math.max(1, Math.floor((endTime - new Date(startedAt).getTime()) / 86400000) + 1);
}

async function loadFlockData(shedId) {
  if (!db.featureMigrationStatus.flock) {
    throw new Error('El registro de lotes requiere la migración de ciclos de crianza.');
  }
  const { data: cycles, error: cycleError } = await supabaseClient
    .from('flock_cycles')
    .select('id, farm_id, shed_id, name, breed_code, sex, initial_birds, started_at, status, closed_at, area_m2, closure_data')
    .eq('shed_id', shedId)
    .order('started_at', { ascending: false })
    .limit(10);
  if (cycleError) {
    if (isMissingMigrationFeature(cycleError)) db.featureMigrationStatus.flock = false;
    throw new Error(`No se pudo consultar el lote del galpón: ${cycleError.message}`);
  }

  const mappedCycles = (cycles || []).map(cycle => ({
    id: cycle.id,
    farmId: cycle.farm_id,
    shedId: cycle.shed_id,
    name: cycle.name,
    breedCode: cycle.breed_code,
    sex: cycle.sex,
    initialBirds: Number(cycle.initial_birds),
    startedAt: cycle.started_at,
    status: cycle.status,
    closedAt: cycle.closed_at,
    areaM2: cycle.area_m2 === null ? null : Number(cycle.area_m2),
    closureData: cycle.closure_data || {},
    currentPopulation: Number(cycle.initial_birds),
    ageDays: getFlockCycleAgeDays(cycle.started_at, cycle.closed_at)
  }));
  db.flockCycles = [
    ...db.flockCycles.filter(cycle => cycle.shedId !== shedId),
    ...mappedCycles
  ];

  const activeCycle = mappedCycles.find(cycle => cycle.status === 'active') || null;
  const cycleIds = mappedCycles.map(cycle => cycle.id);
  const eventsResult = cycleIds.length
    ? await supabaseClient.from('flock_events')
      .select('id, cycle_id, event_type, quantity, unit, metadata, occurred_at')
      .in('cycle_id', cycleIds)
      .in('event_type', ['FEED', 'MORTALITY', 'DISCARD', 'EXIT'])
      .order('occurred_at', { ascending: false })
      .limit(5000)
    : { data: [], error: null };
  if (eventsResult.error) {
    throw new Error(`No se pudieron consultar los registros del lote: ${eventsResult.error.message}`);
  }
  const events = (eventsResult.data || []).map(event => ({
    id: event.id,
    cycleId: event.cycle_id,
    type: event.event_type,
    quantity: Number(event.quantity),
    unit: event.unit,
    metadata: event.metadata || {},
    occurredAt: event.occurred_at
  }));
  db.flockEvents = [
    ...db.flockEvents.filter(event => !cycleIds.includes(event.cycleId)),
    ...events
  ];
  mappedCycles.forEach(cycle => {
    const cycleEvents = events.filter(event => event.cycleId === cycle.id);
    cycle.exitedBirds = cycleEvents
      .filter(event => event.type === 'EXIT')
      .reduce((total, event) => total + event.quantity, 0);
    cycle.discardedBirds = cycleEvents
      .filter(event => event.type === 'DISCARD')
      .reduce((total, event) => total + event.quantity, 0);
    cycle.currentPopulation = cycle.initialBirds - cycleEvents
      .filter(event => ['MORTALITY', 'DISCARD', 'EXIT'].includes(event.type))
      .reduce((total, event) => total + event.quantity, 0);
  });
  return activeCycle;
}

async function loadFarmFlockData(farmId) {
  if (!db.featureMigrationStatus.flock) return;
  const { data: cycles, error: cycleError } = await supabaseClient
    .from('flock_cycles')
    .select('id, farm_id, shed_id, name, breed_code, sex, initial_birds, started_at, status, closed_at, area_m2, closure_data')
    .eq('farm_id', farmId)
    .eq('status', 'active')
    .order('started_at', { ascending: false })
    .limit(5000);
  if (cycleError) {
    if (isMissingMigrationFeature(cycleError)) db.featureMigrationStatus.flock = false;
    throw new Error(`No se pudieron consultar los lotes de la granja: ${cycleError.message}`);
  }

  const mappedCycles = (cycles || []).map(cycle => ({
    id: cycle.id,
    farmId: cycle.farm_id,
    shedId: cycle.shed_id,
    name: cycle.name,
    breedCode: cycle.breed_code,
    sex: cycle.sex,
    initialBirds: Number(cycle.initial_birds),
    startedAt: cycle.started_at,
    status: cycle.status,
    closedAt: cycle.closed_at,
    areaM2: cycle.area_m2 === null ? null : Number(cycle.area_m2),
    closureData: cycle.closure_data || {},
    currentPopulation: Number(cycle.initial_birds),
    ageDays: getFlockCycleAgeDays(cycle.started_at, cycle.closed_at)
  }));
  const cycleIds = mappedCycles.map(cycle => cycle.id);
  const eventsResult = cycleIds.length
    ? await supabaseClient.from('flock_events')
    .select('id, cycle_id, event_type, quantity, unit, metadata, occurred_at')
      .in('cycle_id', cycleIds)
    .in('event_type', ['FEED', 'MORTALITY', 'DISCARD', 'EXIT'])
      .limit(5000)
    : { data: [], error: null };
  if (eventsResult.error) {
    throw new Error(`No se pudieron consultar los conteos de aves: ${eventsResult.error.message}`);
  }
  const events = (eventsResult.data || []).map(event => ({
    id: event.id,
    cycleId: event.cycle_id,
    type: event.event_type,
    quantity: Number(event.quantity),
    unit: event.unit,
    metadata: event.metadata || {},
    occurredAt: event.occurred_at
  }));
  mappedCycles.forEach(cycle => {
    cycle.currentPopulation -= events
      .filter(event => event.cycleId === cycle.id)
      .filter(event => ['MORTALITY', 'DISCARD', 'EXIT'].includes(event.type))
      .reduce((total, event) => total + event.quantity, 0);
  });
  db.flockCycles = [
    ...db.flockCycles.filter(cycle => cycle.farmId !== farmId || cycle.status === 'closed'),
    ...mappedCycles
  ];
  db.flockEvents = [
    ...db.flockEvents.filter(event => !cycleIds.includes(event.cycleId)),
    ...events
  ];
}

function renderChickIllustration(
  growthScale,
  className = 'flock-chick',
  illustrationKey = 'detail',
  breedCode = 'ROSS_308',
  ageDays = 1
) {
  const gradientId = `flock-chick-${String(illustrationKey).replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const palettes = {
    ROSS_308: { highlight: '#fff3a6', body: '#facc15', shade: '#d97706', wing: '#fde68a', wingShade: '#f59e0b' },
    COBB_500: { highlight: '#fff0bd', body: '#f4c95d', shade: '#bd741e', wing: '#f9df97', wingShade: '#d9a53b' },
    OTHER: { highlight: '#f4edce', body: '#d9c98b', shade: '#9a7747', wing: '#e9d9a6', wingShade: '#b59456' }
  };
  const palette = palettes[breedCode] || palettes.OTHER;
  const growth = Math.max(0, Math.min(1, (Number(ageDays) - 3) / 37));
  const bodyRx = 20 + growth * 13;
  const bodyRy = 18 + growth * 8;
  const bodyY = 57;
  const headX = 62 + growth;
  const headY = 33;
  const headRadius = 18 - growth * 7;
  const wingRx = 11 + growth * 8;
  const legWidth = 2.5 + growth;
  const grownBird = growth >= 0.55;
  const tail = grownBird
    ? `<path d="M29 52c-9-5-14-12-13-21 8 5 15 11 21 18z" fill="url(#${gradientId}-body)" stroke="${palette.shade}" stroke-opacity=".55" stroke-width="1.5"/>`
    : '';
  const crest = grownBird
    ? `<path d="M55 22c-4-7 1-10 5-6 2-7 8-7 8-1 5-2 8 3 4 7" fill="#dc2626" stroke="#991b1b" stroke-width="1"/>`
    : `<path d="M55 17c-4-7 2-9 5-4 3-6 8-3 6 2" fill="none" stroke="${palette.body}" stroke-width="4" stroke-linecap="round"/>`;
  const lowerNeck = grownBird
    ? `<path d="M70 39c5 4 3 8-1 8" fill="none" stroke="#dc2626" stroke-width="3" stroke-linecap="round"/>`
    : '';
  const legStartY = bodyY + bodyRy - 2;
  const legEndY = Math.min(89, legStartY + 9);
  const eyeX = headX + 5;
  const beakX = headX + headRadius - 2;
  const beakY = headY + 4;
  const breedName = breedCode === 'ROSS_308'
    ? 'Ross 308'
    : breedCode === 'COBB_500' ? 'Cobb 500' : 'otra línea';
  return `
    <svg class="${className}" style="transform:scale(${growthScale})" viewBox="0 0 96 96" role="img" aria-label="${grownBird ? 'Pollo' : 'Pollito'} ${breedName}, día ${ageDays}">
      <defs>
        <radialGradient id="${gradientId}-body" cx="35%" cy="28%" r="75%">
          <stop offset="0" stop-color="${palette.highlight}"/>
          <stop offset="0.62" stop-color="${palette.body}"/>
          <stop offset="1" stop-color="${palette.shade}"/>
        </radialGradient>
        <linearGradient id="${gradientId}-wing" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stop-color="${palette.wing}"/>
          <stop offset="1" stop-color="${palette.wingShade}"/>
        </linearGradient>
      </defs>
      <ellipse cx="46" cy="81" rx="${bodyRx + 3}" ry="5" fill="#020617" opacity=".42"/>
      ${tail}
      <ellipse cx="46" cy="${bodyY}" rx="${bodyRx}" ry="${bodyRy}" fill="url(#${gradientId}-body)" stroke="${palette.highlight}" stroke-opacity=".65" stroke-width="2"/>
      <circle cx="${headX}" cy="${headY}" r="${headRadius}" fill="url(#${gradientId}-body)" stroke="${palette.highlight}" stroke-opacity=".72" stroke-width="2"/>
      ${crest}
      <ellipse cx="${39 + growth * 4}" cy="56" rx="${wingRx}" ry="${8 + growth * 4}" fill="url(#${gradientId}-wing)" stroke="${palette.shade}" stroke-opacity=".5" stroke-width="1.5"/>
      <path d="M32 55c4-3 8-3 12-1m-9 5c4-2 7-2 10 0" fill="none" stroke="${palette.shade}" stroke-opacity=".5" stroke-width="1.2" stroke-linecap="round"/>
      <circle cx="${eyeX}" cy="${headY - 1}" r="2.7" fill="#172033"/>
      <circle cx="${eyeX + .8}" cy="${headY - 1.8}" r=".8" fill="#fff"/>
      <path d="m${beakX} ${beakY} 10 3-10 4z" fill="#f97316" stroke="#c2410c" stroke-width="1"/>
      ${lowerNeck}
      <path d="M36 ${legStartY}v${legEndY - legStartY}m18-${legEndY - legStartY}v${legEndY - legStartY}" stroke="#ea580c" stroke-width="${legWidth}" stroke-linecap="round"/>
      <path d="m36 ${legEndY}-5 2m5-2 4 2m14-2-5 2m5-2 4 2" stroke="#ea580c" stroke-width="${legWidth - .5}" stroke-linecap="round"/>
    </svg>`;
}

function renderEmptyShedIcon(className = 'flock-empty-shed') {
  return `<svg class="${className}" viewBox="0 0 48 48" fill="none" role="img" aria-label="Galpón sin lote activo">
    <path d="M5 21 24 7l19 14v20H5V21Z" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/>
    <path d="M17 41V26h14v15M11 22h26" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/>
    <path d="M24 29v5m0 4h.01" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
  </svg>`;
}

function openFlockCycleForm() {
  const shed = db.sheds.find(item => item.id === currentShedDetailId);
  if (!shed || !isFarmAdmin(currentUser, shed.farmId) || !db.featureMigrationStatus.flock) {
    showToast('No tienes permiso o falta actualizar el registro de lotes.', 'alert');
    return;
  }
  document.getElementById('flock-cycle-name').value = '';
  document.getElementById('flock-cycle-birds').value = '';
  document.getElementById('flock-cycle-breed').value = 'ROSS_308';
  document.getElementById('flock-cycle-sex').value = 'MIXED';
  document.getElementById('flock-cycle-area').value = '';
  openModal('modal-new-flock-cycle');
}

async function createFlockCycle(event) {
  event.preventDefault();
  const shed = db.sheds.find(item => item.id === currentShedDetailId);
  const birds = Number(document.getElementById('flock-cycle-birds').value);
  if (!shed || !isFarmAdmin(currentUser, shed.farmId) ||
    !Number.isInteger(birds) || birds < 1) {
    showToast('Verifica el galpón y registra un número entero de aves mayor que cero.', 'alert');
    return;
  }
  const { error } = await supabaseClient.from('flock_cycles').insert({
    farm_id: shed.farmId,
    shed_id: shed.id,
    name: document.getElementById('flock-cycle-name').value.trim(),
    breed_code: document.getElementById('flock-cycle-breed').value,
    sex: document.getElementById('flock-cycle-sex').value,
    initial_birds: birds,
    area_m2: document.getElementById('flock-cycle-area').value
      ? Number(document.getElementById('flock-cycle-area').value)
      : null
  }).select('id').single();
  if (error) {
    showToast(`No se pudo registrar la llegada de aves: ${error.message}`, 'alert');
    return;
  }
  try {
    await loadFlockData(shed.id);
  } catch (loadError) {
    showToast(`El lote se guardó, pero no se pudo actualizar la vista: ${loadError.message}`, 'alert');
  }
  renderShedDetail(shed);
  closeModal('modal-new-flock-cycle');
  showToast(`Lote "${document.getElementById('flock-cycle-name').value.trim()}" iniciado con ${birds.toLocaleString('es-CO')} aves.`);
}

function openFlockCycleClosureForm() {
  const shed = db.sheds.find(item => item.id === currentShedDetailId);
  const activeCycle = db.flockCycles.find(cycle =>
    cycle.shedId === currentShedDetailId && cycle.status === 'active'
  );
  if (!shed || !activeCycle || !isFarmAdmin(currentUser, shed.farmId)) {
    showToast('No hay un lote activo que puedas cerrar en este galpón.', 'alert');
    return;
  }
  const optionalFields = [
    'flock-close-dispatched-birds',
    'flock-close-average-weight',
    'flock-close-total-weight',
    'flock-close-sanitation-days',
    'flock-close-lona-received',
    'flock-close-lona-returned',
    'flock-close-empty-lonas',
    'flock-close-strips',
    'flock-close-vaccine-doses',
    'flock-close-medication-cost',
    'flock-close-supervisor',
    'flock-close-veterinarian',
    'flock-close-management'
  ];
  optionalFields.forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('flock-close-discarded-birds').value = '0';
  document.getElementById('flock-close-area').value = activeCycle.areaM2 || '';
  document.getElementById('flock-close-population-note').textContent =
    `Aves disponibles según los registros: ${Math.max(0, activeCycle.currentPopulation).toLocaleString('es-CO')}.`;
  openModal('modal-close-flock-cycle');
}

function getOptionalNumericInput(id, integer = false) {
  const value = document.getElementById(id).value.trim();
  if (!value) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || (integer && !Number.isInteger(number))) {
    return null;
  }
  return number;
}

async function closeCurrentFlockCycle(event) {
  event.preventDefault();
  const form = document.getElementById('flock-cycle-close-form');
  if (!form.reportValidity()) return;
  const shed = db.sheds.find(item => item.id === currentShedDetailId);
  const activeCycle = db.flockCycles.find(cycle =>
    cycle.shedId === currentShedDetailId && cycle.status === 'active'
  );
  if (!shed || !activeCycle || !isFarmAdmin(currentUser, shed.farmId)) {
    showToast('No hay un lote activo que puedas cerrar en este galpón.', 'alert');
    return;
  }
  const closingData = {
    dispatched_birds: getOptionalNumericInput('flock-close-dispatched-birds', true),
    discarded_birds: getOptionalNumericInput('flock-close-discarded-birds', true) ?? 0,
    average_final_weight_kg: getOptionalNumericInput('flock-close-average-weight'),
    total_live_weight_kg: getOptionalNumericInput('flock-close-total-weight'),
    area_m2: getOptionalNumericInput('flock-close-area'),
    sanitation_days: getOptionalNumericInput('flock-close-sanitation-days', true),
    lona_bags_received: getOptionalNumericInput('flock-close-lona-received', true),
    lona_bags_returned: getOptionalNumericInput('flock-close-lona-returned', true),
    empty_lonas_count: getOptionalNumericInput('flock-close-empty-lonas', true),
    strips_count: getOptionalNumericInput('flock-close-strips', true),
    vaccine_doses: getOptionalNumericInput('flock-close-vaccine-doses', true),
    medication_cost_cop: getOptionalNumericInput('flock-close-medication-cost'),
    supervisor_signature: document.getElementById('flock-close-supervisor').value.trim() || null,
    veterinarian_signature: document.getElementById('flock-close-veterinarian').value.trim() || null,
    management_signature: document.getElementById('flock-close-management').value.trim() || null
  };
  const remainingBirds = Math.max(0, activeCycle.currentPopulation);
  if (closingData.discarded_birds > remainingBirds ||
    (closingData.dispatched_birds !== null &&
      closingData.dispatched_birds > remainingBirds - closingData.discarded_birds)) {
    showToast('Las aves despachadas y los descartes no pueden superar las aves disponibles.', 'alert');
    return;
  }
  const { data, error } = await supabaseClient.rpc('close_flock_cycle', {
    target_cycle_id: activeCycle.id,
    closing_data: closingData
  });
  if (error) {
    showToast(`No se pudo cerrar el lote: ${error.message}`, 'alert');
    return;
  }
  try {
    await loadFlockData(shed.id);
  } catch (loadError) {
    showToast(`El lote se cerró, pero no se pudo actualizar la vista: ${loadError.message}`, 'alert');
  }
  renderShedDetail(shed);
  closeModal('modal-close-flock-cycle');
  const exitLabel = closingData.dispatched_birds === null ? 'Salida estimada' : 'Salida registrada';
  showToast(`${exitLabel}: ${Number(data).toLocaleString('es-CO')} aves. Ya puedes registrar el ingreso del siguiente lote.`);
}

function renderFlockDetail(shed) {
  const summary = document.getElementById('shed-flock-summary');
  const startButton = document.getElementById('shed-cycle-start');
  const closeButton = document.getElementById('shed-cycle-close');
  if (!summary || !startButton || !closeButton) return;
  const cyclesAvailable = db.featureMigrationStatus.flock;
  const activeCycle = db.flockCycles.find(cycle =>
    cycle.shedId === shed.id && cycle.status === 'active'
  );
  const canManage = isFarmAdmin(currentUser, shed.farmId);
  startButton.classList.toggle('hidden', !cyclesAvailable || !canManage || Boolean(activeCycle));
  closeButton.classList.toggle('hidden', !cyclesAvailable || !canManage || !activeCycle);
  document.getElementById('shed-cycle-weigh')?.classList.toggle('hidden', !cyclesAvailable || !activeCycle);

  if (!cyclesAvailable) {
    summary.textContent = 'El registro de lotes estará disponible al instalar la actualización de ciclos.';
    return;
  }
  if (!activeCycle) {
    const lastCycle = db.flockCycles
      .filter(cycle => cycle.shedId === shed.id && cycle.status === 'closed')
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    summary.innerHTML = `<div class="flex items-center gap-3">
      ${renderEmptyShedIcon()}
      <div>
        <p class="text-sm font-semibold text-slate-200">Sin lote activo · 0 aves registradas</p>
        <p class="mt-1 text-xs text-slate-400">Registra la llegada de aves para llevar el conteo del ciclo.</p>
      </div>
    </div>
      ${lastCycle ? `
        <p class="mt-2 text-[11px] text-slate-400">Última salida: ${lastCycle.exitedBirds.toLocaleString('es-CO')} aves · ${escapeHtml(lastCycle.name)}</p>
        ${canManage ? `<div class="mt-3 flex flex-wrap gap-2">
          <button type="button" onclick="downloadFlockExecutiveExcel('${escapeHtml(lastCycle.id)}')" class="btn-outline rounded-xl px-3 py-2 text-xs">Reporte ejecutivo Excel</button>
          <button type="button" onclick="downloadFlockExecutivePdf('${escapeHtml(lastCycle.id)}')" class="btn-secondary rounded-xl px-3 py-2 text-xs">Reporte ejecutivo PDF</button>
        </div>` : ''}
      ` : ''}`;
    return;
  }

  const population = Math.max(0, activeCycle.currentPopulation);
  const breedName = activeCycle.breedCode === 'ROSS_308'
    ? 'Ross 308'
    : activeCycle.breedCode === 'COBB_500' ? 'Cobb 500' : 'Otra línea';
  if (population === 0) {
    summary.innerHTML = `<div class="flex items-center gap-3">
      ${renderEmptyShedIcon()}
      <div>
        <p class="text-sm font-semibold text-slate-200">${escapeHtml(activeCycle.name)} · 0 aves registradas</p>
        <p class="mt-1 text-xs text-slate-400">${breedName} · Día ${activeCycle.ageDays}. Revisa el lote y registra su salida cuando corresponda.</p>
      </div>
    </div>`;
    return;
  }
  const growthScale = Math.min(1.45, 0.52 + activeCycle.ageDays / 34);
  summary.innerHTML = `
    <div class="flex items-center gap-4">
      ${renderChickIllustration(growthScale, 'flock-chick shrink-0', `${shed.id}-detail`, activeCycle.breedCode, activeCycle.ageDays)}
      <div>
        <p class="text-sm font-semibold text-white">${escapeHtml(activeCycle.name)} · ${population.toLocaleString('es-CO')} aves aprox.</p>
        <p class="mt-1 text-xs text-slate-400">${breedName} · Día ${activeCycle.ageDays} · Inicio ${escapeHtml(formatReportTime(activeCycle.startedAt))}</p>
      </div>
    </div>
    <p class="mt-2 text-[11px] text-slate-400">Conteo estimado con los ingresos, mortalidad y salidas registrados.</p>
  `;
  if (window.lucide) lucide.createIcons();
}

function formatExecutiveNumber(value, decimals = 2) {
  return value === null || !Number.isFinite(Number(value))
    ? 'No registrado'
    : Number(value).toLocaleString('es-CO', {
      minimumFractionDigits: 0,
      maximumFractionDigits: decimals
    });
}

function getExecutiveMetric(value, unit = '') {
  if (value === null || value === undefined || value === '') return 'No registrado';
  return `${formatExecutiveNumber(value)}${unit ? ` ${unit}` : ''}`;
}

function isMissingExecutiveValue(value) {
  return value === null || value === undefined || value === '';
}

function getFlockWeekMortality(cycle, events) {
  const firstWeek = events
    .filter(event => event.type === 'MORTALITY')
    .filter(event => getFlockCycleAgeDays(cycle.startedAt, event.occurredAt) <= 7)
    .reduce((sum, event) => sum + event.quantity, 0);
  const weeksTwoToSix = events
    .filter(event => event.type === 'MORTALITY')
    .filter(event => {
      const age = getFlockCycleAgeDays(cycle.startedAt, event.occurredAt);
      return age >= 8 && age <= 42;
    })
    .reduce((sum, event) => sum + event.quantity, 0);
  return { firstWeek, weeksTwoToSix };
}

function distanceBetweenCoordinates(lat1, lon1, lat2, lon2) {
  const toRadians = degrees => degrees * Math.PI / 180;
  const deltaLatitude = toRadians(lat2 - lat1);
  const deltaLongitude = toRadians(lon2 - lon1);
  const haversine = Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) *
    Math.sin(deltaLongitude / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

async function getFlockExecutiveReport(cycleId) {
  let cycle = db.flockCycles.find(item => item.id === cycleId);
  if (!cycle || cycle.status !== 'closed') {
    showToast('El reporte ejecutivo está disponible para lotes cerrados.', 'alert');
    return null;
  }
  const shed = db.sheds.find(item => item.id === cycle.shedId);
  const farm = db.farms.find(item => item.id === cycle.farmId);
  if (!shed || !farm || !isFarmAdmin(currentUser, cycle.farmId)) {
    showToast('No tienes permiso para descargar el reporte de este lote.', 'alert');
    return null;
  }

  try {
    await loadFlockData(shed.id);
  } catch (error) {
    showToast(`No se pudieron cargar los datos del lote: ${error.message}`, 'alert');
    return null;
  }
  cycle = db.flockCycles.find(item => item.id === cycleId) || cycle;
  const events = db.flockEvents.filter(event => event.cycleId === cycle.id);
  const feedEvents = events.filter(event => event.type === 'FEED');
  const itemIds = [...new Set(feedEvents
    .map(event => event.metadata?.inventory_item_id)
    .filter(Boolean))];
  let itemNames = new Map();
  if (itemIds.length) {
    const { data: items, error } = await supabaseClient
      .from('farm_inventory_items')
      .select('id, name')
      .eq('farm_id', farm.id)
      .in('id', itemIds);
    if (error) {
      showToast(`No se pudieron consultar los nombres de los alimentos: ${error.message}`, 'alert');
      return null;
    }
    itemNames = new Map((items || []).map(item => [item.id, item.name]));
  }

  const periodEnd = cycle.closedAt || new Date().toISOString();
  const { data: reports, error: reportsError } = await supabaseClient
    .from('reports')
    .select('action_label, entry_method, gps_latitude, gps_longitude, gps_accuracy_meters, created_at')
    .eq('farm_id', farm.id)
    .eq('shed_id', shed.id)
    .gte('created_at', cycle.startedAt)
    .lte('created_at', periodEnd)
    .order('created_at', { ascending: true })
    .limit(5000);
  if (reportsError) {
    showToast(`No se pudieron consultar los reportes del lote: ${reportsError.message}`, 'alert');
    return null;
  }
  const reportRows = reports || [];
  const noveltyCount = reportRows.filter(report => /novedad|incidente|alerta/i.test(report.action_label || '')).length;
  const missingGpsCount = reportRows.filter(report =>
    report.gps_latitude === null || report.gps_longitude === null
  ).length;
  const nightReportCount = reportRows.filter(report => {
    const hour = Number(new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Bogota',
      hour: '2-digit',
      hourCycle: 'h23'
    }).format(new Date(report.created_at)));
    return hour >= 22 || hour < 6;
  }).length;
  const shedLocationResult = await supabaseClient
    .from('sheds')
    .select('latitude, longitude, radius_meters')
    .eq('id', shed.id)
    .eq('farm_id', farm.id)
    .maybeSingle();
  if (shedLocationResult.error) {
    showToast(`No se pudo consultar la ubicación del galpón: ${shedLocationResult.error.message}`, 'alert');
    return null;
  }
  const shedLocation = shedLocationResult.data;
  const outsideGpsCount = shedLocation?.latitude === null || shedLocation?.latitude === undefined
    ? null
    : reportRows.filter(report => report.gps_latitude !== null &&
      report.gps_longitude !== null &&
      distanceBetweenCoordinates(
        shedLocation.latitude,
        shedLocation.longitude,
        report.gps_latitude,
        report.gps_longitude
      ) > shedLocation.radius_meters
    ).length;

  const mortality = events.filter(event => event.type === 'MORTALITY')
    .reduce((sum, event) => sum + event.quantity, 0);
  const discarded = events.filter(event => event.type === 'DISCARD')
    .reduce((sum, event) => sum + event.quantity, 0);
  const dispatched = events.filter(event => event.type === 'EXIT')
    .reduce((sum, event) => sum + event.quantity, 0);
  const birdBalance = cycle.initialBirds - mortality - discarded - dispatched;
  const mortalityRate = mortality / cycle.initialBirds * 100;
  const viability = dispatched / cycle.initialBirds * 100;
  const closure = cycle.closureData || {};
  const avgWeight = Number(closure.average_final_weight_kg) > 0
    ? Number(closure.average_final_weight_kg)
    : null;
  const totalLiveWeight = Number(closure.total_live_weight_kg) > 0
    ? Number(closure.total_live_weight_kg)
    : avgWeight !== null && dispatched > 0 ? avgWeight * dispatched : null;
  const calculatedAverageWeight = avgWeight !== null
    ? avgWeight
    : totalLiveWeight !== null && dispatched > 0 ? totalLiveWeight / dispatched : null;
  const feedByUnit = new Map();
  const feedByStage = new Map();
  feedEvents.forEach(event => {
    const unit = String(event.unit || 'unidad').trim() || 'unidad';
    const current = feedByUnit.get(unit) || 0;
    feedByUnit.set(unit, current + event.quantity);
    const itemName = itemNames.get(event.metadata?.inventory_item_id) || 'Producto sin nombre';
    const normalizedName = itemName.toLocaleLowerCase('es-CO');
    const stage = /pre.?iniciador/.test(normalizedName) ? 'Pre-iniciador'
      : /iniciador/.test(normalizedName) ? 'Iniciador'
        : /engorde|crecimiento/.test(normalizedName) ? 'Engorde'
          : /finalizador/.test(normalizedName) ? 'Finalizador' : 'Otros productos';
    const stageKey = `${stage}|${unit}`;
    feedByStage.set(stageKey, (feedByStage.get(stageKey) || 0) + event.quantity);
  });
  const feedSummaryKg = FarmAnalytics.summarizeFeed(feedEvents);
  const totalFeedKg = feedEvents.length && !Object.keys(feedSummaryKg.unconverted).length
    ? feedSummaryKg.kg
    : null;
  const feedSacks40Kg = totalFeedKg === null ? null : totalFeedKg / FarmAnalytics.BAG_KG;
  const feedUnitSummary = [...feedByUnit.entries()]
    .map(([unit, quantity]) => `${formatExecutiveNumber(quantity)} ${unit}`)
    .join(' · ') || null;
  const fcr = totalFeedKg !== null && totalLiveWeight !== null && totalLiveWeight > 0
    ? totalFeedKg / totalLiveWeight
    : null;
  const iep = fcr !== null && calculatedAverageWeight !== null && cycle.ageDays > 0
    ? (viability * calculatedAverageWeight) / (cycle.ageDays * fcr) * 100
    : null;
  const weeklyMortality = getFlockWeekMortality(cycle, events);
  const stageRows = [...feedByStage.entries()];
  const zona = db.organizations.find(item => item.id === farm.organizationId)?.name || 'No registrado';
  return {
    cycle,
    shed,
    farm,
    organizationName: zona,
    events,
    reportRows,
    mortality,
    discarded,
    dispatched,
    birdBalance,
    mortalityRate,
    viability,
    averageWeight: calculatedAverageWeight,
    totalLiveWeight,
    totalFeedKg,
    feedSacks40Kg,
    feedUnitSummary,
    fcr,
    iep,
    weeklyMortality,
    stageRows,
    noveltyCount,
    missingGpsCount,
    outsideGpsCount,
    nightReportCount,
    closure,
    areaM2: Number(closure.area_m2) > 0 ? Number(closure.area_m2) : cycle.areaM2,
    isEstimatedDispatch: closure.dispatched_birds_recorded === false
  };
}

function getFlockExecutiveRows(report) {
  const {
    cycle, shed, farm, organizationName, mortality, discarded, dispatched,
    birdBalance, mortalityRate, viability, averageWeight, totalLiveWeight,
    feedUnitSummary, totalFeedKg, feedSacks40Kg, fcr, iep, weeklyMortality, stageRows,
    noveltyCount, missingGpsCount, outsideGpsCount, nightReportCount, closure,
    areaM2, isEstimatedDispatch
  } = report;
  const rows = [
    ['Identificación', 'Avícola', organizationName, 'Dato de la cuenta'],
    ['Identificación', 'Granja', farm.name, 'Dato registrado'],
    ['Identificación', 'Galpón', shed.name, 'Dato registrado'],
    ['Identificación', 'Área del galpón', getExecutiveMetric(areaM2, 'm²'), areaM2 ? 'Dato registrado' : 'No registrado'],
    ['Identificación', 'Código del lote', cycle.name, 'Dato registrado'],
    ['Identificación', 'Genética', cycle.breedCode === 'ROSS_308' ? 'Ross 308' : cycle.breedCode === 'COBB_500' ? 'Cobb 500' : 'Otra línea', 'Dato registrado'],
    ['Identificación', 'Inicio', formatReportTime(cycle.startedAt), 'Dato registrado'],
    ['Identificación', 'Cierre / salida', cycle.closedAt ? formatReportTime(cycle.closedAt) : 'No registrado', 'Dato registrado'],
    ['Identificación', 'Edad al cierre', getExecutiveMetric(cycle.ageDays, 'días'), 'Calculada desde la fecha de ingreso'],
    ['Identificación', 'Vacío sanitario', getExecutiveMetric(closure.sanitation_days, 'días'), 'Dato declarado al cerrar el lote'],
    ['Aves', 'Aves recibidas', getExecutiveMetric(cycle.initialBirds, 'aves'), 'Dato registrado'],
    ['Aves', 'Mortalidad acumulada', `${formatExecutiveNumber(mortality)} aves (${formatExecutiveNumber(mortalityRate)} %)`, 'Calculada con los reportes registrados'],
    ['Aves', 'Mortalidad · semana 1', getExecutiveMetric(weeklyMortality.firstWeek, 'aves'), 'Calculada por fecha del reporte'],
    ['Aves', 'Mortalidad · semanas 2–6', getExecutiveMetric(weeklyMortality.weeksTwoToSix, 'aves'), 'Calculada por fecha del reporte'],
    ['Aves', 'Descartes / selección', getExecutiveMetric(discarded, 'aves'), 'Dato registrado al cerrar el lote'],
    ['Aves', 'Aves despachadas', `${formatExecutiveNumber(dispatched)} aves${isEstimatedDispatch ? ' · estimado' : ''}`, isEstimatedDispatch ? 'Estimación del sistema' : 'Dato registrado al cerrar el lote'],
    ['Aves', 'Viabilidad', `${formatExecutiveNumber(viability)} %`, 'Aves despachadas ÷ aves recibidas'],
    ['Aves', 'Diferencia de inventario', getExecutiveMetric(birdBalance, 'aves'), 'Aves recibidas − mortalidad − descartes − despacho'],
    ['Alimento', 'Consumo registrado', feedUnitSummary || 'No registrado', 'Suma de reportes de alimento; se conservan las unidades de origen'],
    ['Alimento', 'Consumo en kg', getExecutiveMetric(totalFeedKg, 'kg'), 'Disponible cuando todas las unidades se pueden convertir a kg (kg, gramos, bultos de 40 kg)'],
    ['Alimento', 'Bultos equivalentes de 40 kg', getExecutiveMetric(feedSacks40Kg, 'bultos'), 'Conversión matemática desde el consumo registrado en kg'],
    ['Alimento', 'Peso promedio final', getExecutiveMetric(averageWeight, 'kg/ave'), 'Dato registrado o calculado con peso total y aves despachadas'],
    ['Alimento', 'Kilos totales despachados', getExecutiveMetric(totalLiveWeight, 'kg'), 'Dato registrado o calculado con peso promedio y aves despachadas'],
    ['Alimento', 'Conversión alimenticia (FCR)', getExecutiveMetric(fcr), 'Consumo en kg ÷ peso vivo despachado; referencia indicada: ≤ 1,65'],
    ['Alimento', 'Índice de eficiencia productiva (IEP)', getExecutiveMetric(iep), 'Fórmula: (viabilidad % × peso kg) ÷ (edad × FCR) × 100; referencia indicada: > 350'],
    ['Auditoría', 'Reportes de novedad / incidente', getExecutiveMetric(noveltyCount), 'Conteo por la acción registrada en bitácora'],
    ['Auditoría', 'Reportes sin ubicación GPS', getExecutiveMetric(missingGpsCount), 'Conteo de registros sin coordenadas'],
    ['Auditoría', 'Reportes fuera del radio del galpón', getExecutiveMetric(outsideGpsCount), outsideGpsCount === null ? 'No se pudo validar: galpón sin GPS calibrado' : 'Comparación con el radio GPS configurado'],
    ['Auditoría', 'Reportes entre 22:00 y 05:59', getExecutiveMetric(nightReportCount), 'Hora de Colombia (UTC−5)'],
    ['Auditoría', 'Bultos/lonas recibidos', getExecutiveMetric(closure.lona_bags_received), 'Dato declarado al cerrar el lote'],
    ['Auditoría', 'Bultos/lonas devueltos', getExecutiveMetric(closure.lona_bags_returned), 'Dato declarado al cerrar el lote'],
    ['Auditoría', 'Consumo neto de bultos/lonas', isMissingExecutiveValue(closure.lona_bags_received) || isMissingExecutiveValue(closure.lona_bags_returned)
      ? 'No registrado'
      : getExecutiveMetric(Number(closure.lona_bags_received) - Number(closure.lona_bags_returned), 'bultos'),
    'Recibidos − devueltos'],
    ['Auditoría', 'Lonas vacías entregadas', getExecutiveMetric(closure.empty_lonas_count, 'unidades'), 'Dato declarado al cerrar el lote'],
    ['Auditoría', 'Diferencia de lonas', isMissingExecutiveValue(closure.lona_bags_received) ||
      isMissingExecutiveValue(closure.lona_bags_returned) || isMissingExecutiveValue(closure.empty_lonas_count)
      ? 'No registrado'
      : getExecutiveMetric(Number(closure.lona_bags_received) - Number(closure.lona_bags_returned) - Number(closure.empty_lonas_count), 'unidades'),
    'Consumo neto − lonas vacías entregadas'],
    ['Auditoría', 'Tirillas entregadas', getExecutiveMetric(closure.strips_count, 'unidades'), 'Dato declarado al cerrar el lote'],
    ['Auditoría', 'Dosis de vacunas', getExecutiveMetric(closure.vaccine_doses, 'dosis'), 'Dato declarado al cerrar el lote'],
    ['Auditoría', 'Costo de medicamentos', getExecutiveMetric(closure.medication_cost_cop, 'COP'), 'Dato declarado al cerrar el lote'],
    ['Firmas', 'Supervisor de granja', closure.supervisor_signature || 'No registrado', 'Nombre escrito al cerrar el lote'],
    ['Firmas', 'Médico veterinario', closure.veterinarian_signature || 'No registrado', 'Nombre escrito al cerrar el lote'],
    ['Firmas', 'Auditoría / gerencia', closure.management_signature || 'No registrado', 'Nombre escrito al cerrar el lote']
  ];
  stageRows.forEach(([stageKey, quantity]) => {
    const [stage, unit] = stageKey.split('|');
    rows.push(['Alimento por etapa', stage, `${formatExecutiveNumber(quantity)} ${unit}`, 'Suma de los consumos asociados a productos con ese nombre']);
  });
  return rows;
}

const getFlockReportFilename = report => `cierre-lote-${report.cycle.name.replace(/[^a-z0-9-]/gi, '-')}`;

async function downloadFlockExecutiveExcel(cycleId) {
  const report = await getFlockExecutiveReport(cycleId);
  if (!report) return;
  try {
    await MackReports.excel({
      filename: `${getFlockReportFilename(report)}.xlsx`,
      sheets: [{
        name: 'Cierre de lote',
        columns: [{ header: 'Bloque', width: 20 }, { header: 'Indicador', width: 40 },
          { header: 'Resultado', width: 34, wrap: true }, { header: 'Fuente / nota', width: 70, wrap: true }],
        rows: getFlockExecutiveRows(report)
      }]
    });
    showToast('Reporte ejecutivo descargado en Excel.');
  } catch (error) {
    showToast(error.message, 'alert');
  }
}

async function downloadFlockExecutivePdf(cycleId) {
  const report = await getFlockExecutiveReport(cycleId);
  if (!report) return;
  const rows = getFlockExecutiveRows(report);
  const sections = [...new Set(rows.map(row => row[0]))];
  const value = (number, unit) => number === null || number === undefined ? '—' : `${formatExecutiveNumber(number)}${unit ? ` ${unit}` : ''}`;
  try {
    await MackReports.pdf({
      title: 'Reporte ejecutivo · cierre de lote',
      filename: `${getFlockReportFilename(report)}.pdf`,
      info: [
        {
          headers: ['Avícola / empresa', 'Granja', 'Galpón', 'Lote'],
          values: [report.organizationName, report.farm.name, report.shed.name, report.cycle.name],
          widths: [22, 18, 28, 32]
        },
        {
          headers: ['Inicio', 'Cierre / salida', 'Fecha de generación', 'ID de usuario'],
          values: [formatReportTime(report.cycle.startedAt),
            report.cycle.closedAt ? formatReportTime(report.cycle.closedAt) : 'Lote activo',
            formatReportTime(new Date().toISOString()), String(currentUser.id).slice(0, 8).toUpperCase()],
          widths: [22, 18, 28, 32]
        },
        {
          headers: ['Aves recibidas', 'Mortalidad', 'Viabilidad', 'Alimento', 'Peso promedio', 'FCR', 'IEP'],
          values: [value(report.cycle.initialBirds), value(report.mortalityRate, '%'), value(report.viability, '%'),
            value(report.totalFeedKg, 'kg'), value(report.averageWeight, 'kg'), value(report.fcr), value(report.iep)]
        }
      ],
      tables: sections.map(section => ({
        title: section,
        columns: ['Indicador', 'Resultado', 'Fuente / nota'],
        rows: rows.filter(row => row[0] === section).map(row => row.slice(1)),
        columnStyles: { 0: { cellWidth: 75 }, 1: { cellWidth: 65, fontStyle: 'bold' } }
      }))
    });
    showToast('Reporte ejecutivo descargado en PDF.');
  } catch (error) {
    showToast(error.message, 'alert');
  }
}

async function triggerScanAction(idx) {
  const action = activeScanActions[idx];
  if (!action) return;
  const shedId = document.getElementById('scan-shed-select').value;
  const shed = db.sheds.find(s => s.id === shedId);
  if (!shed) return;

  if (action.quick) {
    try {
      await addLog(shed, action.label, action.type, 'Registro rápido confirmado.', scanEntryMethod);
    } catch (error) {
      showToast(error.message, 'alert');
    }
  } else {
    const structuredType = getStructuredReportType(action);
    let activeCycle = null;
    if (structuredType) {
      if (!db.featureMigrationStatus.reportData || !db.featureMigrationStatus.flock) {
        showToast('Actualiza Supabase para registrar cantidades y lotes de forma segura.', 'alert');
        return;
      }
      if (structuredType === 'feed') {
        if (!['operational', 'integral'].includes(
          db.farms.find(farm => farm.id === shed.farmId)?.plan
        )) {
          showToast('El registro de consumo de alimento está disponible en los planes Operativo e Integral.', 'alert');
          return;
        }
        const loaded = await loadFarmInventory(shed.farmId);
        if (!loaded) return;
      }
      try {
        activeCycle = await loadFlockData(shed.id);
        if (!activeCycle) {
          showToast('Primero registra la llegada de aves en el detalle de este galpón.', 'alert');
          return;
        }
      } catch (error) {
        showToast(error.message, 'alert');
        return;
      }
    }
    pendingReportAction = { shed, action, entryMethod: scanEntryMethod };
    const isStructured = Boolean(structuredType);
    document.getElementById('report-structured-section').classList.toggle('hidden', !isStructured);
    document.getElementById('report-type-section').classList.toggle('hidden', isStructured);
    document.getElementById('report-feed-fields').classList.toggle('hidden', structuredType !== 'feed');
    document.getElementById('report-mortality-fields').classList.toggle('hidden', structuredType !== 'mortality');
    document.getElementById('report-operational-notes-label').textContent =
      structuredType ? 'Observaciones (opcional)' : 'Observación / Detalle';
    document.getElementById('report-operational-notes').value = '';
    document.getElementById('report-feed-quantity').value = '';
    document.getElementById('report-mortality-count').value = '';
    document.getElementById('report-cycle-id').value = activeCycle?.id || '';
    document.getElementById('report-population-note').textContent = activeCycle
      ? `Conteo aproximado actual: ${Math.max(0, activeCycle.currentPopulation).toLocaleString('es-CO')} aves.`
      : '';
    if (structuredType === 'feed') {
      const feedItems = db.inventoryItems.filter(item =>
        item.farmId === shed.farmId && item.category === 'ALIMENTO' && item.stock > 0
      );
      document.getElementById('report-feed-item').innerHTML = feedItems.map(item =>
        `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)} · ${item.stock} ${escapeHtml(item.unit)}</option>`
      ).join('');
      if (!feedItems.length) {
        showToast('No hay alimento con stock disponible. Pide al administrador que registre la entrada en bodega.', 'alert');
        pendingReportAction = null;
        return;
      }
    }
    const photoAllowed = ['operational', 'integral'].includes(
      db.farms.find(farm => farm.id === shed.farmId)?.plan
    );
    document.getElementById('report-photo-section').classList.toggle('hidden', !photoAllowed);
    document.getElementById('report-photo-plan-note').classList.toggle('hidden', photoAllowed);
    if (!photoAllowed) resetReportPhoto();
    document.getElementById('report-modal-title').textContent = action.label;
    openModal('modal-report');
  }
}

async function submitDetailedReport(e) {
  e.preventDefault();
  if (!pendingReportAction) return;
  const reportType = getStructuredReportType(pendingReportAction.action);
  const notes = document.getElementById('report-operational-notes').value.trim();
  let actionLabel = `${pendingReportAction.action.label}: ${document.getElementById('report-type').value}`;
  let operationalData = null;
  if (reportType === 'feed') {
    const item = db.inventoryItems.find(candidate =>
      candidate.id === document.getElementById('report-feed-item').value
    );
    const quantity = Number(document.getElementById('report-feed-quantity').value);
    const cycle = db.flockCycles.find(candidate =>
      candidate.id === document.getElementById('report-cycle-id').value &&
      candidate.shedId === pendingReportAction.shed.id && candidate.status === 'active'
    );
    if (!item || item.category !== 'ALIMENTO' || !cycle ||
      !Number.isFinite(quantity) || quantity <= 0 || quantity > item.stock) {
      showToast('Revisa el alimento, el lote activo y la cantidad disponible.', 'alert');
      return;
    }
    actionLabel = `${pendingReportAction.action.label}: ${quantity} ${item.unit}`;
    operationalData = {
      type: 'feed',
      cycle_id: cycle.id,
      inventory_item_id: item.id,
      quantity
    };
  } else if (reportType === 'mortality') {
    const quantity = Number(document.getElementById('report-mortality-count').value);
    const cycle = db.flockCycles.find(candidate =>
      candidate.id === document.getElementById('report-cycle-id').value &&
      candidate.shedId === pendingReportAction.shed.id && candidate.status === 'active'
    );
    if (!cycle || !Number.isInteger(quantity) || quantity < 1 ||
      quantity > cycle.currentPopulation) {
      showToast('Indica un número entero de aves dentro del conteo actual del lote.', 'alert');
      return;
    }
    actionLabel = `${pendingReportAction.action.label}: ${quantity} aves`;
    operationalData = {
      type: 'mortality',
      cycle_id: cycle.id,
      quantity
    };
  }
  try {
    await addLog(
      pendingReportAction.shed,
      actionLabel,
      pendingReportAction.action.type,
      notes,
      pendingReportAction.entryMethod,
      operationalData
    );
  } catch (error) {
    showToast(error.message, 'alert');
    return;
  }
  document.getElementById('report-operational-notes').value = '';
  if (reportType) {
    try {
      await loadFlockData(pendingReportAction.shed.id);
      renderShedDetail(pendingReportAction.shed);
      if (reportType === 'feed') await loadFarmInventory(pendingReportAction.shed.farmId);
    } catch (error) {
      showToast(`El reporte se guardó, pero no se pudo actualizar el detalle: ${error.message}`, 'alert');
    }
  }
  pendingReportAction = null;
  closeModal('modal-report');
}

async function addLog(shed, action, type, notes, entryMethod = 'qr', operationalData = null) {
  if (!supabaseClient) throw new Error('No hay conexión con Supabase.');
  if (!isActiveShed(shed) || !hasShedAccess(shed)) {
    throw new Error('Este galpón está archivado o tu cuenta ya no tiene acceso.');
  }
  const farm = db.farms.find(item => item.id === shed.farmId);
  if (compressedReportPhoto && !['operational', 'integral'].includes(farm?.plan)) {
    throw new Error('La evidencia fotográfica requiere el Plan Operativo o Integral.');
  }
  const coords = await getCurrentLocation();
  validateReportLocation(shed, coords, entryMethod);
  const clientUuid = createClientUuid();
  const record = {
    clientUuid,
    userId: currentUser.id,
    farmId: shed.farmId,
    shedId: shed.id,
    action,
    type,
    notes,
    entryMethod,
    operationalData,
    latitude: coords.latitude,
    longitude: coords.longitude,
    accuracy: coords.accuracy,
    photo: compressedReportPhoto,
    createdAt: new Date().toISOString(),
    reporterName: `${currentUser.name} ${currentUser.lastName}`.trim(),
    reporterRole: getRoleLabel(currentUser.role, currentUser.customRoleId)
  };
  if (navigator.onLine === false) {
    if (!currentUser.featureMigrationStatus?.geofence) {
      throw new Error('Aplica primero la migración de geocerca e idempotencia para guardar reportes offline.');
    }
    await savePendingReport(record);
    pendingReports.push(record);
    addQueuedReportToLog(record);
    showToast('Reporte guardado en este dispositivo. Se sincronizará al recuperar conexión.');
    return;
  }

  let report;
  try {
    report = await persistReportRecord(record);
  } catch (error) {
    if (!isRetryableReportError(error)) {
      throw new Error(`No se pudo guardar el reporte: ${error.message}`);
    }
    if (!currentUser.featureMigrationStatus?.geofence) {
      throw new Error('Se perdió la conexión y la base de datos aún no tiene soporte para sincronización segura. No se guardó el reporte.');
    }
    await savePendingReport(record);
    pendingReports.push(record);
    addQueuedReportToLog(record);
    showToast('Conexión interrumpida. El reporte quedó guardado para sincronizarse automáticamente.');
    return;
  }

  db.logs.unshift({
    id: report.id,
    clientUuid,
    farmId: shed.farmId,
    shedId: shed.id,
    shedName: shed.name,
    userName: report.reporter_name,
    userRole: getRoleLabel(report.reporter_role),
    action,
    type,
    notes,
    entryMethod,
    gps: `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)} (±${Math.round(coords.accuracy)} m)`,
    timestamp: formatReportTime(report.created_at)
  });
  renderLogs();
  showToast(type === 'alert' ? 'Novedad registrada y notificada' : 'Registro guardado con éxito', type);
}

function renderOrganizationCards() {
  const container = document.getElementById('organizations-grid');
  if (!container) return;
  const accessibleOrganizationIds = new Set([
    ...(currentUser?.organizationMemberships || []).map(item => item.organizationId),
    ...db.farms.filter(farm => getAccessibleFarmIds().includes(farm.id)).map(farm => farm.organizationId)
  ]);
  const organizations = db.organizations.filter(organization =>
    isActiveOrganization(organization) &&
    (currentUser?.role === 'super_admin' || accessibleOrganizationIds.has(organization.id))
  );
  const createButton = document.getElementById('create-organization-button');
  if (createButton) createButton.classList.toggle('hidden', currentUser?.role !== 'super_admin');
  container.innerHTML = organizations.map(organization => `
    <article class="rounded-2xl glass-panel border border-white/10 overflow-hidden">
      <button type="button" onclick="openOrganizationProfile('${escapeHtml(organization.id)}')"
        class="w-full p-5 text-center hover:border-klein/50 transition squash-btn">
        <span class="inline-flex rounded-lg bg-klein/20 p-2 text-blue-300"><i data-lucide="building-2" class="w-5 h-5"></i></span>
        <span class="mt-4 block font-display text-lg font-bold text-white">${escapeHtml(organization.name)}</span>
        <span class="mt-1 block text-xs text-slate-400">Perfil Avícola · ${db.farms.filter(farm => farm.organizationId === organization.id && isActiveFarm(farm)).length} granjas</span>
      </button>
      ${canManageOrganization(organization.id) ? `<div class="mt-2 flex flex-wrap justify-center gap-2 border-t border-white/10 px-4 pt-3 pb-4">
        <button type="button" onclick="editOrganization('${escapeHtml(organization.id)}')" class="btn-secondary rounded-lg px-3 py-2 text-xs">Editar</button>
        ${currentUser.role === 'super_admin' ? `<button type="button" onclick="archiveOrganization('${escapeHtml(organization.id)}')" class="btn-outline rounded-lg px-3 py-2 text-xs text-amber-300">Archivar</button>` : ''}
      </div>` : ''}
    </article>
  `).join('');
  if (window.lucide) lucide.createIcons();
}

function openOrganizationProfile(organizationId) {
  const organization = db.organizations.find(item => item.id === organizationId);
  if (!isActiveOrganization(organization)) return;
  const accessible = currentUser.role === 'super_admin' ||
    (currentUser.organizationMemberships || []).some(item => item.organizationId === organizationId) ||
    db.farms.some(farm => farm.organizationId === organizationId && getAccessibleFarmIds().includes(farm.id));
  if (!accessible) return;
  currentOrganizationDetailId = organizationId;
  currentFarmDetailId = null;
  saveNavigationState();
  document.getElementById('organizations-heading').classList.add('hidden');
  document.getElementById('organizations-grid').classList.add('hidden');
  document.getElementById('organization-detail-view').classList.remove('hidden');
  document.getElementById('farm-detail-view').classList.add('hidden');
  document.getElementById('organization-content').classList.remove('hidden');
  document.getElementById('organization-detail-view').classList.add('view-transition');
  setTimeout(() => document.getElementById('organization-detail-view')?.classList.remove('view-transition'), 320);
  document.getElementById('organization-detail-title').textContent = organization.name;
  const activeFarmCount = db.farms.filter(farm =>
    farm.organizationId === organizationId && isActiveFarm(farm)
  ).length;
  document.getElementById('organization-farm-quota-status').textContent =
    `Granjas activas: ${activeFarmCount} de ${organization.maxFarms || 1} contratadas`;
  const createFarmButton = document.getElementById('organization-create-farm-button');
  createFarmButton.classList.toggle('hidden', !(
    currentUser.role === 'super_admin' ||
    (currentUser.organizationMemberships || []).some(item =>
      item.organizationId === organizationId && item.role === 'organization_admin'
    )
  ));
  const createMemberButton = document.getElementById('organization-create-user-button');
  createMemberButton.classList.toggle('hidden', !(
    currentUser.role === 'super_admin' ||
    currentUser.role === 'organization_admin' ||
    getAssignableFarms(organizationId).length > 0
  ));
  const createOrgAdminButton = document.getElementById('organization-create-admin-button');
  createOrgAdminButton.classList.toggle('hidden', currentUser.role !== 'super_admin');
  const customRoleButton = document.getElementById('organization-create-role-button');
  customRoleButton.classList.toggle('hidden', !(
    currentUser.role === 'super_admin' ||
    (currentUser.organizationMemberships || []).some(item =>
      item.organizationId === organizationId && item.role === 'organization_admin'
    )
  ));
  const admins = db.organizationMembers.filter(member =>
    member.organizationId === organizationId && member.role === 'organization_admin'
  );
  const spreadsheetSection = document.getElementById('organization-spreadsheet-section');
  const spreadsheetLink = document.getElementById('organization-spreadsheet-link');
  if (organization.spreadsheetId) {
    spreadsheetLink.href = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(organization.spreadsheetId)}/edit`;
    spreadsheetSection.classList.remove('hidden');
    spreadsheetSection.classList.add('flex');
  } else {
    spreadsheetSection.classList.add('hidden');
    spreadsheetSection.classList.remove('flex');
    spreadsheetLink.removeAttribute('href');
  }
  document.getElementById('organization-admin-list').innerHTML = admins.length
    ? admins.map(admin => `
      <div class="rounded-xl border border-white/10 bg-white/5 px-4 py-3">
        <p class="text-sm font-semibold text-white">${escapeHtml(admin.name || admin.email)}</p>
        <p class="text-xs text-slate-400">${escapeHtml(admin.email)} · Administrador de Avícola</p>
      </div>
    `).join('')
    : '<p class="text-xs text-slate-400">Aún no hay administradores asignados a esta avícola.</p>';
  renderFarmCards();
  if (window.lucide) lucide.createIcons();
}

function closeOrganizationProfile() {
  closeFarmDetail();
  currentOrganizationDetailId = null;
  document.getElementById('organizations-heading').classList.remove('hidden');
  document.getElementById('organization-detail-view').classList.add('hidden');
  document.getElementById('organizations-grid').classList.remove('hidden');
  saveNavigationState();
}

function renderFarmCards() {
  const container = document.getElementById('farms-grid');
  if (!container || !currentOrganizationDetailId) return;
  const accessibleFarmIds = new Set(getAccessibleFarmIds());
  const farms = db.farms.filter(farm =>
    farm.organizationId === currentOrganizationDetailId &&
    accessibleFarmIds.has(farm.id) && isActiveFarm(farm)
  );
  container.innerHTML = farms.map(farm => `
    <article class="rounded-2xl glass-panel border border-white/10 overflow-hidden">
      <button type="button" onclick="openFarmSheds('${escapeHtml(farm.id)}')"
        class="w-full p-5 text-center hover:border-klein/50 transition squash-btn">
        <span class="inline-flex rounded-lg bg-klein/20 p-2 text-blue-300"><i data-lucide="warehouse" class="w-5 h-5"></i></span>
        <span class="mt-4 block font-display text-lg font-bold text-white">${escapeHtml(farm.name)}</span>
        <span class="mt-1 block text-xs text-slate-400">${escapeHtml(farm.city || 'Granja')}</span>
        <span class="mt-3 block text-[11px] text-blue-300">${db.sheds.filter(shed => shed.farmId === farm.id && isActiveShed(shed)).length} galpones · Ver códigos QR</span>
      </button>
      ${canManageOrganization(farm.organizationId) ? `<div class="mt-2 flex flex-wrap justify-center gap-2 border-t border-white/10 px-4 pt-3 pb-4">
        <button type="button" onclick="editFarm('${escapeHtml(farm.id)}')" class="btn-secondary rounded-lg px-3 py-2 text-xs">Editar</button>
        <button type="button" onclick="archiveFarm('${escapeHtml(farm.id)}')" class="btn-outline rounded-lg px-3 py-2 text-xs text-amber-300">Archivar</button>
      </div>` : ''}
    </article>
  `).join('');
  if (window.lucide) lucide.createIcons();
}

function openFarmSheds(farmId) {
  const farm = db.farms.find(item => item.id === farmId);
  if (!isActiveFarm(farm) || !isFarmAdmin(currentUser, farm.id)) return;
  currentFarmDetailId = farm.id;
  currentShedDetailId = null;
  saveNavigationState();
  currentUser.farmId = farm.id;
  const membership = currentUser.memberships?.find(item => item.farmId === farm.id);
  if (currentUser.role !== 'super_admin' && currentUser.role !== 'organization_admin') {
    currentUser.role = membership?.role === 'farm_admin' ? 'granja_admin' : membership?.role;
    currentUser.customRoleId = membership?.customRoleId || null;
  }
  localStorage.setItem(`mack-control-farm:${currentUser.id}`, farm.id);
  const adminFarmSelect = document.getElementById('admin-farm-select');
  if (adminFarmSelect) adminFarmSelect.value = farm.id;
  document.getElementById('app-user-role').textContent = getRoleLabel(currentUser.role, currentUser.customRoleId);
  document.getElementById('organization-detail-view').classList.add('hidden');
  document.getElementById('farm-detail-view').classList.remove('hidden');
  document.getElementById('farm-detail-view').classList.add('view-transition');
  setTimeout(() => document.getElementById('farm-detail-view')?.classList.remove('view-transition'), 320);
  document.getElementById('farm-detail-main').classList.remove('hidden');
  document.getElementById('farm-inventory-view').classList.add('hidden');
  document.getElementById('shed-detail-view').classList.add('hidden');
  document.getElementById('farm-detail-title').textContent = farm.name;
  document.getElementById('farm-detail-create-shed').classList.toggle('hidden', !isFarmAdmin(currentUser, farm.id));
  document.getElementById('farm-detail-create-user').classList.toggle('hidden', !isFarmAdmin(currentUser, farm.id));
  document.getElementById('farm-detail-inventory-button').classList.toggle('hidden', !canManageFarmInventory(farm.id));
  renderSheds();
  if (db.featureMigrationStatus.flock) {
    loadFarmFlockData(farm.id)
      .then(() => {
        if (currentFarmDetailId === farm.id) renderSheds();
      })
      .catch(error => showToast(error.message, 'alert'));
  }
}

function closeFarmDetail() {
  const previousFarmId = currentFarmDetailId;
  currentFarmDetailId = null;
  currentShedDetailId = null;
  const farmDetailView = document.getElementById('farm-detail-view');
  if (farmDetailView) farmDetailView.classList.add('hidden');
  if (currentOrganizationDetailId) {
    document.getElementById('organization-detail-view')?.classList.remove('hidden');
    document.getElementById('organization-content')?.classList.remove('hidden');
    document.getElementById('farms-grid')?.classList.remove('hidden');
  }
  if (currentUser && previousFarmId) saveNavigationState();
}

function canManageFarmInventory(farmId) {
  return isFarmAdmin(currentUser, farmId) ||
    currentUser?.memberships?.some(item =>
      item.farmId === farmId && item.canManageInventory === true
    ) === true;
}

function renderSheds() {
  renderFarmCards();
  const sheds = db.sheds.filter(shed =>
    shed.farmId === currentFarmDetailId && isActiveShed(shed)
  );
  const grid = document.getElementById('sheds-grid');
  if (!grid) return;
  grid.innerHTML = sheds.map(s => {
    const activeCycle = db.flockCycles.find(cycle => cycle.shedId === s.id && cycle.status === 'active');
    const population = Math.max(0, activeCycle?.currentPopulation || 0);
    const hasBirds = Boolean(activeCycle && population > 0);
    const ageDays = activeCycle?.ageDays || 1;
    const growthScale = Math.min(1.45, 0.52 + ageDays / 34);
    const flockSummary = db.featureMigrationStatus.flock
      ? `<div class="flex items-center gap-2 rounded-xl border border-amber-300/15 bg-amber-300/5 px-3 py-2">
          ${hasBirds
            ? renderChickIllustration(growthScale, 'flock-chick flock-chick-small', `${s.id}-card`, activeCycle.breedCode, ageDays)
            : renderEmptyShedIcon('flock-empty-shed flock-empty-shed-small')}
          <div>
            <p class="text-xs font-semibold text-amber-100">${hasBirds ? `${population.toLocaleString('es-CO')} aves aprox.` : activeCycle ? '0 aves registradas' : 'Sin lote activo'}</p>
            <p class="text-[10px] text-slate-400">${activeCycle
              ? `Lote ${escapeHtml(activeCycle.name)} · Día ${ageDays}${hasBirds ? ` · ${activeCycle.breedCode === 'COBB_500' ? 'Cobb 500' : 'Ross 308'}` : ' · revisa el lote'}`
              : 'Registra la llegada para iniciar el conteo'}</p>
          </div>
        </div>`
      : '<p class="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-[10px] text-slate-400">Conteo de pollitos disponible al activar los lotes.</p>';
    return `
    <article class="rounded-2xl glass-panel border border-white/10 space-y-4">
      <div class="p-5 space-y-4">
      <div class="flex items-start justify-between gap-2">
        <div>
          <h3 class="font-display font-bold text-white">${escapeHtml(s.name)}</h3>
          <p class="text-[11px] text-slate-400">Código QR individual · ${s.latitude === null ? 'GPS sin calibrar' : 'GPS calibrado'}</p>
        </div>
        <div id="qr-${escapeHtml(s.id)}" class="w-16 h-16 bg-white p-1 rounded-lg shrink-0" aria-label="Código QR de ${escapeHtml(s.name)}"></div>
      </div>
      ${flockSummary}
      <div class="flex gap-2">
        <button type="button" onclick="openShedDetail('${escapeHtml(s.id)}')" class="btn-primary flex-1 py-2 rounded-xl text-xs font-semibold squash-btn">
          Abrir galpón
        </button>
        <button onclick="openQrPreview('${escapeHtml(s.id)}')" class="btn-outline flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 squash-btn">
          <i data-lucide="eye" class="w-4 h-4"></i> Ver QR
        </button>
        <button onclick="downloadShedPDF('${escapeHtml(s.id)}')" class="btn-secondary flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 squash-btn">
          <i data-lucide="file-down" class="w-4 h-4"></i> PDF QR
        </button>
      </div>
      </div>
      <div class="flex flex-wrap justify-end gap-2 px-4 pb-4">
        <button type="button" onclick="calibrateShedLocation('${escapeHtml(s.id)}')" class="btn-outline rounded-lg px-3 py-2 text-xs">Calibrar GPS</button>
        <button type="button" onclick="editShed('${escapeHtml(s.id)}')" class="btn-secondary rounded-lg px-3 py-2 text-xs">Editar</button>
        <button type="button" onclick="archiveShed('${escapeHtml(s.id)}')" class="btn-outline rounded-lg px-3 py-2 text-xs text-amber-300">Archivar</button>
      </div>
    </article>
  `;
  }).join('');

  if (window.QRCode) {
    sheds.forEach(s => {
      const box = document.getElementById(`qr-${s.id}`);
      if (box) new QRCode(box, { text: s.qrToken, width: 56, height: 56 });
    });
  }
  if (window.lucide) lucide.createIcons();
}

function openFarmInventory() {
  const farm = db.farms.find(item => item.id === currentFarmDetailId);
  if (!farm || !canManageFarmInventory(farm.id)) {
    showToast('No tienes permiso para gestionar los insumos de esta granja.', 'alert');
    return;
  }
  currentShedDetailId = null;
  document.getElementById('farm-detail-main').classList.add('hidden');
  document.getElementById('shed-detail-view').classList.add('hidden');
  document.getElementById('farm-inventory-view').classList.remove('hidden');
  document.getElementById('inventory-farm-title').textContent = `Insumos · ${farm.name}`;
  saveNavigationState();
  loadFarmInventory(farm.id);
}

function closeFarmSubpage() {
  document.getElementById('farm-inventory-view').classList.add('hidden');
  document.getElementById('farm-detail-main').classList.remove('hidden');
  saveNavigationState();
}

function closeShedDetail() {
  currentShedDetailId = null;
  document.getElementById('shed-detail-view').classList.add('hidden');
  document.getElementById('farm-detail-main').classList.remove('hidden');
  renderSheds();
  saveNavigationState();
}

async function openShedDetail(shedId) {
  const shed = db.sheds.find(item => item.id === shedId);
  if (!shed || shed.farmId !== currentFarmDetailId || !hasShedAccess(shed)) {
    showToast('No tienes acceso a este galpón.', 'alert');
    return;
  }
  currentShedDetailId = shed.id;
  document.getElementById('farm-detail-main').classList.add('hidden');
  document.getElementById('farm-inventory-view').classList.add('hidden');
  document.getElementById('shed-detail-view').classList.remove('hidden');
  document.getElementById('shed-detail-title').textContent = shed.name;
  document.getElementById('shed-detail-location').textContent = shed.latitude === null
    ? 'Ubicación GPS pendiente de calibración.'
    : `Geocerca activa: radio de ${shed.radiusMeters} m.`;
  document.getElementById('shed-detail-qr').onclick = () => openQrPreview(shed.id);
  document.getElementById('shed-detail-calibrate').classList.toggle('hidden', !isFarmAdmin(currentUser, shed.farmId));
  document.getElementById('shed-detail-calibrate').onclick = () => calibrateShedLocation(shed.id);
  document.getElementById('shed-detail-metrics-button').classList.toggle('hidden', !isManagementUser());
  const allowedActions = getCurrentUserScanActions().map(action => action.label);
  const farmPlan = db.farms.find(farm => farm.id === shed.farmId)?.plan;
  document.getElementById('shed-detail-feed-button').classList.toggle('hidden',
    !allowedActions.includes('Suministro de alimento / concentrado') ||
    !['operational', 'integral'].includes(farmPlan));
  document.getElementById('shed-detail-mortality-button').classList.toggle('hidden',
    !allowedActions.includes('Retiro y conteo de mortalidad'));
  renderShedDetail(shed);
  saveNavigationState();
  const loadResults = await Promise.allSettled([
    loadFarmInventory(shed.farmId, { refreshShedDetail: true }),
    loadFlockData(shed.id).then(() => renderShedDetail(shed))
  ]);
  loadResults.filter(result => result.status === 'rejected')
    .forEach(result => showToast(result.reason.message, 'alert'));
}

function renderShedDetail(shed) {
  if (!shed) return;
  renderFlockDetail(shed);
  const reportLimit = Number(document.getElementById('shed-detail-report-count')?.value) || 5;
  const movementLimit = Number(document.getElementById('shed-detail-movement-count')?.value) || 5;
  const reports = db.logs.filter(log => log.shedId === shed.id).slice(0, reportLimit);
  document.getElementById('shed-detail-reports').innerHTML = reports.length
    ? reports.map(report => `<article class="rounded-xl border border-white/10 bg-white/5 p-3">
        <p class="text-sm font-semibold text-white">${escapeHtml(report.action)}</p>
        <p class="mt-1 text-xs text-slate-300">${escapeHtml(report.notes || 'Sin detalle adicional.')}</p>
        <p class="mt-1 text-[11px] text-slate-400">${escapeHtml(report.timestamp)} · ${escapeHtml(report.userName)}</p>
      </article>`).join('')
    : '<p class="text-xs text-slate-400">Este galpón aún no tiene reportes en la bitácora reciente.</p>';
  const movements = db.inventoryMovements.filter(item => item.shedId === shed.id).slice(0, movementLimit);
  document.getElementById('shed-detail-movements').innerHTML = movements.length
    ? movements.map(movement => `<article class="rounded-xl border border-white/10 bg-white/5 p-3">
        <p class="text-sm font-semibold text-white">${escapeHtml(movement.itemName)} · ${escapeHtml(movement.quantity)} ${escapeHtml(movement.unit)}</p>
        <p class="mt-1 text-xs text-slate-300">${escapeHtml(movement.label)}${movement.notes ? ` · ${escapeHtml(movement.notes)}` : ''}</p>
        <p class="mt-1 text-[11px] text-slate-400">${escapeHtml(formatReportTime(movement.createdAt))}</p>
      </article>`).join('')
    : '<p class="text-xs text-slate-400">Aún no hay insumos trasladados o utilizados en este galpón.</p>';
}

async function loadFarmInventory(farmId, { refreshShedDetail = false } = {}) {
  const note = document.getElementById('inventory-permission-note');
  const itemForm = document.getElementById('inventory-item-form');
  const movementForm = document.getElementById('inventory-movement-form');
  const canManage = canManageFarmInventory(farmId);
  itemForm.classList.toggle('hidden', !canManage);
  movementForm.classList.toggle('hidden', !canManage);
  note.classList.add('hidden');
  const itemColumns = db.featureMigrationStatus.flock
    ? 'id, farm_id, name, category, unit, stock_actual, stock_minimo, barcode, description, supplier'
    : 'id, farm_id, name, category, unit, stock_actual, stock_minimo';
  const [{ data: items, error: itemError }, { data: movements, error: movementError }] = await Promise.all([
    supabaseClient.from('farm_inventory_items').select(itemColumns)
      .eq('farm_id', farmId).order('name'),
    supabaseClient.from('farm_inventory_movements')
      .select('id, farm_id, item_id, shed_id, movement_type, quantity, notes, created_at')
      .eq('farm_id', farmId).order('created_at', { ascending: false }).limit(500)
  ]);
  const error = itemError || movementError;
  if (error) {
    db.featureMigrationStatus.inventory = false;
    note.textContent = 'El inventario requiere la migración de Supabase que agrega tablas, permisos y registro de movimientos.';
    note.classList.remove('hidden');
    document.getElementById('inventory-items-list').replaceChildren();
    document.getElementById('inventory-movements-list').replaceChildren();
    if (refreshShedDetail) renderShedDetail(db.sheds.find(item => item.id === currentShedDetailId));
    showToast(`No se pudo cargar inventario: ${error.message}`, 'alert');
    return false;
  }

  const itemMap = new Map((items || []).map(item => [item.id, item]));
  db.inventoryItems = (items || []).map(item => ({
    id: item.id,
    farmId: item.farm_id,
    name: item.name,
    category: item.category,
    unit: item.unit,
    stock: Number(item.stock_actual),
    minimum: Number(item.stock_minimo),
    barcode: item.barcode || '',
    description: item.description || '',
    supplier: item.supplier || ''
  }));
  db.inventoryMovements = (movements || []).map(movement => {
    const item = itemMap.get(movement.item_id);
    const shed = db.sheds.find(candidate => candidate.id === movement.shed_id);
    return {
      id: movement.id,
      farmId: movement.farm_id,
      itemId: movement.item_id,
      itemName: item?.name || 'Insumo',
      unit: item?.unit || '',
      shedId: movement.shed_id,
      shedName: shed?.name || '',
      type: movement.movement_type,
      label: MOVEMENT_LABELS[movement.movement_type] || movement.movement_type,
      quantity: movement.quantity,
      notes: movement.notes,
      createdAt: movement.created_at
    };
  });
  renderInventoryData(farmId);
  if (refreshShedDetail) renderShedDetail(db.sheds.find(item => item.id === currentShedDetailId));
  return true;
}

function renderInventoryData(farmId) {
  const items = db.inventoryItems.filter(item => item.farmId === farmId);
  const canManage = canManageFarmInventory(farmId);
  const categoryLabels = {
    ALIMENTO: 'Alimento',
    VETERINARIO: 'Veterinario o medicina',
    VACUNA: 'Vacunas',
    LIMPIEZA: 'Limpieza',
    BIOSEGURIDAD: 'Bioseguridad',
    EQUIPO: 'Equipo',
    REPUESTO: 'Repuestos',
    CAMA: 'Cama y material de piso',
    OTRO: 'Otro'
  };
  const itemList = document.getElementById('inventory-items-list');
  itemList.innerHTML = items.length
    ? items.map(item => `<article class="flex flex-wrap items-center justify-between gap-2 rounded-xl border ${item.stock <= item.minimum ? 'border-amber-400/40' : 'border-white/10'} bg-white/5 p-3">
        <div class="min-w-0 flex-1">
          <p class="font-semibold text-white">${escapeHtml(item.name)}</p>
          <p class="text-[11px] text-slate-400">${escapeHtml(categoryLabels[item.category] || item.category)} · mínimo ${item.minimum} ${escapeHtml(item.unit)}${item.barcode ? ` · Código ${escapeHtml(item.barcode)}` : ''}</p>
          ${item.description ? `<p class="mt-1 text-[11px] text-slate-400">${escapeHtml(item.description)}</p>` : ''}
          ${item.supplier ? `<p class="mt-1 text-[11px] text-slate-500">Proveedor: ${escapeHtml(item.supplier)}</p>` : ''}
        </div>
        <div class="flex items-center gap-2">
          <strong class="${item.stock <= item.minimum ? 'text-amber-300' : 'text-emerald-300'}">${item.stock} ${escapeHtml(item.unit)}${item.category === 'ALIMENTO' && FarmAnalytics.unitKgFactor(item.unit) !== null && FarmAnalytics.unitKgFactor(item.unit) !== FarmAnalytics.BAG_KG ? `<span class="block text-right text-[10px] font-medium text-slate-400">≈ ${formatNumber(item.stock * FarmAnalytics.unitKgFactor(item.unit) / FarmAnalytics.BAG_KG, 1)} bultos</span>` : ''}</strong>
          ${canManage ? `<button type="button" onclick="openEditInventoryItem('${escapeHtml(item.id)}')" class="btn-outline rounded-lg px-2.5 py-1.5 text-[11px]">Editar</button>` : ''}
        </div>
      </article>`).join('')
    : '<p class="text-xs text-slate-400">No hay insumos registrados en esta granja.</p>';

  const itemSelect = document.getElementById('inventory-movement-item');
  itemSelect.innerHTML = items.map(item =>
    `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)} · ${item.stock} ${escapeHtml(item.unit)}</option>`
  ).join('');
  document.getElementById('inventory-movement-form').classList.toggle('hidden',
    !canManageFarmInventory(farmId) || !items.length);
  InventoryTools.syncToolbar(farmId);

  const movements = db.inventoryMovements.filter(item => item.farmId === farmId);
  document.getElementById('inventory-movements-list').innerHTML = movements.length
    ? movements.map(movement => `<article class="rounded-xl border border-white/10 bg-white/5 p-3">
        <div class="flex flex-wrap justify-between gap-2"><p class="text-sm font-semibold text-white">${escapeHtml(movement.itemName)} · ${escapeHtml(movement.quantity)} ${escapeHtml(movement.unit)}</p><span class="text-[11px] text-slate-400">${escapeHtml(formatReportTime(movement.createdAt))}</span></div>
        <p class="mt-1 text-xs text-slate-300">${escapeHtml(movement.label)}${movement.shedName ? ` · ${escapeHtml(movement.shedName)}` : ''}${movement.notes ? ` · ${escapeHtml(movement.notes)}` : ''}</p>
      </article>`).join('')
    : '<p class="text-xs text-slate-400">Aún no hay movimientos de inventario.</p>';
}

async function startBarcodeScan(targetInputId = 'inventory-item-barcode') {
  if (!db.featureMigrationStatus.flock) {
    showToast('El escaneo de códigos requiere la actualización de insumos.', 'alert');
    return;
  }
  if (!window.Html5Qrcode || !window.Html5QrcodeSupportedFormats) {
    showToast('No se pudo cargar el lector de códigos. Escribe el código en el campo.', 'alert');
    return;
  }
  if (activeQrScanner) await stopQrScan();
  const supported = window.Html5QrcodeSupportedFormats;
  const formats = ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'CODE_128', 'CODE_39', 'ITF']
    .map(name => supported[name])
    .filter(format => format !== undefined);
  if (!formats.length) {
    showToast('Este navegador no ofrece formatos de código compatibles. Puedes escribirlo manualmente.', 'alert');
    return;
  }
  openModal('modal-barcode-scan');
  document.getElementById('barcode-scan-status').textContent = 'Solicitando permiso para usar la cámara…';
  const scanner = new Html5Qrcode('barcode-reader', { formatsToSupport: formats, verbose: false });
  activeBarcodeScanner = scanner;
  try {
    await scanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 280, height: 140 } },
      async decodedText => {
        if (activeBarcodeScanner !== scanner) return;
        const barcode = decodedText.trim();
        await stopBarcodeScan();
        if (!barcode) return;
        document.getElementById(targetInputId).value = barcode;
        closeModal('modal-barcode-scan');
        showToast('Código leído. Guarda el insumo para conservarlo.');
      },
      () => {}
    );
    document.getElementById('barcode-scan-status').textContent = 'Apunta la cámara al código de barras del producto.';
  } catch (error) {
    activeBarcodeScanner = null;
    document.getElementById('barcode-scan-status').textContent =
      error instanceof Error ? `No se pudo abrir la cámara: ${error.message}` : 'No se pudo abrir la cámara.';
    showToast('No se pudo abrir la cámara. Puedes escribir el código manualmente.', 'alert');
  }
}

async function stopBarcodeScan() {
  const scanner = activeBarcodeScanner;
  activeBarcodeScanner = null;
  if (scanner) {
    try {
      if (scanner.isScanning) await scanner.stop();
      scanner.clear();
    } catch (error) {
      showToast(`No se pudo cerrar el lector: ${error.message}`, 'alert');
    }
  }
  closeModal('modal-barcode-scan');
}

function openEditInventoryItem(itemId) {
  const item = db.inventoryItems.find(candidate => candidate.id === itemId);
  if (!item || !canManageFarmInventory(item.farmId)) {
    showToast('No tienes permiso para editar este insumo.', 'alert');
    return;
  }
  document.getElementById('edit-inventory-item-id').value = item.id;
  document.getElementById('edit-inventory-item-name').value = item.name;
  document.getElementById('edit-inventory-item-category').value = item.category;
  document.getElementById('edit-inventory-item-unit').value = item.unit;
  document.getElementById('edit-inventory-item-minimum').value = String(item.minimum);
  document.getElementById('edit-inventory-item-barcode').value = item.barcode;
  document.getElementById('edit-inventory-item-description').value = item.description;
  document.getElementById('edit-inventory-item-supplier').value = item.supplier;
  openModal('modal-edit-inventory-item');
}

async function saveInventoryItem(event) {
  event.preventDefault();
  const itemId = document.getElementById('edit-inventory-item-id').value;
  const item = db.inventoryItems.find(candidate => candidate.id === itemId);
  if (!item || !canManageFarmInventory(item.farmId)) {
    showToast('No tienes permiso para editar este insumo.', 'alert');
    return;
  }
  const category = document.getElementById('edit-inventory-item-category').value;
  const barcode = document.getElementById('edit-inventory-item-barcode').value.trim();
  const description = document.getElementById('edit-inventory-item-description').value.trim();
  const supplier = document.getElementById('edit-inventory-item-supplier').value.trim();
  if (!db.featureMigrationStatus.flock && (
    barcode || description || supplier ||
    !['ALIMENTO', 'VETERINARIO', 'EQUIPO', 'OTRO'].includes(category)
  )) {
    showToast('Aplica la actualización de insumos para guardar estos datos adicionales.', 'alert');
    return;
  }
  const changes = {
    name: document.getElementById('edit-inventory-item-name').value.trim(),
    category,
    unit: document.getElementById('edit-inventory-item-unit').value.trim(),
    stock_minimo: Number(document.getElementById('edit-inventory-item-minimum').value)
  };
  if (db.featureMigrationStatus.flock) {
    changes.barcode = barcode || null;
    changes.description = description;
    changes.supplier = supplier;
  }
  const { data, error } = await supabaseClient.from('farm_inventory_items')
    .update(changes).eq('id', item.id).eq('farm_id', item.farmId)
    .select('id').maybeSingle();
  if (error) {
    showToast(`No se pudo actualizar el insumo: ${error.message}`, 'alert');
    return;
  }
  if (!data) {
    showToast('No se actualizó el insumo. Revisa que siga activo y tengas permiso.', 'alert');
    return;
  }
  closeModal('modal-edit-inventory-item');
  await loadFarmInventory(item.farmId);
  showToast('Insumo actualizado.');
}

async function createInventoryItem(event) {
  event.preventDefault();
  const farmId = currentFarmDetailId;
  if (!farmId || !canManageFarmInventory(farmId)) {
    showToast('No tienes permiso para crear insumos en esta granja.', 'alert');
    return;
  }
  const category = document.getElementById('inventory-item-category').value;
  const barcode = document.getElementById('inventory-item-barcode').value.trim();
  const description = document.getElementById('inventory-item-description').value.trim();
  const supplier = document.getElementById('inventory-item-supplier').value.trim();
  if ((!db.featureMigrationStatus.flock && (
    barcode || description || supplier ||
    !['ALIMENTO', 'VETERINARIO', 'EQUIPO', 'OTRO'].includes(category)
  ))) {
    showToast('Aplica la actualización de insumos para guardar código de barras y estos datos adicionales.', 'alert');
    return;
  }
  const itemPayload = {
    farm_id: farmId,
    name: document.getElementById('inventory-item-name').value.trim(),
    category,
    unit: document.getElementById('inventory-item-unit').value.trim(),
    stock_minimo: Number(document.getElementById('inventory-item-minimum').value)
  };
  const isFeed = category === 'ALIMENTO';
  const bags = isFeed ? Number(document.getElementById('inventory-item-bags').value) : 0;
  if (isFeed && FarmAnalytics.unitKgFactor(itemPayload.unit) === null) {
    showToast('El alimento se registra en kg o bultos.', 'alert');
    return;
  }
  if (isFeed && !(bags >= 0 && document.getElementById('inventory-item-bags').value !== '')) {
    showToast('Digita cuántos bultos de 40 kg ingresan (0 si todavía no llegan).', 'alert');
    return;
  }
  const duplicate = InventoryTools.findMatch({ ...itemPayload, barcode, supplier },
    db.inventoryItems.filter(item => item.farmId === farmId));
  if (duplicate) {
    const select = document.getElementById('inventory-movement-item');
    select.value = duplicate.id;
    select.dispatchEvent(new Event('change'));
    if (bags > 0) {
      const bagInput = document.getElementById('inventory-movement-bags');
      bagInput.value = String(bags);
      bagInput.dispatchEvent(new Event('input'));
    }
    document.getElementById('inventory-movement-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
    showToast(`"${duplicate.name}" ya existe. Para no duplicarlo, registra la entrada aquí.`, 'alert');
    return;
  }
  if (db.featureMigrationStatus.flock) {
    itemPayload.barcode = barcode || null;
    itemPayload.description = description;
    itemPayload.supplier = supplier;
  }
  const itemColumns = db.featureMigrationStatus.flock
    ? 'id, farm_id, name, category, unit, stock_actual, stock_minimo, barcode, description, supplier'
    : 'id, farm_id, name, category, unit, stock_actual, stock_minimo';
  const { data, error } = await supabaseClient.from('farm_inventory_items')
    .insert(itemPayload).select(itemColumns).single();
  if (error) {
    showToast(`No se pudo crear el insumo: ${error.message}`, 'alert');
    return;
  }
  let stockError = null;
  if (bags > 0) {
    ({ error: stockError } = await supabaseClient.from('farm_inventory_movements').insert({
      client_uuid: createClientUuid(),
      farm_id: farmId,
      item_id: data.id,
      shed_id: null,
      movement_type: 'ENTRADA_BODEGA',
      quantity: Math.round(bags * FarmAnalytics.BAG_KG / FarmAnalytics.unitKgFactor(data.unit) * 100) / 100,
      notes: `Bultos: ${bags}`,
      registered_by: currentUser.id
    }));
  }
  document.getElementById('inventory-item-form').reset();
  document.getElementById('inventory-item-unit').value = 'unidades';
  await loadFarmInventory(farmId);
  if (stockError) showToast(`Insumo creado, pero no se guardó la entrada: ${stockError.message}`, 'alert');
  else if (bags > 0) showToast(`Insumo "${data.name}" creado con ${bags} bultos en bodega.`);
  else showToast(`Insumo "${data.name}" creado. Registra una entrada para cargar el stock inicial.`);
}

async function registerInventoryMovement(event) {
  event.preventDefault();
  const farmId = currentFarmDetailId;
  if (!farmId || !canManageFarmInventory(farmId)) {
    showToast('No tienes permiso para registrar movimientos de inventario.', 'alert');
    return;
  }
  const type = document.getElementById('inventory-movement-type').value;
  if (type !== 'ENTRADA_BODEGA') {
    showToast('Desde la bodega solo se pueden agregar existencias. Registra el consumo desde el galpón o el lector QR.', 'alert');
    return;
  }
  const itemId = document.getElementById('inventory-movement-item').value;
  const item = db.inventoryItems.find(candidate => candidate.id === itemId);
  const quantity = Number(document.getElementById('inventory-movement-quantity').value);
  let notes = document.getElementById('inventory-movement-notes').value.trim();
  if (item?.category === 'ALIMENTO' && FarmAnalytics.unitKgFactor(item.unit) !== null) {
    const bags = Number(document.getElementById('inventory-movement-bags').value);
    if (!(bags > 0)) {
      showToast('Digita cuántos bultos o lonas de 40 kg estás ingresando.', 'alert');
      return;
    }
    const quantityKg = quantity * FarmAnalytics.unitKgFactor(item.unit);
    if (Math.abs(quantityKg - bags * FarmAnalytics.BAG_KG) > FarmAnalytics.BAG_KG) {
      showToast(`${bags} bultos equivalen a ${bags * FarmAnalytics.BAG_KG} kg. Revisa la cantidad.`, 'alert');
      return;
    }
    notes = [`Bultos: ${bags}`, notes].filter(Boolean).join(' · ').slice(0, 500);
  }
  const { error } = await supabaseClient.from('farm_inventory_movements').insert({
    client_uuid: createClientUuid(),
    farm_id: farmId,
    item_id: itemId,
    shed_id: null,
    movement_type: type,
    quantity,
    notes,
    registered_by: currentUser.id
  });
  if (error) {
    showToast(`No se pudo guardar el movimiento: ${error.message}`, 'alert');
    return;
  }
  document.getElementById('inventory-movement-form').reset();
  await loadFarmInventory(farmId);
  showToast('Movimiento de inventario guardado.');
}

async function captureNewShedLocation() {
  const status = document.getElementById('new-shed-gps-status');
  try {
    const coords = await getCurrentLocation();
    if (coords.accuracy > 65) throw new Error('La precisión del GPS es insuficiente. Inténtalo desde el galpón con mejor señal.');
    document.getElementById('new-shed-latitude').value = String(coords.latitude);
    document.getElementById('new-shed-longitude').value = String(coords.longitude);
    status.textContent = `Ubicación guardada en este formulario (±${Math.round(coords.accuracy)} m).`;
  } catch (error) {
    status.textContent = error.message;
    showToast(error.message, 'alert');
  }
}

async function calibrateShedLocation(shedId) {
  const shed = db.sheds.find(item => item.id === shedId);
  if (!shed || !isFarmAdmin(currentUser, shed.farmId)) return;
  if (!db.featureMigrationStatus.geofence) {
    showToast('Aplica primero la migración de geocerca en Supabase.', 'alert');
    return;
  }
  try {
    const coords = await getCurrentLocation();
    if (coords.accuracy > 65) throw new Error('La precisión del GPS es insuficiente. Inténtalo de nuevo desde el galpón.');
    const { error } = await supabaseClient.from('sheds')
      .update({ latitude: coords.latitude, longitude: coords.longitude, radius_meters: 30 })
      .eq('id', shed.id);
    if (error) throw error;
    shed.latitude = coords.latitude;
    shed.longitude = coords.longitude;
    shed.radiusMeters = 30;
    document.getElementById('shed-detail-location').textContent = 'Geocerca activa: radio de 30 m.';
    renderSheds();
    showToast(`Ubicación GPS calibrada para ${shed.name}.`);
  } catch (error) {
    showToast(`No se pudo calibrar el galpón: ${error.message}`, 'alert');
  }
}

function beginEntitySwipe(event) {
  swipeStartX = event.changedTouches[0].screenX;
}

function finishEntitySwipe(event, entityId) {
  const deltaX = event.changedTouches[0].screenX - swipeStartX;
  const card = document.querySelector(`.entity-card[data-entity-id="${CSS.escape(entityId)}"]`);
  if (!card || Math.abs(deltaX) < 55) return;
  card.classList.toggle('entity-actions-open', deltaX < 0);
}

function toggleEntityActions(entityId) {
  document.querySelector(`.entity-card[data-entity-id="${CSS.escape(entityId)}"]`)
    ?.classList.toggle('entity-actions-open');
}

function openEntityEditModal(type, entityId) {
  const entities = {
    organization: db.organizations.find(item => item.id === entityId),
    farm: db.farms.find(item => item.id === entityId),
    shed: db.sheds.find(item => item.id === entityId)
  };
  const entity = entities[type];
  if (!entity) return;
  if (type === 'organization' && !isActiveOrganization(entity)) return;
  if (type === 'farm' && !isActiveFarm(entity)) return;
  if (type === 'shed' && !isActiveShed(entity)) return;
  if (type === 'organization' && !canManageOrganization(entity.id)) return;
  if (type === 'farm' && !canManageOrganization(entity.organizationId)) return;
  if (type === 'shed' && !isFarmAdmin(currentUser, entity.farmId)) return;

  const labels = { organization: 'perfil Avícola', farm: 'granja', shed: 'galpón' };
  document.getElementById('edit-entity-type').value = type;
  document.getElementById('edit-entity-id').value = entityId;
  document.getElementById('edit-entity-title').textContent = `Editar ${labels[type]}`;
  document.getElementById('edit-entity-name').value = entity.name;
  openModal('modal-edit-entity');
  document.getElementById('edit-entity-name').focus();
}

async function saveEntityEdit(event) {
  event.preventDefault();
  const type = document.getElementById('edit-entity-type').value;
  const entityId = document.getElementById('edit-entity-id').value;
  const name = document.getElementById('edit-entity-name').value.trim();
  const collections = {
    organization: db.organizations,
    farm: db.farms,
    shed: db.sheds
  };
  const entity = collections[type]?.find(item => item.id === entityId);
  if (!entity) {
    showToast('No se encontró el elemento que deseas editar. Actualiza la página e inténtalo de nuevo.', 'alert');
    return;
  }
  if (!name) {
    showToast('Escribe un nombre antes de guardar.', 'alert');
    document.getElementById('edit-entity-name').focus();
    return;
  }
  if (type === 'organization' && !isActiveOrganization(entity)) return;
  if (type === 'farm' && !isActiveFarm(entity)) return;
  if (type === 'shed' && !isActiveShed(entity)) return;
  if (type === 'organization' && !canManageOrganization(entity.id)) return;
  if (type === 'farm' && !canManageOrganization(entity.organizationId)) return;
  if (type === 'shed' && !isFarmAdmin(currentUser, entity.farmId)) return;
  if (name === entity.name) {
    closeModal('modal-edit-entity');
    return;
  }

  let result;
  if (type === 'organization') {
    result = await supabaseClient.from('organizations')
      .update({ name }).eq('id', entityId).select('id, name').single();
  } else if (type === 'farm') {
    result = await supabaseClient.from('farms')
      .update({ name }).eq('id', entityId).select('id, name').single();
  } else if (type === 'shed') {
    result = await supabaseClient.from('sheds')
      .update({ name }).eq('id', entityId).select('id, name').single();
  } else {
    showToast('No se reconoce el tipo de elemento que deseas editar.', 'alert');
    return;
  }

  if (result.error) {
    showToast(`No se pudo cambiar el nombre: ${result.error.message}`, 'alert');
    return;
  }
  if (!result.data) {
    showToast('No se guardó el cambio. Verifica los permisos de esta cuenta.', 'alert');
    return;
  }

  entity.name = result.data.name;
  closeModal('modal-edit-entity');
  if (type === 'organization') {
    renderOrganizationCards();
    if (currentOrganizationDetailId === entityId) {
      document.getElementById('organization-detail-title').textContent = result.data.name;
    }
  } else if (type === 'farm') {
    renderFarmCards();
    if (currentFarmDetailId === entityId) {
      document.getElementById('farm-detail-title').textContent = result.data.name;
    }
    populateFiltersAndSelects();
    renderAdminPanel();
  } else {
    renderSheds();
    populateFiltersAndSelects();
  }
  renderProfileView();
  showToast(type === 'organization' ? 'Perfil Avícola actualizado.' :
    type === 'farm' ? 'Granja actualizada.' : 'Galpón actualizado.');
}

function editOrganization(organizationId) {
  openEntityEditModal('organization', organizationId);
}

async function archiveOrganization(organizationId) {
  if (currentUser.role !== 'super_admin') return;
  const organization = db.organizations.find(item => item.id === organizationId);
  if (!isActiveOrganization(organization) || !window.confirm(
    `¿Archivar "${organization.name}"? Dejará de aparecer en las operaciones activas. Sus granjas, galpones y reportes históricos se conservarán.`
  )) return;
  const { error } = await supabaseClient.rpc('archive_organization', {
    target_organization_id: organizationId
  });
  if (error) {
    showToast(`No se pudo archivar la avícola: ${error.message}`, 'alert');
    return;
  }
  const archivedAt = new Date().toISOString();
  organization.archivedAt = archivedAt;
  const farmIds = new Set(db.farms
    .filter(farm => farm.organizationId === organizationId)
    .map(farm => farm.id));
  db.farms.forEach(farm => {
    if (farmIds.has(farm.id)) farm.archivedAt = archivedAt;
  });
  db.sheds.forEach(shed => {
    if (farmIds.has(shed.farmId)) shed.archivedAt = archivedAt;
  });
  if (farmIds.has(currentUser.farmId)) {
    currentUser.farmId = db.farms.find(farm =>
      !farmIds.has(farm.id) && isActiveFarm(farm) && getAccessibleFarmIds().includes(farm.id)
    )?.id || null;
    if (currentUser.farmId) localStorage.setItem(`mack-control-farm:${currentUser.id}`, currentUser.farmId);
    else localStorage.removeItem(`mack-control-farm:${currentUser.id}`);
  }
  if (currentOrganizationDetailId === organizationId) closeOrganizationProfile();
  populateFiltersAndSelects();
  renderOrganizationCards();
  renderAdminPanel();
  renderProfileView();
  showToast('Avícola archivada; sus reportes se conservaron.');
}

function editFarm(farmId) {
  openEntityEditModal('farm', farmId);
}

async function archiveFarm(farmId) {
  const farm = db.farms.find(item => item.id === farmId);
  if (!isActiveFarm(farm) || !canManageOrganization(farm.organizationId) || !window.confirm(
    `¿Archivar "${farm.name}"? Dejará de aparecer en las operaciones activas. Sus galpones y reportes históricos se conservarán.`
  )) return;
  const { error } = await supabaseClient.rpc('archive_farm', {
    target_farm_id: farmId
  });
  if (error) {
    showToast(`No se pudo archivar la granja: ${error.message}`, 'alert');
    return;
  }
  const archivedAt = new Date().toISOString();
  farm.archivedAt = archivedAt;
  db.sheds.forEach(shed => {
    if (shed.farmId === farmId) shed.archivedAt = archivedAt;
  });
  if (currentFarmDetailId === farmId) closeFarmDetail();
  if (currentUser.farmId === farmId) {
    currentUser.farmId = db.farms.find(item =>
      item.id !== farmId && isActiveFarm(item) && getAccessibleFarmIds().includes(item.id)
    )?.id || null;
    if (currentUser.farmId) localStorage.setItem(`mack-control-farm:${currentUser.id}`, currentUser.farmId);
    else localStorage.removeItem(`mack-control-farm:${currentUser.id}`);
  }
  populateFiltersAndSelects();
  renderFarmCards();
  renderAdminPanel();
  renderProfileView();
  showToast('Granja archivada; sus reportes se conservaron.');
}

function editShed(shedId) {
  openEntityEditModal('shed', shedId);
}

async function archiveShed(shedId) {
  const shed = db.sheds.find(item => item.id === shedId);
  if (!isActiveShed(shed) || !isFarmAdmin(currentUser, shed.farmId) ||
    !window.confirm(`¿Archivar "${shed.name}"? Dejará de estar disponible para nuevos registros. Su historial se conservará.`)) return;
  const { error } = await supabaseClient.rpc('archive_shed', {
    target_shed_id: shedId
  });
  if (error) {
    showToast(`No se pudo archivar el galpón: ${error.message}`, 'alert');
    return;
  }
  shed.archivedAt = new Date().toISOString();
  renderSheds();
  populateFiltersAndSelects();
  renderScanActions();
  renderProfileView();
  showToast('Galpón archivado; su historial se conservó.');
}

function openQrPreview(shedId) {
  const shed = db.sheds.find(item => item.id === shedId);
  if (!shed || !isFarmAdmin(currentUser, shed.farmId)) return;
  const preview = document.getElementById('qr-preview-image');
  preview.replaceChildren();
  document.getElementById('qr-preview-title').textContent = shed.name;
  document.getElementById('qr-preview-download').onclick = () => downloadShedPDF(shed.id);
  if (window.QRCode) new QRCode(preview, { text: shed.qrToken, width: 220, height: 220 });
  openModal('modal-qr-preview');
}

async function createShed(e) {
  e.preventDefault();
  const name = document.getElementById('new-shed-name').value.trim();
  const farmId = currentFarmDetailId;
  if (!farmId || !isFarmAdmin(currentUser, farmId)) {
    showToast('Selecciona una granja administrada por tu cuenta.', 'alert');
    return;
  }
  const latitude = document.getElementById('new-shed-latitude').value;
  const longitude = document.getElementById('new-shed-longitude').value;
  const shedPayload = { farm_id: farmId, name };
  if (db.featureMigrationStatus.geofence && latitude && longitude) {
    shedPayload.latitude = Number(latitude);
    shedPayload.longitude = Number(longitude);
    shedPayload.radius_meters = 30;
  }
  const { data, error } = await supabaseClient.from('sheds')
    .insert(shedPayload)
    .select('id, farm_id, name, qr_token')
    .single();
  if (error) {
    showToast(`No se pudo crear el galpón: ${error.message}`, 'alert');
    return;
  }
  db.sheds.push({
    id: data.id,
    farmId: data.farm_id,
    name: data.name,
    qrToken: data.qr_token,
    latitude: shedPayload.latitude ?? null,
    longitude: shedPayload.longitude ?? null,
    radiusMeters: 30
  });
  document.getElementById('new-shed-name').value = '';
  document.getElementById('new-shed-latitude').value = '';
  document.getElementById('new-shed-longitude').value = '';
  document.getElementById('new-shed-gps-status').textContent =
    'Opcional al crear. Sin ubicación calibrada, el registro manual quedará bloqueado.';
  closeModal('modal-new-shed');
  populateFiltersAndSelects();
  renderSheds();
  showToast('Galpón y QR guardados en Supabase');
}

async function downloadShedPDF(shedId) {
  const shed = db.sheds.find(s => s.id === shedId);
  if (!shed || !isFarmAdmin(currentUser, shed.farmId) || !window.jspdf) {
    showToast('No se pudo preparar el cartel QR.', 'alert');
    return;
  }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setFillColor(11, 14, 20);
  doc.rect(0, 0, 210, 297, 'F');
  doc.setFillColor(230, 0, 0);
  doc.rect(0, 0, 210, 8, 'F');
  doc.setDrawColor(0, 71, 171);
  doc.setLineWidth(1.2);
  doc.roundedRect(12, 16, 186, 267, 8, 8, 'S');
  try {
    const logoData = await loadImageData('img/logo-mackserviseg.png');
    doc.addImage(logoData, 'PNG', 22, 23, 45, 22);
  } catch (error) {
    showToast(`No se pudo cargar el logotipo: ${error.message}`, 'alert');
  }
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('MACK CONTROL AGRO', 105, 33, { align: 'center' });
  doc.setTextColor(170, 190, 220);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text('PUNTO DE CONTROL OPERATIVO', 105, 40, { align: 'center' });
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(21);
  doc.text(shed.name, 105, 63, { align: 'center', maxWidth: 160 });
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(48, 75, 114, 114, 5, 5, 'F');
  const canvas = document.querySelector(`#qr-${shed.id} canvas`);
  if (canvas) {
    doc.addImage(canvas.toDataURL('image/png'), 'PNG', 55, 82, 100, 100);
  } else {
    showToast('No se encontró la imagen QR para generar el PDF.', 'alert');
    return;
  }
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('Escanee este código para registrar su ronda o labor operativa', 105, 204, { align: 'center', maxWidth: 160 });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(220, 226, 236);
  doc.text([
    '1. Abra la cámara del teléfono y enfoque el código.',
    '2. Ingrese con su cuenta y confirme el galpón identificado.',
    '3. Registre la actividad y permita el acceso a la ubicación.'
  ], 28, 222, { lineHeightFactor: 1.8 });
  doc.setFillColor(0, 71, 171);
  doc.roundedRect(22, 250, 166, 16, 4, 4, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('ESTE GALPÓN ESTÁ SIENDO MONITOREADO', 105, 260, { align: 'center' });
  doc.save(`Mack-Control-Agro-${shed.name.replace(/[^a-z0-9-]/gi, '-')}.pdf`);
  showToast('Cartel QR descargado en PDF');
  closeModal('modal-qr-preview');
}

function loadImageData(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) {
        reject(new Error('El navegador no pudo preparar el logotipo.'));
        return;
      }
      context.drawImage(image, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    };
    image.onerror = () => reject(new Error('No se encontró el archivo del logotipo.'));
    image.src = src;
  });
}

function shareLogWhatsApp(logId) {
  const report = db.logs.find(item => item.id === logId);
  if (!report) {
    showToast('No se encontró el reporte que deseas compartir.', 'alert');
    return;
  }
  const farm = db.farms.find(item => item.id === report.farmId);
  const organization = db.organizations.find(item => item.id === farm?.organizationId);
  const msg = [
    '*Reporte MACK CONTROL AGRO*',
    `*Avícola:* ${organization?.name || 'No especificada'}`,
    `*Granja:* ${farm?.name || 'No especificada'}`,
    `*Galpón:* ${report.shedName}`,
    '',
    `*${report.action}:* ${report.notes || 'Sin detalle adicional.'}`,
    `*Fecha y hora:* ${report.timestamp}`,
    `*Registrado por:* ${report.userName} (${report.userRole})`
  ].join('\n');
  window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
}

function renderRolePreview() {
  const panel = document.getElementById('role-preview-panel');
  if (!panel) return;
  const isSuperAdmin = currentUser?.role === 'super_admin';
  panel.classList.toggle('hidden', !isSuperAdmin);
  if (!isSuperAdmin) return;

  const roleLabels = {
    organization_owner: 'Dueño de avícola',
    gerente_general: 'Gerente general',
    gerente_regional: 'Gerente regional',
    supervisor: 'Supervisor',
    organization_admin: 'Administrador de avícola',
    farm_admin: 'Administrador de granja',
    ...Object.fromEntries(ALL_ROLES.map(role => [role.id, role.label]))
  };
  const roleIds = [
    'organization_owner', 'gerente_general', 'gerente_regional', 'supervisor', 'organization_admin',
    'farm_admin', ...ALL_ROLES.map(role => role.id)
  ];
  document.getElementById('role-preview-users').innerHTML = roleIds.map(roleId => `
    <div class="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
      <span class="text-xs text-slate-200">${escapeHtml(roleLabels[roleId])}</span>
      <span class="text-[10px] text-slate-500">Usuario DEMO</span>
    </div>
  `).join('');

  const roleId = document.getElementById('role-preview-select').value;
  let actionLabels = [];
  if (['gerente_general', 'gerente_regional', 'supervisor'].includes(roleId)) {
    actionLabels = ['Ver métricas asignadas', 'Filtrar granja y galpón', 'Descargar reportes'];
  } else if (roleId === 'organization_owner' || roleId === 'organization_admin') {
    actionLabels = ['Administrar granjas y accesos', 'Revisar reportes de la avícola'];
  } else if (roleId === 'farm_admin') {
    actionLabels = ['Administrar galpones e insumos', 'Revisar y descargar reportes'];
  } else if (roleId === 'personalizado') {
    actionLabels = ['Ronda sin novedad', 'Registrar suministro de alimento', 'Revisar sanidad del lote'];
  } else {
    actionLabels = (ROLE_ACTIONS[roleId] || []).map(action => action.label);
  }
  document.getElementById('role-preview-actions').innerHTML = actionLabels.length
    ? actionLabels.map(label => `<button type="button" disabled class="cursor-not-allowed rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-left text-xs text-slate-300 opacity-75">${escapeHtml(label)}</button>`).join('')
    : '<p class="text-xs text-slate-400">Este rol no tiene acciones en la vista previa.</p>';
}

function renderAdminPanel() {
  const superPanel = document.getElementById('superadmin-panel');
  const isSuper = currentUser.role === 'super_admin';
  superPanel.classList.toggle('hidden', !isSuper);
  renderRolePreview();

  const farmSelect = document.getElementById('admin-farm-select');
  const organizationSelect = document.getElementById('admin-organization-select');
  const accessibleFarms = db.farms.filter(item =>
    getAccessibleFarmIds().includes(item.id) &&
    isActiveFarm(item) &&
    (!organizationSelect?.value || item.organizationId === organizationSelect.value)
  );
  const selectedFarmId = accessibleFarms.some(item => item.id === farmSelect?.value)
    ? farmSelect.value
    : accessibleFarms.find(item => item.id === currentUser.farmId)?.id || accessibleFarms[0]?.id;
  const farm = accessibleFarms.find(item => item.id === selectedFarmId) || accessibleFarms[0];
  const selectedOrganization = db.organizations.find(item => item.id === organizationSelect?.value);
  const activeOrganizationFarms = selectedOrganization
    ? db.farms.filter(item => item.organizationId === selectedOrganization.id && isActiveFarm(item)).length
    : 0;
  document.getElementById('admin-quota-controls').classList.toggle('hidden', !isSuper);
  if (selectedOrganization) {
    document.getElementById('admin-farm-quota').value = String(selectedOrganization.maxFarms || 1);
    document.getElementById('admin-farm-quota-summary').textContent =
      `${activeOrganizationFarms} de ${selectedOrganization.maxFarms || 1} granjas activas`;
  } else {
    document.getElementById('admin-farm-quota').value = '';
    document.getElementById('admin-farm-quota-summary').textContent = 'Selecciona una avícola.';
  }
  document.getElementById('admin-scope-selector').classList.toggle('hidden', accessibleFarms.length < 2);
  const planControls = document.getElementById('admin-plan-controls');
  planControls.classList.toggle('opacity-50', !farm);
  planControls.querySelectorAll('button').forEach(button => {
    button.disabled = !farm;
  });
  document.getElementById('admin-no-farms').classList.toggle('hidden', Boolean(farm));
  if (farmSelect) {
    farmSelect.innerHTML = accessibleFarms.map(item =>
      `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}${item.city ? ` (${escapeHtml(item.city)})` : ''}</option>`
    ).join('');
    if (farm) farmSelect.value = farm.id;
  }

  if (isSuper && farm) {
    const grid = document.getElementById('role-switches-grid');
    grid.innerHTML = ALL_ROLES.map(r => `
      <label class="p-3 rounded-xl bg-obsidian/70 border border-white/10 flex items-center justify-between gap-2">
        <span class="text-xs font-medium text-slate-200">${escapeHtml(r.label)}${farm.enabledRoles[r.id] ? '' : ' 🔒'}</span>
        <input type="checkbox" class="toggle-switch" ${farm.enabledRoles[r.id] ? 'checked' : ''}
          ${getEnabledRoles(farm.plan)[r.id] ? '' : 'disabled'}
          onchange="toggleRoleSwitch('${escapeHtml(farm.id)}', '${escapeHtml(r.id)}', this.checked)"
          aria-label="${escapeHtml(r.label)} ${getEnabledRoles(farm.plan)[r.id] ? 'habilitado' : 'bloqueado por el plan'}" />
      </label>
    `).join('');
  } else {
    document.getElementById('role-switches-grid').replaceChildren();
  }

  if (window.lucide) lucide.createIcons();
}

function populateMetricsFilters() {
  const organizationSelect = document.getElementById('metrics-organization');
  const farmSelect = document.getElementById('metrics-farm');
  const shedSelect = document.getElementById('metrics-shed');
  const previousOrganization = organizationSelect.value || 'all';
  const previousFarm = farmSelect.value || 'all';
  const previousShed = shedSelect.value || 'all';
  const accessibleFarmIds = new Set(getAccessibleFarmIds());
  const accessibleFarms = db.farms.filter(farm =>
    accessibleFarmIds.has(farm.id) && isActiveFarm(farm)
  );
  const organizationIds = new Set(accessibleFarms.map(farm => farm.organizationId));
  const organizations = db.organizations.filter(organization =>
    organizationIds.has(organization.id) && isActiveOrganization(organization)
  );
  organizationSelect.innerHTML = `<option value="all">Todas mis avícolas</option>` +
    organizations.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
  organizationSelect.value = organizations.some(item => item.id === previousOrganization)
    ? previousOrganization
    : 'all';
  const scopedFarms = accessibleFarms.filter(farm =>
    organizationSelect.value === 'all' || farm.organizationId === organizationSelect.value
  );
  farmSelect.innerHTML = `<option value="all">Todas las granjas</option>` +
    scopedFarms.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
  farmSelect.value = scopedFarms.some(item => item.id === previousFarm) ? previousFarm : 'all';
  const scopedFarmIds = new Set(scopedFarms.filter(item =>
    farmSelect.value === 'all' || item.id === farmSelect.value
  ).map(item => item.id));
  const sheds = db.sheds.filter(shed => scopedFarmIds.has(shed.farmId) && isActiveShed(shed));
  shedSelect.innerHTML = `<option value="all">Todos los galpones</option>` +
    sheds.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
  shedSelect.value = sheds.some(item => item.id === previousShed) ? previousShed : 'all';
}

async function loadMetrics() {
  if (!currentUser || !isManagementUser(currentUser)) return;
  const requestId = ++metricsRequestSequence;
  populateMetricsFilters();
  const status = document.getElementById('metrics-status');
  status.textContent = 'Cargando reportes del período…';
  const month = document.getElementById('metrics-month');
  if (!month.value) {
    const now = new Date();
    month.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }
  const [year, monthNumber] = month.value.split('-').map(Number);
  const start = new Date(year, monthNumber - 1, 1);
  const end = new Date(year, monthNumber, 1);
  const accessibleFarmIds = new Set(getAccessibleFarmIds());
  let farmIds = db.farms.filter(farm =>
    accessibleFarmIds.has(farm.id) && isActiveFarm(farm) &&
    (document.getElementById('metrics-organization').value === 'all' ||
      farm.organizationId === document.getElementById('metrics-organization').value) &&
    (document.getElementById('metrics-farm').value === 'all' ||
      farm.id === document.getElementById('metrics-farm').value)
  ).map(farm => farm.id);
  const selectedShedId = document.getElementById('metrics-shed').value;
  if (selectedShedId !== 'all') {
    const selectedShed = db.sheds.find(shed => shed.id === selectedShedId);
    farmIds = selectedShed ? farmIds.filter(id => id === selectedShed.farmId) : [];
  }
  if (!farmIds.length) {
    metricsRows = [];
    metricsInventoryRows = [];
    metricsFlockRows = [];
    metricsLowStockCount = null;
    metricsContext = null;
    renderMetrics();
    status.textContent = 'No hay granjas activas dentro de este filtro.';
    return;
  }
  const reportColumns = 'id, farm_id, shed_id, action_label, report_type, notes, reporter_name, reporter_role, gps_latitude, gps_longitude, gps_accuracy_meters, created_at' +
    (currentUser.featureMigrationStatus?.reportData ? ', operational_data' : '');
  let query = supabaseClient.from('reports')
    .select(reportColumns)
    .in('farm_id', farmIds)
    .gte('created_at', start.toISOString())
    .lt('created_at', end.toISOString())
    .order('created_at', { ascending: false })
    .limit(5000);
  if (selectedShedId !== 'all') query = query.eq('shed_id', selectedShedId);
  const { data: reports, error: reportsError } = await query;
  if (requestId !== metricsRequestSequence) return;
  if (reportsError) {
    metricsRows = [];
    metricsInventoryRows = [];
    metricsFlockRows = [];
    metricsLowStockCount = null;
    renderMetrics();
    status.textContent = `No se pudieron cargar las métricas: ${reportsError.message}`;
    return;
  }
  metricsRows = (reports || []).map(report => {
    const shed = db.sheds.find(item => item.id === report.shed_id);
    const farm = db.farms.find(item => item.id === report.farm_id);
    const organization = db.organizations.find(item => item.id === farm?.organizationId);
    return {
      id: report.id,
      farmId: report.farm_id,
      farmName: farm?.name || 'Granja',
      organizationName: organization?.name || 'Avícola',
      shedId: report.shed_id,
      shedName: shed?.name || 'Galpón',
      action: report.action_label,
      notes: report.notes,
      operationalData: report.operational_data || {},
      reporter: report.reporter_name,
      role: getRoleLabel(report.reporter_role),
      createdAt: report.created_at,
      type: report.action_label.toLowerCase().includes('novedad') ||
        report.action_label.toLowerCase().includes('incidente') ? 'Novedad' : 'Operativo'
    };
  });
  metricsInventoryRows = [];
  metricsFlockRows = [];
  let inventoryNotice = '';
  if (db.featureMigrationStatus.inventory) {
    const movementColumns = 'id, farm_id, item_id, shed_id, movement_type, quantity, notes, created_at' +
      (db.featureMigrationStatus.flock ? ', report_id' : '');
    let movementQuery = supabaseClient.from('farm_inventory_movements')
      .select(movementColumns)
      .in('farm_id', farmIds)
      .gte('created_at', start.toISOString())
      .lt('created_at', end.toISOString())
      .order('created_at', { ascending: false })
      .limit(5000);
    if (selectedShedId !== 'all') movementQuery = movementQuery.eq('shed_id', selectedShedId);
    const { data: movements, error: movementError } = await movementQuery;
    if (movementError) {
      if (isMissingMigrationColumn(movementError) ||
        /does not exist|not found|schema cache/i.test(movementError.message || '')) {
        db.featureMigrationStatus.inventory = false;
        inventoryNotice = 'Aplica la migración de inventario para incluir movimientos de insumos.';
      } else {
        inventoryNotice = `No se cargaron los movimientos de inventario: ${movementError.message}`;
      }
    } else {
      const itemIds = [...new Set((movements || []).map(item => item.item_id))];
      let itemNames = new Map();
      if (itemIds.length) {
        const { data: items, error: itemsError } = await supabaseClient.from('farm_inventory_items')
          .select('id, name, unit, category').in('id', itemIds);
        if (itemsError) inventoryNotice = `No se pudieron consultar los nombres de insumos: ${itemsError.message}`;
        else itemNames = new Map((items || []).map(item => [item.id, item]));
      }
      metricsInventoryRows = (movements || []).map(movement => ({
        ...movement,
        itemName: itemNames.get(movement.item_id)?.name || 'Insumo',
        unit: itemNames.get(movement.item_id)?.unit || '',
        category: itemNames.get(movement.item_id)?.category || '',
        farmName: db.farms.find(farm => farm.id === movement.farm_id)?.name || 'Granja',
        organizationName: db.organizations.find(organization =>
          organization.id === db.farms.find(farm => farm.id === movement.farm_id)?.organizationId
        )?.name || 'Avícola',
        shedName: db.sheds.find(shed => shed.id === movement.shed_id)?.name || 'Bodega'
      }));
    }
  } else {
    inventoryNotice = 'Aplica la migración de inventario para incluir movimientos de insumos.';
  }

  metricsLowStockCount = null;
  let trackedItemCount = null;
  if (currentUser.featureMigrationStatus?.inventory) {
    const { data: stockRows, error: stockError } = await supabaseClient.from('farm_inventory_items')
      .select('id, stock_actual, stock_minimo')
      .in('farm_id', farmIds)
      .gt('stock_minimo', 0)
      .limit(5000);
    if (stockError) {
      inventoryNotice = [inventoryNotice, `No se pudo revisar el stock mínimo: ${stockError.message}`]
        .filter(Boolean).join(' · ');
    } else {
      trackedItemCount = (stockRows || []).length;
      metricsLowStockCount = (stockRows || []).filter(item =>
        Number(item.stock_actual) <= Number(item.stock_minimo)
      ).length;
    }
  }

  let flockNotice = '';
  if (currentUser.featureMigrationStatus?.flock) {
    let flockQuery = supabaseClient.from('flock_events')
      .select('id, cycle_id, farm_id, shed_id, report_id, event_type, quantity, unit, occurred_at')
      .in('farm_id', farmIds)
      .gte('occurred_at', start.toISOString())
      .lt('occurred_at', end.toISOString())
      .order('occurred_at', { ascending: false })
      .limit(5000);
    if (selectedShedId !== 'all') flockQuery = flockQuery.eq('shed_id', selectedShedId);
    const { data: flockEvents, error: flockEventsError } = await flockQuery;
    if (flockEventsError) {
      if (isMissingMigrationFeature(flockEventsError)) {
        currentUser.featureMigrationStatus.flock = false;
        flockNotice = 'Aplica la migración de ciclos para incluir sus registros.';
      } else {
        flockNotice = `No se pudieron cargar los ciclos: ${flockEventsError.message}`;
      }
    } else {
      const cycleIds = [...new Set((flockEvents || []).map(event => event.cycle_id))];
      let cycleDetails = new Map();
      if (cycleIds.length) {
        const { data: cycles, error: cyclesError } = await supabaseClient.from('flock_cycles')
          .select('id, name, breed_code, initial_birds')
          .in('id', cycleIds);
        if (cyclesError) flockNotice = `No se pudieron consultar los nombres de lotes: ${cyclesError.message}`;
        else cycleDetails = new Map((cycles || []).map(cycle => [cycle.id, cycle]));
      }
      metricsFlockRows = (flockEvents || []).map(event => {
        const farm = db.farms.find(item => item.id === event.farm_id);
        const cycle = cycleDetails.get(event.cycle_id);
        return {
          ...event,
          quantity: Number(event.quantity),
          farmName: farm?.name || 'Granja',
          organizationName: db.organizations.find(item => item.id === farm?.organizationId)?.name || 'Avícola',
          shedName: db.sheds.find(item => item.id === event.shed_id)?.name || 'Galpón',
          cycleName: cycle?.name || 'Lote',
          breedCode: cycle?.breed_code || ''
        };
      });
    }
  } else {
    flockNotice = 'Aplica la migración de ciclos para mostrar cantidades de alimento, mortalidad y lotes.';
  }
  if (requestId !== metricsRequestSequence) return;
  metricsContext = { requestId, farmIds, shedId: selectedShedId, start, end, trackedItemCount };
  renderMetrics();
  status.textContent = `${metricsRows.length} reportes · ${metricsInventoryRows.length} movimientos de insumos · ${metricsFlockRows.length} eventos de lote${metricsRows.length === 5000 ? ' · límite de 5.000 registros' : ''}${inventoryNotice ? ` · ${inventoryNotice}` : ''}${flockNotice ? ` · ${flockNotice}` : ''}`;
}

function renderMetricsGrowthDemo() {
  const preview = document.getElementById('metrics-growth-demo');
  const farmSelect = document.getElementById('metrics-farm');
  if (!preview || !farmSelect) return;
  const selectedFarm = db.farms.find(farm => farm.id === farmSelect.value);
  const isMetricsSouthDemo = selectedFarm?.name === 'DEMO - Metricas Sur';
  preview.classList.toggle('hidden', !isMetricsSouthDemo);
  if (!isMetricsSouthDemo) {
    preview.replaceChildren();
    return;
  }
  preview.innerHTML = `
    <section class="rounded-2xl glass-panel border border-blue-400/20 p-4 sm:p-5" aria-labelledby="metrics-growth-demo-title">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="metrics-growth-demo-title" class="font-display text-lg font-bold text-white">Crecimiento del ave · vista de demostración</h3>
          <p class="mt-1 text-xs text-slate-400">Ejemplos visuales para comparar la edad; no cambian los registros de los galpones.</p>
        </div>
        <span class="rounded-full border border-blue-300/20 bg-blue-300/10 px-2.5 py-1 text-[10px] font-semibold text-blue-200">DEMO · Metricas Sur</span>
      </div>
      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <article class="flex min-h-40 items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
          <div class="flex h-32 w-28 shrink-0 items-end justify-center">
            ${renderChickIllustration(0.72, 'flock-chick flock-chick-demo', 'metrics-sur-day-3', 'ROSS_308', 3)}
          </div>
          <div>
            <p class="text-sm font-bold text-white">Día 3 · Ross 308</p>
            <p class="mt-1 text-xs text-slate-400">Pollito pequeño, con cabeza grande y plumón amarillo.</p>
          </div>
        </article>
        <article class="flex min-h-40 items-center gap-3 rounded-xl border border-amber-300/15 bg-amber-300/[0.04] p-3">
          <div class="flex h-32 w-28 shrink-0 items-end justify-center">
            ${renderChickIllustration(1.12, 'flock-chick flock-chick-demo', 'metrics-sur-day-40', 'COBB_500', 40)}
          </div>
          <div>
            <p class="text-sm font-bold text-white">Día 40 · Cobb 500</p>
            <p class="mt-1 text-xs text-slate-400">Ave de mayor tamaño, en etapa cercana a la salida del lote.</p>
          </div>
        </article>
      </div>
      <p class="mt-3 text-[11px] text-slate-500">Ilustración esquemática: el aspecto real cambia según genética, sexo, manejo y condiciones del lote.</p>
    </section>
  `;
}

function renderMetrics() {
  renderMetricsGrowthDemo();
  const count = metricsRows.length;
  const hasData = count + metricsInventoryRows.length + metricsFlockRows.length > 0 ||
    (metricsLowStockCount !== null && metricsLowStockCount > 0);
  const alerts = metricsRows.filter(row => row.type === 'Novedad').length;
  const overallStatus = document.getElementById('metrics-overall-status');
  if (overallStatus) {
    overallStatus.classList.remove('border-amber-400/40', 'border-ducati/40', 'border-emerald-500/30');
    overallStatus.classList.remove('text-amber-200', 'text-red-200', 'text-emerald-200');
    if (!hasData) {
      overallStatus.classList.add('border-amber-400/40', 'text-amber-200');
      overallStatus.textContent = 'Estado del período: sin datos suficientes para una lectura operativa.';
    } else if (alerts || metricsLowStockCount > 0) {
      overallStatus.classList.add('border-ducati/40', 'text-red-200');
      const causes = [
        alerts ? `${alerts} ${alerts === 1 ? 'novedad' : 'novedades'} para revisar` : '',
        metricsLowStockCount > 0 ? `${metricsLowStockCount} insumos en el mínimo` : ''
      ].filter(Boolean).join(' · ');
      overallStatus.textContent = `Estado del período: Atención · ${causes}. Basado en los reportes y existencias registradas.`;
    } else {
      overallStatus.classList.add('border-emerald-500/30', 'text-emerald-200');
      overallStatus.textContent = 'Estado del período: En orden según los reportes y las existencias registradas.';
    }
  }
  MackDashboard.render();
  document.getElementById('metrics-report-list').innerHTML = metricsRows.slice(0, 100).map(row => `
    <article class="rounded-xl border border-white/10 bg-white/5 p-3">
      <div class="flex flex-wrap justify-between gap-2">
        <p class="text-sm font-semibold text-white">${escapeHtml(row.action)}</p>
        <span class="text-[11px] text-slate-400">${escapeHtml(formatReportTime(row.createdAt))}</span>
      </div>
      <p class="mt-1 text-xs text-slate-300">${escapeHtml(row.organizationName)} · ${escapeHtml(row.farmName)} · ${escapeHtml(row.shedName)}</p>
      <p class="mt-1 text-xs text-slate-400">${escapeHtml(row.notes || 'Sin detalle adicional.')} · ${escapeHtml(row.reporter)}</p>
    </article>
  `).join('') || '<p class="text-xs text-slate-400">No hay reportes para los filtros seleccionados.</p>';
}

const MOVEMENT_LABELS = {
  ENTRADA_BODEGA: 'Entrada a bodega',
  TRASLADO_GALPON: 'Traslado a galpón',
  CONSUMO_GALPON: 'Consumo en galpón',
  PERDIDA_DANO: 'Pérdida o daño',
  DEVOLUCION_LONAS: 'Devolución de lonas'
};
const FLOCK_EVENT_LABELS = { FEED: 'Alimento', MORTALITY: 'Mortalidad', EXIT: 'Salida de aves', DISCARD: 'Descarte' };
const REPORT_CATEGORY_TITLES = {
  all: 'Reporte general de operación',
  bitacora: 'Reporte de bitácora',
  mortalidad: 'Reporte de mortalidad',
  alimento: 'Reporte de alimento',
  inventario: 'Reporte de inventario',
  ciclos: 'Reporte de ciclos de producción'
};

const isMortalityReport = row => row.operationalData?.type === 'mortality' ||
  (!row.operationalData?.type && /mortalidad/i.test(row.action));
const formatNumber = (value, decimals = 2) => Number(value || 0).toLocaleString('es-CO', { maximumFractionDigits: decimals });
const toBags = (quantity, unit) => {
  const factor = FarmAnalytics.unitKgFactor(unit);
  return factor === null ? '' : FarmAnalytics.round(quantity * factor / FarmAnalytics.BAG_KG, 2);
};
// Excel guarda fechas sin zona horaria; se compensa para mostrar la hora local.
const toExcelDate = value => new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60000);

function getMetricsCategory() {
  return document.getElementById('metrics-report-category')?.value || 'all';
}

function getMetricsSelection(category) {
  const reports = category === 'all' || category === 'bitacora' ? metricsRows
    : category === 'mortalidad' ? metricsRows.filter(isMortalityReport) : [];
  const movements = category === 'all' || category === 'inventario' ? metricsInventoryRows
    : category === 'alimento' ? metricsInventoryRows.filter(row => row.movement_type === 'CONSUMO_GALPON') : [];
  const events = category === 'ciclos' ? metricsFlockRows
    : category === 'all' ? metricsFlockRows.filter(row => row.event_type === 'EXIT') : [];
  return { reports, movements, events };
}

function getMetricsExportRows() {
  const category = getMetricsCategory();
  const { reports, movements, events } = getMetricsSelection(category);
  const rows = [
    ...reports.map(row => [
      'Bitácora', row.organizationName, row.farmName, row.shedName, row.action,
      row.operationalData?.quantity !== undefined ? Number(row.operationalData.quantity) : null,
      row.operationalData?.type === 'mortality' ? 'aves' : '', row.notes || '',
      `${row.reporter} (${row.role})`, toExcelDate(row.createdAt)
    ]),
    ...movements.map(row => [
      row.movement_type === 'CONSUMO_GALPON' ? 'Consumo' : 'Inventario', row.organizationName, row.farmName, row.shedName,
      `${row.itemName} · ${MOVEMENT_LABELS[row.movement_type] || row.movement_type}`,
      Number(row.quantity), row.unit, row.notes || '', '', toExcelDate(row.created_at)
    ]),
    ...events.map(row => [
      'Ciclo', row.organizationName, row.farmName, row.shedName,
      `${row.cycleName} · ${FLOCK_EVENT_LABELS[row.event_type] || row.event_type}`,
      row.quantity, row.unit, row.breedCode || '', '', toExcelDate(row.occurred_at)
    ])
  ];
  return { category, rows };
}

function getMetricsPeriod() {
  const value = document.getElementById('metrics-month').value;
  const now = new Date();
  const [year, month] = value ? value.split('-').map(Number) : [now.getFullYear(), now.getMonth() + 1];
  const start = new Date(year, month - 1, 1);
  const lastDay = new Date(year, month, 0);
  const end = lastDay > now && start <= now ? now : lastDay;
  return { value: value || `${year}-${String(month).padStart(2, '0')}`, start, end };
}

function getMetricsHeaderBlock() {
  const selectedText = id => {
    const select = document.getElementById(id);
    return select && select.value !== 'all' ? select.options[select.selectedIndex]?.text : '';
  };
  const farm = db.farms.find(item => item.id === document.getElementById('metrics-farm').value);
  const organizationName = selectedText('metrics-organization') || farm?.organizationName ||
    [...new Set(metricsRows.map(row => row.organizationName))].join(', ') || 'Todas las avícolas';
  return {
    headers: ['Avícola / empresa', 'Granja', 'Galpón / municipio', 'Generado por'],
    values: [
      organizationName,
      farm?.name || 'Todas las granjas autorizadas',
      [selectedText('metrics-shed') || 'Todos los galpones', farm?.city].filter(Boolean).join(' · '),
      `${currentUser.name} · ${getRoleLabel(currentUser.role)}`
    ],
    widths: [22, 18, 28, 32]
  };
}

function getMetricsPdfModel(category) {
  const { reports, movements, events } = getMetricsSelection(category);
  const distinct = (list, key) => new Set(list.map(key).filter(Boolean)).size;
  const day = value => new Date(value).toLocaleDateString('en-CA');
  const sum = (list, key) => list.reduce((total, row) => total + (Number(key(row)) || 0), 0);
  const when = value => formatReportTime(value);
  const feed = list => FarmAnalytics.summarizeFeed(list.filter(row => row.event_type === 'FEED'));
  const flockDead = sum(metricsFlockRows.filter(row => row.event_type === 'MORTALITY'), row => row.quantity);
  let kpis;
  const tables = [];

  if (category === 'mortalidad') {
    const dead = sum(reports, row => row.operationalData?.quantity);
    const perDay = new Map();
    reports.forEach(row => perDay.set(day(row.createdAt), (perDay.get(day(row.createdAt)) || 0) + (Number(row.operationalData?.quantity) || 0)));
    kpis = [['Registros', reports.length], ['Aves muertas', formatNumber(dead)],
      ['Promedio por día con registro', formatNumber(perDay.size ? dead / perDay.size : 0, 1)],
      ['Máximo en un día', formatNumber(Math.max(0, ...perDay.values()))], ['Galpones afectados', distinct(reports, row => row.shedId)],
      ['Días con mortalidad', perDay.size], ['Novedades del periodo', metricsRows.filter(row => row.type === 'Novedad').length]];
    tables.push({
      columns: ['Fecha y hora', 'Granja', 'Galpón', 'Aves', 'Responsable', 'Observaciones'],
      rows: reports.map(row => [when(row.createdAt), row.farmName, row.shedName, row.operationalData?.quantity ?? '—',
        `${row.reporter} (${row.role})`, row.notes || '—']),
      columnStyles: { 0: { cellWidth: 30 }, 3: { cellWidth: 16, halign: 'right' }, 5: { cellWidth: 100 } }
    });
  } else if (category === 'alimento') {
    const summary = FarmAnalytics.summarizeFeed(movements);
    const days = new Set(movements.map(row => day(row.created_at))).size;
    kpis = [['Registros', movements.length], ['Consumo (kg)', formatNumber(summary.kg)],
      ['Bultos de 40 kg', formatNumber(summary.bags, 1)], ['Promedio kg por día', formatNumber(days ? summary.kg / days : 0, 1)],
      ['Galpones', distinct(movements, row => row.shed_id)], ['Productos', distinct(movements, row => row.item_id)], ['Días con consumo', days]];
    tables.push({
      columns: ['Fecha y hora', 'Granja', 'Galpón', 'Insumo', 'Cantidad', 'Unidad', 'Bultos 40 kg', 'Observaciones'],
      rows: movements.map(row => [when(row.created_at), row.farmName, row.shedName, row.itemName,
        formatNumber(row.quantity), row.unit, toBags(row.quantity, row.unit), row.notes || '—']),
      columnStyles: { 0: { cellWidth: 30 }, 4: { halign: 'right' }, 6: { halign: 'right' }, 7: { cellWidth: 75 } }
    });
  } else if (category === 'inventario') {
    const count = type => movements.filter(row => row.movement_type === type).length;
    kpis = [['Movimientos', movements.length], ['Entradas', count('ENTRADA_BODEGA')], ['Consumos', count('CONSUMO_GALPON')],
      ['Traslados', count('TRASLADO_GALPON')], ['Pérdidas o daños', count('PERDIDA_DANO')],
      ['Devoluciones de lonas', count('DEVOLUCION_LONAS')], ['Productos', distinct(movements, row => row.item_id)]];
    tables.push({
      columns: ['Fecha y hora', 'Granja', 'Ubicación', 'Insumo', 'Movimiento', 'Cantidad', 'Unidad', 'Observaciones'],
      rows: movements.map(row => [when(row.created_at), row.farmName, row.shedName, row.itemName,
        MOVEMENT_LABELS[row.movement_type] || row.movement_type, formatNumber(row.quantity), row.unit, row.notes || '—']),
      columnStyles: { 0: { cellWidth: 30 }, 5: { halign: 'right' }, 7: { cellWidth: 70 } }
    });
  } else if (category === 'ciclos') {
    const summary = feed(events);
    const total = type => sum(events.filter(row => row.event_type === type), row => row.quantity);
    kpis = [['Eventos', events.length], ['Lotes', distinct(events, row => row.cycle_id)], ['Alimento (kg)', formatNumber(summary.kg)],
      ['Aves muertas', formatNumber(total('MORTALITY'))], ['Descartes', formatNumber(total('DISCARD'))],
      ['Aves despachadas', formatNumber(total('EXIT'))], ['Galpones', distinct(events, row => row.shed_id)]];
    tables.push({
      columns: ['Fecha y hora', 'Granja', 'Galpón', 'Lote', 'Línea genética', 'Evento', 'Cantidad', 'Unidad'],
      rows: events.map(row => [when(row.occurred_at), row.farmName, row.shedName, row.cycleName,
        { ROSS_308: 'Ross 308', COBB_500: 'Cobb 500' }[row.breedCode] || 'Otra',
        FLOCK_EVENT_LABELS[row.event_type] || row.event_type, formatNumber(row.quantity), row.unit]),
      columnStyles: { 6: { halign: 'right' } }
    });
  } else if (category === 'bitacora') {
    const novelties = reports.filter(row => row.type === 'Novedad').length;
    const days = new Set(reports.map(row => day(row.createdAt))).size;
    kpis = [['Registros', reports.length], ['Novedades', novelties], ['Operativos', reports.length - novelties],
      ['Galpones con actividad', distinct(reports, row => row.shedId)], ['Días con registros', days],
      ['Promedio por día', formatNumber(days ? reports.length / days : 0, 1)], ['Personas que reportaron', distinct(reports, row => row.reporter)]];
    tables.push({
      columns: ['Fecha y hora', 'Granja', 'Galpón', 'Acción', 'Tipo', 'Responsable', 'Observaciones'],
      rows: reports.map(row => [when(row.createdAt), row.farmName, row.shedName, row.action, row.type,
        `${row.reporter} (${row.role})`, row.notes || '—']),
      columnStyles: { 0: { cellWidth: 30 }, 6: { cellWidth: 80 } }
    });
  } else {
    const summary = feed(metricsFlockRows);
    kpis = [['Reportes', metricsRows.length], ['Novedades', metricsRows.filter(row => row.type === 'Novedad').length],
      ['Aves muertas', formatNumber(flockDead)], ['Alimento (kg)', formatNumber(summary.kg)], ['Bultos de 40 kg', formatNumber(summary.bags, 1)],
      ['Movimientos de insumos', metricsInventoryRows.length], ['Eventos de lote', metricsFlockRows.length]];
    tables.push({
      title: 'Bitácora',
      columns: ['Fecha y hora', 'Granja', 'Galpón', 'Acción', 'Responsable', 'Observaciones'],
      rows: reports.map(row => [when(row.createdAt), row.farmName, row.shedName, row.action, row.reporter, row.notes || '—']),
      columnStyles: { 0: { cellWidth: 30 }, 5: { cellWidth: 95 } }
    });
    if (movements.length) {
      tables.push({
        title: 'Movimientos de inventario',
        columns: ['Fecha y hora', 'Granja', 'Ubicación', 'Insumo', 'Movimiento', 'Cantidad', 'Unidad'],
        rows: movements.map(row => [when(row.created_at), row.farmName, row.shedName, row.itemName,
          MOVEMENT_LABELS[row.movement_type] || row.movement_type, formatNumber(row.quantity), row.unit]),
        columnStyles: { 0: { cellWidth: 30 }, 5: { halign: 'right' } }
      });
    }
    if (events.length) {
      tables.push({
        title: 'Salidas de aves',
        columns: ['Fecha y hora', 'Granja', 'Galpón', 'Lote', 'Aves'],
        rows: events.map(row => [when(row.occurred_at), row.farmName, row.shedName, row.cycleName, formatNumber(row.quantity)]),
        columnStyles: { 4: { halign: 'right' } }
      });
    }
  }
  return { title: REPORT_CATEGORY_TITLES[category] || REPORT_CATEGORY_TITLES.all, kpis, tables };
}

async function downloadMetricsExcel() {
  const { category, rows } = getMetricsExportRows();
  if (!rows.length) {
    showToast('No hay datos para exportar con estos filtros.', 'alert');
    return;
  }
  const period = getMetricsPeriod();
  const { title, kpis } = getMetricsPdfModel(category);
  const header = getMetricsHeaderBlock();
  try {
    await MackReports.excel({
      filename: `mack-control-${category}-${period.value}.xlsx`,
      sheets: [{
        name: category === 'all' ? 'Reporte general' : title.replace('Reporte de ', '').replace(/^./, letter => letter.toUpperCase()),
        frozenColumns: 4,
        columns: [
          { header: 'Tipo', width: 12.63 }, { header: 'Avícola', width: 18.38 }, { header: 'Granja', width: 18.38 },
          { header: 'Galpón', width: 14 }, { header: 'Acción / Movimiento', width: 51.38 },
          { header: 'Cantidad', width: 10.5 }, { header: 'Unidad', width: 9.5 }, { header: 'Observaciones', width: 44.88, wrap: true },
          { header: 'Usuario', width: 33.25 }, { header: 'Fecha y hora', width: 18, numFmt: 'dd/mm/yyyy hh:mm' }
        ],
        rows
      }, {
        name: 'Resumen',
        columns: [{ header: 'Indicador', width: 34 }, { header: 'Valor', width: 48 }],
        rows: [
          ['Reporte', title],
          ['Desde', period.start.toLocaleDateString('es-CO')],
          ['Hasta', period.end.toLocaleDateString('es-CO')],
          ...header.headers.map((label, index) => [label, header.values[index]]),
          ...kpis.map(([label, value]) => [label, value])
        ]
      }]
    });
    showToast('Reporte de Excel descargado.');
  } catch (error) {
    showToast(error.message, 'alert');
  }
}

async function downloadMetricsPdf() {
  const { category, rows } = getMetricsExportRows();
  if (!rows.length) {
    showToast('No hay datos para exportar con estos filtros.', 'alert');
    return;
  }
  const period = getMetricsPeriod();
  const model = getMetricsPdfModel(category);
  try {
    await MackReports.pdf({
      title: model.title,
      filename: `mack-control-${category}-${period.value}.pdf`,
      info: [
        getMetricsHeaderBlock(),
        {
          headers: ['Desde', 'Hasta', 'Fecha de generación', 'ID de usuario'],
          values: [period.start.toLocaleDateString('es-CO'), period.end.toLocaleDateString('es-CO'),
            formatReportTime(new Date().toISOString()), String(currentUser.id).slice(0, 8).toUpperCase()],
          widths: [22, 18, 28, 32]
        },
        { headers: model.kpis.map(([label]) => label), values: model.kpis.map(([, value]) => String(value)) }
      ],
      tables: model.tables
    });
    showToast('Reporte PDF descargado.');
  } catch (error) {
    showToast(error.message, 'alert');
  }
}

function getSelectedAdminFarmId() {
  return document.getElementById('admin-farm-select')?.value || currentUser?.farmId || null;
}

let swipeStartX = 0;

function beginUserSwipe(event) {
  swipeStartX = event.changedTouches[0].screenX;
}

function finishUserSwipe(event, userId) {
  const deltaX = event.changedTouches[0].screenX - swipeStartX;
  const card = document.querySelector(`[data-user-id="${CSS.escape(userId)}"]`);
  if (!card) return;
  if (deltaX > 55) card.classList.add('swipe-actions-open');
  if (deltaX < -55) card.classList.remove('swipe-actions-open');
}

function toggleUserActions(userId) {
  document.querySelector(`[data-user-id="${CSS.escape(userId)}"]`)?.classList.toggle('swipe-actions-open');
}

async function removeFarmMember(userId, targetFarmId = getSelectedAdminFarmId()) {
  const farmId = targetFarmId;
  if (!farmId || userId === currentUser.id) {
    showToast('No puedes quitar tu propio acceso desde aquí.', 'alert');
    return;
  }
  if (!window.confirm('¿Quitar este perfil de la granja? La cuenta conservará acceso a otras granjas asignadas.')) return;
  const { data, error } = await supabaseClient.from('farm_members').delete()
    .eq('farm_id', farmId)
    .eq('user_id', userId)
    .select('user_id').maybeSingle();
  if (error) {
    showToast(`No se pudo quitar el perfil: ${error.message}`, 'alert');
    return;
  }
  // Si las reglas bloquean el borrado no hay error, solo ninguna fila afectada.
  if (!data) {
    showToast('Solo el administrador de la organización puede quitar a un administrador de granja.', 'alert');
    return;
  }
  db.users = db.users.filter(user => !(user.id === userId && user.farmId === farmId));
  renderAdminPanel();
  renderProfileView();
  showToast('Perfil quitado de esta granja');
}

function editUserProfile(userId, targetFarmId = getSelectedAdminFarmId()) {
  const farmId = targetFarmId;
  const user = db.users.find(item => item.id === userId && item.farmId === farmId);
  const farm = db.farms.find(item => item.id === farmId);
  if (!user || !farm) {
    showToast('No se encontró el perfil seleccionado.', 'alert');
    return;
  }

  document.getElementById('edit-user-id').value = user.id;
  document.getElementById('edit-user-farm-id').value = farmId;
  document.getElementById('edit-user-name').value = user.name;
  document.getElementById('edit-user-last').value = user.lastName;
  document.getElementById('edit-user-email').value = user.email;
  const selectedRole = user.role === 'granja_admin' ? 'farm_admin' : user.role;
  const roleOptions = ALL_ROLES.map(role => {
    const enabled = farm.enabledRoles[role.id] && getEnabledRoles(farm.plan)[role.id];
    return `<option value="${escapeHtml(role.id)}" ${selectedRole === role.id ? 'selected' : ''} ${enabled || selectedRole === role.id ? '' : 'disabled'}>${escapeHtml(role.label)}${enabled ? '' : ' · 🔒 Disponible con otro plan'}</option>`;
  });
  if (currentUser.role === 'super_admin' || currentUser.role === 'organization_admin' || selectedRole === 'farm_admin') {
    const adminCount = db.users.filter(item => item.farmId === farmId && item.role === 'granja_admin').length;
    const adminAvailable = (currentUser.role === 'super_admin' || currentUser.role === 'organization_admin') &&
      (adminCount < 3 || selectedRole === 'farm_admin');
    roleOptions.unshift(`<option value="farm_admin" ${selectedRole === 'farm_admin' ? 'selected' : ''} ${adminAvailable ? '' : 'disabled'}>Administrador de Granja${adminAvailable ? '' : ' · 🔒 Límite alcanzado'}</option>`);
  }
  document.getElementById('edit-user-role').innerHTML = roleOptions.join('');
  const canEditInventoryPermission = canManageOrganization(farm.organizationId);
  document.getElementById('edit-user-inventory-permission').classList.toggle('hidden', !canEditInventoryPermission);
  document.getElementById('edit-user-can-manage-inventory').checked = user.canManageInventory === true;
  const customRoleSelect = document.getElementById('edit-user-custom-role');
  customRoleSelect.innerHTML = db.customRoles
    .filter(role => role.organizationId === farm.organizationId)
    .map(role => `<option value="${escapeHtml(role.id)}" ${role.id === user.customRoleId ? 'selected' : ''}>${escapeHtml(role.name)}</option>`)
    .join('');
  document.getElementById('edit-user-custom-role-section').classList.toggle('hidden', selectedRole !== 'personalizado');
  openModal('modal-edit-user');
}

function toggleEditCustomRole() {
  const isCustomRole = document.getElementById('edit-user-role').value === 'personalizado';
  document.getElementById('edit-user-custom-role-section').classList.toggle('hidden', !isCustomRole);
}

async function saveUserProfile(event) {
  event.preventDefault();
  const farmId = document.getElementById('edit-user-farm-id').value;
  const userId = document.getElementById('edit-user-id').value;
  const fullName = `${document.getElementById('edit-user-name').value.trim()} ${document.getElementById('edit-user-last').value.trim()}`.trim();
  const email = document.getElementById('edit-user-email').value.trim();
  const role = document.getElementById('edit-user-role').value;
  const farm = db.farms.find(item => item.id === farmId);
  const canEditInventoryPermission = Boolean(farm && canManageOrganization(farm.organizationId));
  const customRoleId = role === 'personalizado'
    ? document.getElementById('edit-user-custom-role').value
    : null;
  const { data, error } = await supabaseClient.functions.invoke('manage-farm-member', {
    body: {
      farmId,
      userId,
      fullName,
      email,
      role,
      customRoleId,
      ...(canEditInventoryPermission
        ? { canManageInventory: document.getElementById('edit-user-can-manage-inventory').checked }
        : {})
    }
  });
  if (error || data?.error) {
    showToast(`No se pudo actualizar el perfil: ${data?.error || error.message}`, 'alert');
    return;
  }

  db.users = db.users.map(user => user.id === userId && user.farmId === farmId
    ? {
      ...user,
      name: document.getElementById('edit-user-name').value.trim(),
      lastName: document.getElementById('edit-user-last').value.trim(),
      email,
      role: role === 'farm_admin' ? 'granja_admin' : role,
      customRoleId,
      customRoleName: db.customRoles.find(item => item.id === customRoleId)?.name || '',
      canManageInventory: canEditInventoryPermission
        ? document.getElementById('edit-user-can-manage-inventory').checked
        : user.canManageInventory
    }
    : user);
  closeModal('modal-edit-user');
  renderAdminPanel();
  renderProfileView();
  showToast('Perfil actualizado');
}

async function saveFarmQuota() {
  if (currentUser?.role !== 'super_admin') {
    showToast('Solo SuperAdmin puede cambiar el cupo de granjas pagadas.', 'alert');
    return;
  }
  const organizationId = document.getElementById('admin-organization-select').value;
  const organization = db.organizations.find(item => item.id === organizationId);
  const quota = Number(document.getElementById('admin-farm-quota').value);
  if (!organization || !Number.isInteger(quota) || quota < 1 || quota > 500) {
    showToast('El cupo debe ser un número entero entre 1 y 500.', 'alert');
    return;
  }
  const activeFarms = db.farms.filter(farm =>
    farm.organizationId === organizationId && isActiveFarm(farm)
  ).length;
  if (quota < activeFarms) {
    showToast(`El cupo no puede ser menor que las ${activeFarms} granjas activas actuales.`, 'alert');
    return;
  }
  const { error } = await supabaseClient.from('organizations')
    .update({ max_farms: quota }).eq('id', organizationId);
  if (error) {
    showToast(`No se pudo guardar el cupo: ${error.message}`, 'alert');
    return;
  }
  organization.maxFarms = quota;
  renderAdminPanel();
  renderFarmCards();
  showToast(`Cupo actualizado a ${quota} granjas.`);
}

async function toggleRoleSwitch(farmId, roleId, enabled) {
  const farm = db.farms.find(item => item.id === farmId);
  if (!isActiveFarm(farm) || !getEnabledRoles(farm.plan)[roleId]) return;
  const enabledRoles = { ...farm.enabledRoles, [roleId]: enabled };
  const { error } = await supabaseClient.from('farms').update({ enabled_roles: enabledRoles }).eq('id', farmId);
  if (error) {
    showToast(`No se pudo actualizar el rol: ${error.message}`, 'alert');
    renderAdminPanel();
    return;
  }
  farm.enabledRoles = enabledRoles;
  showToast(`Rol ${getRoleLabel(roleId)} ${enabled ? 'activado' : 'desactivado'}`);
}

async function applyPlan(plan) {
  if (currentUser?.role !== 'super_admin') {
    showToast('Solo SuperAdmin puede cambiar el plan contratado.', 'alert');
    return;
  }
  const farmId = currentUser.role === 'super_admin'
    ? document.getElementById('admin-farm-select').value
    : currentUser.farmId;
  const farm = db.farms.find(f => f.id === farmId);
  if (!isActiveFarm(farm)) {
    showToast('Primero selecciona una granja de la avícola.', 'alert');
    return;
  }
  const planTier = { vigia: 'starter', operativo: 'operational', integral: 'integral' }[plan];
  const enabledRoles = getEnabledRoles(planTier);
  const { error } = await supabaseClient.from('farms')
    .update({ plan_tier: planTier, enabled_roles: enabledRoles })
    .eq('id', farmId);
  if (error) {
    showToast(`No se pudo actualizar el plan: ${error.message}`, 'alert');
    return;
  }
  farm.plan = planTier;
  farm.enabledRoles = enabledRoles;
  renderAdminPanel();
  showToast(`Plan ${plan.toUpperCase()} aplicado`);
}

function getAssignableFarms(organizationId) {
  const farmsInOrganization = db.farms.filter(farm =>
    farm.organizationId === organizationId && isActiveFarm(farm)
  );
  if (currentUser.role === 'super_admin' ||
    (currentUser.organizationMemberships || []).some(item =>
      item.organizationId === organizationId && item.role === 'organization_admin'
    )) {
    return farmsInOrganization;
  }
  const manageableIds = new Set((currentUser.memberships || [])
    .filter(membership => membership.role === 'farm_admin')
    .map(membership => membership.farmId));
  return farmsInOrganization.filter(farm => manageableIds.has(farm.id));
}

function openNewUserModal(mode = 'farm-member', targetUserId = '') {
  const selectedFarm = db.farms.find(farm =>
    farm.id === getSelectedAdminFarmId() && isActiveFarm(farm)
  );
  const organizationId = currentOrganizationDetailId ||
    db.farms.find(farm => farm.id === currentFarmDetailId)?.organizationId ||
    selectedFarm?.organizationId ||
    db.farms.find(farm => farm.id === currentUser.farmId)?.organizationId;
  if (!organizationId) {
    showToast('Abre primero el perfil de una avícola para crear usuarios.', 'alert');
    return;
  }
  if (!hasActiveOrganizationScope(organizationId)) {
    showToast('Esta avícola está archivada y no admite nuevos usuarios.', 'alert');
    return;
  }
  if (mode === 'organization-admin' && currentUser.role !== 'super_admin') {
    showToast('Solo SuperAdmin puede crear administradores de avícola.', 'alert');
    return;
  }
  const organization = db.organizations.find(item => item.id === organizationId);
  const targetUser = mode === 'add-access'
    ? db.users.find(item => item.id === targetUserId)
    : null;
  const existingFarmIds = new Set(targetUser
    ? db.users.filter(item =>
      item.id === targetUserId &&
      db.farms.find(farm => farm.id === item.farmId)?.organizationId === organizationId
    ).map(item => item.farmId)
    : []);
  const assignableFarms = getAssignableFarms(organizationId)
    .filter(farm => !existingFarmIds.has(farm.id));
  if (mode === 'add-access' && !targetUser) {
    showToast('No se encontró la cuenta seleccionada.', 'alert');
    return;
  }
  if (mode === 'add-access' && !assignableFarms.length) {
    showToast('Esta cuenta ya tiene acceso a todas las granjas disponibles.', 'alert');
    return;
  }
  if (mode !== 'organization-admin' && !assignableFarms.length) {
    showToast('No tienes granjas administradas disponibles para asignar.', 'alert');
    return;
  }

  document.getElementById('new-user-organization-id').value = organizationId;
  document.getElementById('new-user-mode').value = mode;
  document.getElementById('new-user-target-id').value = targetUserId;
  document.getElementById('new-user-name').value = targetUser?.name || '';
  document.getElementById('new-user-last').value = targetUser?.lastName || '';
  document.getElementById('new-user-email').value = targetUser?.email || '';
  document.getElementById('new-user-name').readOnly = mode === 'add-access';
  document.getElementById('new-user-last').readOnly = mode === 'add-access';
  document.getElementById('new-user-email').readOnly = mode === 'add-access';
  document.getElementById('new-user-can-manage-inventory').checked = false;
  document.getElementById('new-user-inventory-permission').classList.toggle(
    'hidden',
    mode === 'organization-admin' || !canManageOrganization(organizationId)
  );
  document.getElementById('new-user-title').textContent = mode === 'organization-admin'
    ? `Crear administrador · ${organization?.name || 'Avícola'}`
    : mode === 'add-access' ? 'Agregar acceso a una granja' : 'Crear perfil de usuario';
  document.getElementById('new-user-role-section').classList.toggle('hidden', mode === 'organization-admin');
  document.getElementById('new-user-farm-assignments').classList.toggle('hidden', mode === 'organization-admin');
  document.getElementById('new-user-invitation-note').textContent = mode === 'organization-admin'
    ? 'Se enviará una invitación. El administrador tendrá acceso a las granjas de esta avícola.'
    : mode === 'add-access'
      ? 'La cuenta conservará su contraseña actual. Selecciona la nueva granja y el rol que tendrá allí.'
      : 'Se enviará una invitación para que la persona cree su contraseña. Puedes asignarla a varias granjas y limitar sus galpones.';

  const selectedFarmId = currentFarmDetailId || selectedFarm?.id || currentUser.farmId;
  document.getElementById('new-user-farm-assignments').innerHTML = assignableFarms.map(farm => {
    const assignedSheds = db.sheds.filter(shed => shed.farmId === farm.id && isActiveShed(shed));
    const checked = farm.id === selectedFarmId || assignableFarms.length === 1;
    return `
      <fieldset class="rounded-xl border border-white/10 bg-white/5 p-3 space-y-3">
        <label class="flex items-center gap-2 text-sm font-semibold text-white">
          <input type="checkbox" class="new-user-farm-checkbox accent-blue-500" value="${escapeHtml(farm.id)}"
            ${checked ? 'checked' : ''} onchange="updateNewUserRoleControls()" />
          ${escapeHtml(farm.name)}
        </label>
        <div class="new-user-farm-scope ${checked ? '' : 'hidden'}" data-farm-id="${escapeHtml(farm.id)}">
          <label class="flex items-center gap-2 text-xs text-slate-300">
            <input type="checkbox" class="new-user-all-sheds accent-blue-500" checked
              onchange="toggleNewUserShedScope('${escapeHtml(farm.id)}', this.checked)" />
            Permitir acceso a todos los galpones
          </label>
          <div class="new-user-sheds mt-2 grid sm:grid-cols-2 gap-2 ${assignedSheds.length ? '' : 'hidden'}">
            ${assignedSheds.map(shed => `
              <label class="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" class="new-user-shed-checkbox accent-blue-500" value="${escapeHtml(shed.id)}"
                  data-farm-id="${escapeHtml(farm.id)}" disabled />
                ${escapeHtml(shed.name)}
              </label>
            `).join('')}
            ${assignedSheds.length ? '' : '<span class="text-[11px] text-slate-500">Aún no hay galpones en esta granja.</span>'}
          </div>
        </div>
      </fieldset>
    `;
  }).join('');

  const select = document.getElementById('new-user-role');
  const roleOptions = ALL_ROLES.map(role =>
    `<option value="${escapeHtml(role.id)}">${escapeHtml(role.label)}</option>`
  );
  if (currentUser.role === 'super_admin' || currentUser.role === 'organization_admin') {
    roleOptions.unshift('<option value="farm_admin">Administrador de Granja</option>');
  }
  select.innerHTML = roleOptions.join('');
  select.value = 'vigilante';
  const customRoleSelect = document.getElementById('new-user-custom-role');
  customRoleSelect.innerHTML = db.customRoles
    .filter(role => role.organizationId === organizationId)
    .map(role => `<option value="${escapeHtml(role.id)}">${escapeHtml(role.name)}</option>`)
    .join('');
  document.getElementById('new-user-submit').textContent = mode === 'organization-admin'
    ? 'Enviar invitación'
    : mode === 'add-access' ? 'Agregar acceso' : 'Crear usuario';
  updateNewUserRoleControls();
  openModal('modal-new-user');
}

function toggleNewUserShedScope(farmId, allSheds) {
  document.querySelectorAll(`.new-user-shed-checkbox[data-farm-id="${CSS.escape(farmId)}"]`)
    .forEach(input => {
      input.disabled = allSheds;
      input.checked = false;
    });
}

function updateNewUserRoleControls() {
  const roleSelect = document.getElementById('new-user-role');
  if (!roleSelect) return;
  const selectedFarmIds = [...document.querySelectorAll('.new-user-farm-checkbox:checked')]
    .map(input => input.value);
  [...roleSelect.options].forEach(option => {
    const isFarmAdminRole = option.value === 'farm_admin';
    const supported = isFarmAdminRole || selectedFarmIds.length > 0 && selectedFarmIds.every(farmId => {
      const farm = db.farms.find(item => item.id === farmId);
      return farm?.enabledRoles[option.value] && getEnabledRoles(farm.plan)[option.value];
    });
    option.disabled = !supported;
  });
  if (!roleSelect.value || roleSelect.selectedOptions[0]?.disabled) {
    const supportedOperationalRole = [...roleSelect.options]
      .find(option => !option.disabled && option.value !== 'farm_admin');
    roleSelect.value = supportedOperationalRole?.value || '';
  }
  const role = roleSelect.value;
  document.getElementById('new-user-custom-role-section')
    .classList.toggle('hidden', role !== 'personalizado');
  document.querySelectorAll('.new-user-farm-checkbox').forEach(input => {
    const scope = document.querySelector(`.new-user-farm-scope[data-farm-id="${CSS.escape(input.value)}"]`);
    if (scope) scope.classList.toggle('hidden', !input.checked);
  });
  document.getElementById('new-user-submit').disabled =
    document.getElementById('new-user-mode').value !== 'organization-admin' &&
    selectedFarmIds.length === 0;
}

function getCustomRoleCapabilities() {
  const roleId = 'vigilante';
  return ROLE_ACTIONS[roleId].map((action, index) => ({
      id: `${roleId}.${index}`,
      label: action.label,
      roleLabel: ALL_ROLES.find(role => role.id === roleId)?.label || roleId
    }));
}

function openCustomRoleModal() {
  const organizationId = currentOrganizationDetailId;
  if (!organizationId || (currentUser.role !== 'super_admin' &&
    !(currentUser.organizationMemberships || []).some(item =>
      item.organizationId === organizationId && item.role === 'organization_admin'
    ))) {
    showToast('Solo los administradores de la avícola pueden crear roles.', 'alert');
    return;
  }
  document.getElementById('custom-role-capabilities').innerHTML = getCustomRoleCapabilities().map(capability => `
    <label class="flex items-start gap-2 rounded-lg border border-white/10 bg-white/5 p-2.5 text-xs text-slate-200">
      <input type="checkbox" class="custom-role-capability mt-0.5 accent-blue-500" value="${escapeHtml(capability.id)}" />
      <span><span class="block font-semibold text-white">${escapeHtml(capability.label)}</span>
        <span class="text-[10px] text-slate-400">${escapeHtml(capability.roleLabel)}</span></span>
    </label>
  `).join('');
  document.getElementById('custom-role-name').value = '';
  openModal('modal-custom-role');
}

async function createCustomRole(event) {
  event.preventDefault();
  const organizationId = currentOrganizationDetailId;
  const name = document.getElementById('custom-role-name').value.trim();
  const capabilities = [...document.querySelectorAll('.custom-role-capability:checked')]
    .map(input => input.value);
  if (!capabilities.length) {
    showToast('Selecciona al menos una acción operativa para este rol.', 'alert');
    return;
  }
  const { data, error } = await supabaseClient.from('custom_roles').insert({
    organization_id: organizationId,
    name,
    capabilities,
    created_by: currentUser.id
  }).select('id, organization_id, name, capabilities').single();
  if (error) {
    showToast(`No se pudo crear el rol: ${error.message}`, 'alert');
    return;
  }
  db.customRoles.push({
    id: data.id,
    organizationId: data.organization_id,
    name: data.name,
    capabilities: data.capabilities || []
  });
  closeModal('modal-custom-role');
  showToast(`Rol "${data.name}" creado`);
}

async function createUser(e) {
  e.preventDefault();
  const form = e.currentTarget;
  const submit = document.getElementById('new-user-submit');
  const defaultLabel = submit.textContent;
  const organizationId = document.getElementById('new-user-organization-id').value;
  const mode = document.getElementById('new-user-mode').value;
  const existingUserId = document.getElementById('new-user-target-id').value;
  const fullName = `${document.getElementById('new-user-name').value.trim()} ${document.getElementById('new-user-last').value.trim()}`.trim();
  if (!hasActiveOrganizationScope(organizationId)) {
    showToast('Esta avícola está archivada; no se pueden crear usuarios nuevos.', 'alert');
    return;
  }
  const role = mode === 'organization-admin'
    ? 'organization_admin'
    : document.getElementById('new-user-role').value;
  const newAssignments = mode === 'organization-admin' ? [] :
    [...document.querySelectorAll('.new-user-farm-checkbox:checked')].map(input => {
      const farmId = input.value;
      const scope = document.querySelector(`.new-user-farm-scope[data-farm-id="${CSS.escape(farmId)}"]`);
      const allSheds = scope.querySelector('.new-user-all-sheds').checked;
      return {
        farmId,
        allSheds,
        shedIds: allSheds ? [] : [...scope.querySelectorAll('.new-user-shed-checkbox:checked')]
          .map(shed => shed.value)
      };
    });
  const assignments = newAssignments;
  if (mode !== 'organization-admin' && (!assignments.length || assignments.some(assignment => {
    const farm = db.farms.find(item => item.id === assignment.farmId);
    return !isActiveFarm(farm) || assignment.shedIds.some(shedId => {
      const shed = db.sheds.find(item => item.id === shedId);
      return !isActiveShed(shed) || shed.farmId !== assignment.farmId;
    });
  }))) {
    showToast('Actualiza las asignaciones: solo puedes invitar usuarios a granjas y galpones activos.', 'alert');
    return;
  }
  submit.disabled = true;
  submit.textContent = mode === 'organization-admin' ? 'Enviando invitación…' : 'Creando usuario…';
  showAppLoading('Enviando invitación de forma segura…');
  try {
    const { data, error } = await supabaseClient.functions.invoke('invite-farm-member', {
      body: {
        organizationId,
        existingUserId: existingUserId || null,
        fullName,
        email: document.getElementById('new-user-email').value.trim(),
        role,
        customRoleId: role === 'personalizado'
          ? document.getElementById('new-user-custom-role').value
          : null,
        canManageInventory: document.getElementById('new-user-can-manage-inventory').checked,
        assignments: assignments.map(assignment => ({
          ...assignment,
          role,
          canManageInventory: document.getElementById('new-user-can-manage-inventory').checked,
          customRoleId: role === 'personalizado'
            ? document.getElementById('new-user-custom-role').value
            : null
        }))
      }
    });
    if (error || data?.error) {
      showToast(`No se pudo enviar la invitación: ${data?.error || error.message}. Verifica que la función segura esté desplegada y el SMTP configurado.`, 'alert');
      return;
    }
    if (role === 'organization_admin') {
      db.organizationMembers.push({
        organizationId,
        userId: data.userId,
        role: 'organization_admin',
        name: fullName,
        email: data.email
      });
      openOrganizationProfile(organizationId);
    } else {
      const person = formatPersonName(fullName);
      const customRoleId = role === 'personalizado' ? document.getElementById('new-user-custom-role').value : null;
      const customRole = db.customRoles.find(item => item.id === customRoleId);
      assignments.forEach(assignment => {
        db.users.push({
          id: data.userId,
          farmId: assignment.farmId,
          name: person.name,
          lastName: person.lastName,
          email: data.email,
          role: role === 'farm_admin' ? 'granja_admin' : role,
          customRoleId,
          customRoleName: customRole?.name || '',
          allSheds: assignment.allSheds || role === 'farm_admin',
          canManageInventory: document.getElementById('new-user-can-manage-inventory').checked,
          shedIds: assignment.shedIds
        });
        assignment.shedIds.forEach(shedId => db.farmMemberSheds.push({
          farmId: assignment.farmId,
          userId: data.userId,
          shedId
        }));
      });
      renderAdminPanel();
    }
    closeModal('modal-new-user');
    showToast(mode === 'add-access'
      ? `Acceso agregado para ${data.email}.`
      : `Invitación enviada a ${data.email}`);
  } finally {
    submit.disabled = false;
    submit.textContent = defaultLabel;
    hideAppLoading();
    form.querySelectorAll('input, select, button').forEach(control => {
      if (control !== submit) control.disabled = false;
    });
    updateNewUserRoleControls();
  }
}

function openNewFarmModal() {
  if (currentUser.role !== 'super_admin' && currentUser.role !== 'organization_admin') {
    showToast('Solo SuperAdmin o el administrador de la avícola puede crear granjas.', 'alert');
    return;
  }
  if (!currentOrganizationDetailId) {
    showToast('Abre el perfil de una avícola antes de crear una granja.', 'alert');
    return;
  }
  if (!isActiveOrganization(db.organizations.find(item => item.id === currentOrganizationDetailId))) {
    showToast('Esta avícola está archivada y no admite nuevas granjas.', 'alert');
    return;
  }
  document.getElementById('new-farm-org').value = currentOrganizationDetailId;
  openModal('modal-new-farm');
}

async function createOrganization(event) {
  event.preventDefault();
  const name = document.getElementById('new-organization-name').value.trim();
  const spreadsheetId = document.getElementById('new-organization-spreadsheet').value.trim();
  const baseSlug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'avicola';
  const slug = `${baseSlug}-${Math.random().toString(36).slice(2, 7)}`;
  const { data, error } = await supabaseClient.from('organizations').insert({
    name,
    slug,
    spreadsheet_id: spreadsheetId || null
  }).select('id, name, slug, spreadsheet_id').single();
  if (error) {
    showToast(`No se pudo crear el perfil Avícola: ${error.message}`, 'alert');
    return;
  }
  db.organizations.push({ ...data, spreadsheetId: data.spreadsheet_id, maxFarms: 1 });
  closeModal('modal-new-organization');
  document.getElementById('new-organization-name').value = '';
  document.getElementById('new-organization-spreadsheet').value = '';
  renderOrganizationCards();
  openOrganizationProfile(data.id);
  showToast('Perfil Avícola creado');
}

async function createFarm(e) {
  e.preventDefault();
  const organizationId = document.getElementById('new-farm-org').value;
  const organization = db.organizations.find(item => item.id === organizationId);
  if (!isActiveOrganization(organization)) {
    showToast('Selecciona una avícola activa para crear la granja.', 'alert');
    return;
  }
  if (!db.featureMigrationStatus.quota) {
    showToast('No se puede validar el cupo pagado. Aplica la migración de suscripciones de Supabase antes de crear granjas.', 'alert');
    return;
  }
  const activeFarmCount = db.farms.filter(farm =>
    farm.organizationId === organizationId && isActiveFarm(farm)
  ).length;
  if (activeFarmCount >= organization.maxFarms) {
    showToast(`La avícola alcanzó el cupo pagado de ${organization.maxFarms} granjas. Solicita ampliar el plan.`, 'alert');
    return;
  }
  const { data, error } = await supabaseClient.from('farms').insert({
    organization_id: organizationId,
    name: document.getElementById('new-farm-name').value.trim(),
    city: document.getElementById('new-farm-city').value.trim(),
    plan_tier: 'starter',
    enabled_roles: getEnabledRoles('starter')
  }).select('id, organization_id, name, city, plan_tier, spreadsheet_tab, enabled_roles').single();
  if (error) {
    showToast(error.message.includes('FARM_QUOTA_EXCEEDED')
      ? 'La avícola alcanzó el cupo de granjas pagadas. Solicita ampliar el plan.'
      : `No se pudo crear la granja: ${error.message}`, 'alert');
    return;
  }
  db.farms.push({
    id: data.id,
    organizationId: data.organization_id,
    name: data.name,
    city: data.city || '',
    spreadsheetTab: data.spreadsheet_tab,
    archivedAt: data.archived_at,
    plan: data.plan_tier,
    enabledRoles: { ...getEnabledRoles(data.plan_tier), ...(data.enabled_roles || {}) }
  });
  closeModal('modal-new-farm');
  document.getElementById('new-farm-name').value = '';
  document.getElementById('new-farm-city').value = '';
  populateFiltersAndSelects();
  renderFarmCards();
  renderAdminPanel();
  showToast('Granja registrada en Supabase. La pestaña de Google Sheets requiere conectar la sincronización.');
}

if (window.lucide) lucide.createIcons();
applyAppTheme(localStorage.getItem('mack-control-theme') || 'negro');
const appMain = document.querySelector('#app-view main');
let pullStartY = null;
appMain?.addEventListener('touchstart', event => {
  if (window.scrollY > 0 || event.touches.length !== 1) {
    pullStartY = null;
    return;
  }
  pullStartY = event.touches[0].clientY;
}, { passive: true });
appMain?.addEventListener('touchmove', event => {
  if (pullStartY !== null && event.touches[0].clientY - pullStartY > 12) event.preventDefault();
}, { passive: false });
appMain?.addEventListener('touchend', event => {
  if (pullStartY === null) return;
  const pullDistance = event.changedTouches[0].clientY - pullStartY;
  pullStartY = null;
  const activeTab = document.querySelector('.tab-btn.active')?.dataset.tab;
  if (pullDistance > 80 && ['logs', 'scan', 'sheds'].includes(activeTab)) refreshWorkspace();
}, { passive: true });
if (supabaseClient) {
  supabaseClient.auth.onAuthStateChange(event => {
    if (event === 'PASSWORD_RECOVERY' || (event === 'SIGNED_IN' && passwordSetupPending)) {
      openModal('modal-password-update');
    }
  });
  restoreAuthSession();
}

// Enlaces antiguos (?login=1) y enlaces de correo vencidos van a la página de acceso.
if (new URLSearchParams(window.location.search).get('login') === '1') {
  window.location.replace('login.html');
} else if (authCallbackParams.get('error_code')) {
  window.location.replace(`login.html${window.location.hash}`);
}

window.addEventListener('online', syncPendingReports);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') syncPendingReports();
});
