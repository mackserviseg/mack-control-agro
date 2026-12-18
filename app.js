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
    { label: 'Suministro de alimento / concentrado', type: 'ok', quick: true, icon: 'package' },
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
  logs: []
};
let currentUser = null;
let pendingReportAction = null;
let deferredInstallPrompt = null;
let compressedReportPhoto = null;
let reportPhotoPreviewUrl = null;
let activeQrScanner = null;
let currentFarmDetailId = null;
let currentOrganizationDetailId = null;
let activeScanActions = [];
let authHelpMode = null;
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
  if (!isActiveFarm(db.farms.find(item => item.id === farmId))) return false;
  if (user.role === 'super_admin' || user.role === 'organization_admin') return true;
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

document.querySelectorAll('#landing-view section:not(:first-of-type), #landing-view footer').forEach(section => {
  section.setAttribute('data-reveal', '');
});

if ('IntersectionObserver' in window) {
  const revealObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12 });
  document.querySelectorAll('#landing-view [data-reveal]').forEach(section => revealObserver.observe(section));
} else {
  document.querySelectorAll('#landing-view [data-reveal]').forEach(section => section.classList.add('is-visible'));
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

function openLoginModal() {
  document.getElementById('login-error').classList.add('hidden');
  hideAuthHelp();
  openModal('modal-login');
}

function showAuthHelp(mode) {
  authHelpMode = mode;
  document.getElementById('auth-help-form').classList.remove('hidden');
  document.getElementById('auth-help-buttons').classList.add('hidden');
  document.getElementById('auth-help-title').textContent = mode === 'activate'
    ? 'Activa tu primer ingreso'
    : 'Recupera tu contraseña';
  document.getElementById('auth-help-description').textContent = mode === 'activate'
    ? 'Te enviaremos un correo para crear la contraseña y activar tu cuenta.'
    : 'Te enviaremos un enlace seguro para crear una contraseña nueva. No necesitas recordar la anterior.';
  document.getElementById('auth-help-email').value =
    document.getElementById('login-email').value.trim();
  updateAuthHelpButton();
}

function hideAuthHelp() {
  authHelpMode = null;
  document.getElementById('auth-help-form')?.classList.add('hidden');
  document.getElementById('auth-help-buttons')?.classList.remove('hidden');
}

function updateAuthHelpButton() {
  const email = document.getElementById('auth-help-email');
  const submit = document.getElementById('auth-help-submit');
  if (email && submit) submit.disabled = !email.validity.valid;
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
    archivedAt: organization.archived_at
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
    plan: farm.plan_tier,
    enabledRoles: { ...getEnabledRoles(farm.plan_tier), ...(farm.enabled_roles || {}) }
  }));
  db.sheds = sheds.map(shed => ({
    id: shed.id,
    farmId: shed.farm_id,
    name: shed.name,
    qrToken: shed.qr_token,
    archivedAt: shed.archived_at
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
      shedIds: assignedShedIds
    };
  });

  const userMemberships = memberships.filter(item => item.user_id === authUser.id).map(item => ({
    farmId: item.farm_id,
    role: item.role,
    customRoleId: item.custom_role_id,
    allSheds: item.all_sheds,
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
    customRoleId: currentMembership?.customRoleId || null
  };
}

function setLoginError(message) {
  const error = document.getElementById('login-error');
  error.textContent = message;
  error.classList.remove('hidden');
  const card = document.getElementById('login-card');
  card.classList.remove('shake');
  void card.offsetWidth;
  card.classList.add('shake');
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

async function handleLogin(e) {
  e.preventDefault();
  if (!supabaseClient) {
    setLoginError('No se pudo conectar con el servicio de autenticación. Recarga la página e inténtalo de nuevo.');
    return;
  }
  const email = document.getElementById('login-email').value.trim().toLowerCase();
  const pass = document.getElementById('login-pass').value;
  const submit = e.currentTarget.querySelector('[type="submit"]');
  document.getElementById('login-error').classList.add('hidden');
  submit.disabled = true;
  showAppLoading('Verificando tus datos y preparando tu espacio…');
  try {
    const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password: pass });
    if (error) {
      setLoginError('No fue posible iniciar sesión. Revisa el correo y la contraseña.');
      return;
    }
    const user = await loadAuthenticatedWorkspace(data.user);
    startSession(user);
  } catch (workspaceError) {
    const { error: signOutError } = await supabaseClient.auth.signOut();
    if (signOutError) console.error('Could not clear an incomplete sign-in session:', signOutError);
    const message = workspaceError instanceof Error ? workspaceError.message : 'No se pudo cargar tu perfil.';
    setLoginError(message);
  } finally {
    submit.disabled = false;
    hideAppLoading();
  }
}

function saveNavigationState() {
  if (!currentUser) return;
  sessionStorage.setItem(`mack-control-view:${currentUser.id}`, JSON.stringify({
    tab: document.querySelector('.tab-btn.active')?.dataset.tab || 'logs',
    organizationId: currentOrganizationDetailId,
    farmId: currentFarmDetailId
  }));
}

function startSession(user, { notify = true } = {}) {
  currentUser = user;
  applyAppTheme(localStorage.getItem('mack-control-theme') || 'negro');
  closeModal('modal-login');
  document.getElementById('landing-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
  hideAppLoading();
  document.getElementById('app-user-name').textContent = `${user.name} ${user.lastName}`;
  document.getElementById('app-user-role').textContent = getRoleLabel(user.role, user.customRoleId);

  const isAdmin = isManagementUser(user);
  document.getElementById('nav-tab-admin').classList.toggle('hidden', user.role !== 'super_admin');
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
  const storedState = sessionStorage.getItem(`mack-control-view:${user.id}`);
  if (storedState) {
    try {
      const state = JSON.parse(storedState);
      if (state.organizationId) openOrganizationProfile(state.organizationId);
      if (state.farmId) openFarmSheds(state.farmId);
      switchTab(state.tab || 'logs');
    } catch (error) {
      console.error('Could not restore the previous app view:', error);
      sessionStorage.removeItem(`mack-control-view:${user.id}`);
      switchTab('logs');
    }
  } else {
    switchTab('logs');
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
  currentUser = null;
  if (signedOutUserId) sessionStorage.removeItem(`mack-control-view:${signedOutUserId}`);
  currentOrganizationDetailId = null;
  currentFarmDetailId = null;
  activeScanActions = [];
  db = {
    organizations: [],
    organizationMembers: [],
    customRoles: [],
    farms: [],
    users: [],
    farmMemberSheds: [],
    sheds: [],
    logs: []
  };
  document.getElementById('app-view').classList.add('hidden');
  document.getElementById('landing-view').classList.remove('hidden');
}

async function requestPasswordReset(event) {
  event?.preventDefault();
  if (!supabaseClient) {
    showToast('No se pudo conectar con el servicio de autenticación.', 'alert');
    return;
  }
  const email = document.getElementById('auth-help-email').value.trim().toLowerCase();
  if (!email) {
    document.getElementById('auth-help-email').focus();
    return;
  }
  const submit = document.getElementById('auth-help-submit');
  submit.disabled = true;
  submit.textContent = 'Enviando…';
  try {
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + window.location.pathname
    });
    if (error) {
      showToast(`No se pudo enviar el enlace: ${error.message}`, 'alert');
      return;
    }
    showToast(authHelpMode === 'activate'
      ? 'Revisa tu correo y abre el enlace para crear tu contraseña y activar el acceso.'
      : 'Revisa tu correo y abre el enlace para elegir una contraseña nueva.');
    hideAuthHelp();
  } catch (error) {
    showToast(`No se pudo enviar el enlace: ${error instanceof Error ? error.message : 'Error de conexión.'}`, 'alert');
  } finally {
    submit.disabled = !document.getElementById('auth-help-email').validity.valid;
    submit.textContent = 'Enviar enlace';
  }
}

async function changePassword(e) {
  e.preventDefault();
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
    e.currentTarget.reset();
    closeModal('modal-password-update');
    if (data.user) {
      try {
        startSession(await loadAuthenticatedWorkspace(data.user), { notify: false });
      } catch (workspaceError) {
        const { error: signOutError } = await supabaseClient.auth.signOut();
        if (signOutError) console.error('Could not clear the session after workspace loading failed:', signOutError);
        const message = workspaceError instanceof Error ? workspaceError.message : 'No se pudo cargar tu perfil.';
        closeModal('modal-password-update');
        openModal('modal-login');
        setLoginError(`Contraseña guardada correctamente. Para ingresar, revisa el acceso de tu cuenta: ${message}`);
        return;
      }
    }
    e.currentTarget.reset();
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
  showAppLoading();
  try {
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (!data.session) {
      hideAppLoading();
      return;
    }
    if (passwordSetupPending) {
      closeModal('modal-login');
      openModal('modal-password-update');
      hideAppLoading();
      return;
    }
    startSession(await loadAuthenticatedWorkspace(data.session.user));
  } catch (workspaceError) {
    const { error: signOutError } = await supabaseClient.auth.signOut();
    if (signOutError) console.error('Could not clear an invalid restored session:', signOutError);
    const message = workspaceError instanceof Error ? workspaceError.message : 'No se pudo restaurar la sesión.';
    showToast(message, 'alert');
    hideAppLoading();
  }
}

function switchTab(tab) {
  const isAdmin = isManagementUser();
  if ((tab === 'sheds' && !isAdmin) || (tab === 'admin' && currentUser?.role !== 'super_admin')) tab = 'logs';
  if (tab !== 'scan') stopQrScan();
  ['logs', 'scan', 'sheds', 'admin', 'profile'].forEach(t => {
    document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== tab);
  });
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  saveNavigationState();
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
  const farmUserCards = visibleUsers.map(user => {
    const farm = db.farms.find(item => item.id === user.farmId);
    const canManage = isFarmAdmin(currentUser, user.farmId) && user.id !== currentUser.id;
    const entityId = `profile-${user.id}-${user.farmId}`;
    return `<article class="entity-card rounded-xl glass-panel border border-white/10 p-4 space-y-3"
      data-entity-id="${escapeHtml(entityId)}" ontouchstart="beginEntitySwipe(event)"
      ontouchend="finishEntitySwipe(event, '${escapeHtml(entityId)}')">
      ${canManage ? `<button type="button" class="entity-action-toggle" onclick="toggleEntityActions('${escapeHtml(entityId)}')" aria-label="Acciones de ${escapeHtml(user.name)}"><i data-lucide="ellipsis" class="h-5 w-5"></i></button>` : ''}
        <div>
          <p class="font-semibold text-white">${escapeHtml(`${user.name} ${user.lastName}`.trim() || user.email)}</p>
          <p class="text-xs text-slate-400">${escapeHtml(user.email)}</p>
          <p class="mt-1 text-xs text-blue-300">${escapeHtml(farm?.name || 'Granja')} · ${escapeHtml(getRoleLabel(user.role, user.customRoleId))}</p>
        </div>
      ${canManage ? `<div class="entity-actions flex flex-wrap gap-2">
          <button type="button" onclick="sendMemberRecovery('${escapeHtml(user.email)}')" class="btn-outline rounded-lg px-3 py-2 text-xs">Enviar recuperación</button>
          <button type="button" onclick="editUserProfile('${escapeHtml(user.id)}', '${escapeHtml(user.farmId)}')" class="btn-secondary rounded-lg px-3 py-2 text-xs">Modificar</button>
          <button type="button" onclick="removeFarmMember('${escapeHtml(user.id)}', '${escapeHtml(user.farmId)}')" class="btn-outline rounded-lg px-3 py-2 text-xs text-red-300">Quitar acceso</button>
        </div>` : ''}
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
          <button type="button" onclick="sendMemberRecovery('${escapeHtml(member.email)}')" class="btn-outline rounded-lg px-3 py-2 text-xs">Enviar recuperación</button>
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
  if (!list.length) {
    container.innerHTML = `<div class="p-8 text-center rounded-2xl glass-panel border border-white/10 text-sm text-slate-400">No hay registros para este filtro.</div>`;
    return;
  }

  container.innerHTML = list.map(l => `
    <div class="p-4 rounded-2xl glass-panel border ${l.type === 'alert' ? 'border-ducati/40' : 'border-white/10'} flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div class="space-y-1">
        <div class="flex flex-wrap items-center gap-2">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${l.type === 'alert' ? 'bg-ducati/20 text-red-300' : 'bg-emerald-500/20 text-emerald-300'}">${l.action}</span>
          <span class="text-sm font-bold text-white">${l.shedName}</span>
        </div>
        <p class="text-xs text-slate-300">${l.notes}</p>
        <p class="text-[11px] text-slate-400">${l.userName} (${l.userRole}) • ${l.gps}</p>
      </div>
      <span class="text-[11px] text-slate-400 shrink-0">${l.timestamp}</span>
    </div>
  `).join('');
}

function renderScanActions() {
  const container = document.getElementById('scan-actions-container');
  const selectedShed = db.sheds.find(shed => shed.id === document.getElementById('scan-shed-select').value);
  if (!selectedShed) {
    container.innerHTML = '<p class="sm:col-span-2 text-xs text-slate-400">Escanea un QR o selecciona un galpón para continuar.</p>';
    return;
  }
  const roleKey = (currentUser.role === 'super_admin' ||
    currentUser.role === 'organization_admin' || currentUser.role === 'granja_admin')
    ? 'vigilante'
    : currentUser.role;
  const customRole = roleKey === 'personalizado'
    ? db.customRoles.find(role => role.id === currentUser.customRoleId)
    : null;
  const actions = customRole
    ? customRole.capabilities.map(capability => {
      const [sourceRole, index] = capability.split('.');
      return ROLE_ACTIONS[sourceRole]?.[Number(index)];
    }).filter(Boolean)
    : ROLE_ACTIONS[roleKey] || ROLE_ACTIONS.vigilante;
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

function selectShedManually() {
  const shed = db.sheds.find(item => item.id === document.getElementById('scan-shed-select').value);
  if (shed) showScannedShed(shed);
  else renderScanActions();
}

function showScannedShed(shed) {
  const farm = db.farms.find(item => item.id === shed.farmId);
  const organization = db.organizations.find(item => item.id === farm?.organizationId);
  document.getElementById('scan-shed-select').value = shed.id;
  document.getElementById('scanned-shed-name').textContent = shed.name;
  document.getElementById('scanned-farm-name').textContent =
    `${farm?.name || 'Granja'}${organization ? ` · ${organization.name}` : ''}`;
  document.getElementById('scanned-shed-card').classList.remove('hidden');
  document.getElementById('qr-scan-status').textContent = 'QR reconocido. Selecciona la acción que corresponde a tu labor.';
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
  status.innerHTML = '<i data-lucide="locate-fixed" class="w-3.5 h-3.5"></i> Solicitando GPS';
  if (window.lucide) lucide.createIcons();
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      position => {
        status.innerHTML = '<i data-lucide="map-pin" class="w-3.5 h-3.5"></i> GPS listo';
        if (window.lucide) lucide.createIcons();
        resolve(position.coords);
      },
      error => {
        status.innerHTML = '<i data-lucide="map-pin-off" class="w-3.5 h-3.5"></i> GPS no disponible';
        if (window.lucide) lucide.createIcons();
        reject(new Error(error.code === error.PERMISSION_DENIED
          ? 'Activa el permiso de ubicación para registrar la ronda.'
          : 'No se pudo obtener la ubicación GPS. Inténtalo de nuevo.'));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}

async function triggerScanAction(idx) {
  const action = activeScanActions[idx];
  if (!action) return;
  const shedId = document.getElementById('scan-shed-select').value;
  const shed = db.sheds.find(s => s.id === shedId);
  if (!shed) return;

  if (action.quick) {
    try {
      await addLog(shed, action.label, action.type, 'Registro rápido confirmado.');
    } catch (error) {
      showToast(error.message, 'alert');
    }
  } else {
    pendingReportAction = { shed, action };
    document.getElementById('report-modal-title').textContent = action.label;
    openModal('modal-report');
  }
}

async function submitDetailedReport(e) {
  e.preventDefault();
  if (!pendingReportAction) return;
  const type = document.getElementById('report-type').value;
  const notes = document.getElementById('report-notes').value.trim();
  try {
    await addLog(pendingReportAction.shed, `${pendingReportAction.action.label}: ${type}`, pendingReportAction.action.type, notes);
  } catch (error) {
    showToast(error.message, 'alert');
    return;
  }
  document.getElementById('report-notes').value = '';
  pendingReportAction = null;
  closeModal('modal-report');
}

async function addLog(shed, action, type, notes) {
  if (!supabaseClient) throw new Error('No hay conexión con Supabase.');
  if (!isActiveShed(shed) || !hasShedAccess(shed)) {
    throw new Error('Este galpón está archivado o tu cuenta ya no tiene acceso.');
  }
  const coords = await getCurrentLocation();
  let photoPath = null;
  if (compressedReportPhoto) {
    const uniqueId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    photoPath = `${shed.farmId}/${shed.id}/${uniqueId}.jpg`;
    const { error: uploadError } = await supabaseClient.storage
      .from('report-evidence')
      .upload(photoPath, compressedReportPhoto, { contentType: 'image/jpeg', upsert: false });
    if (uploadError) throw new Error(`No se pudo subir la foto: ${uploadError.message}`);
  }
  const { data: report, error } = await supabaseClient.from('reports').insert({
    farm_id: shed.farmId,
    shed_id: shed.id,
    action_label: action,
    report_type: type,
    notes,
    gps_latitude: coords.latitude,
    gps_longitude: coords.longitude,
    gps_accuracy_meters: coords.accuracy,
    photo_path: photoPath
  }).select('id, created_at, reporter_name, reporter_role').single();
  if (error) throw new Error(`No se pudo guardar el reporte: ${error.message}`);

  db.logs.unshift({
    id: report.id,
    farmId: shed.farmId,
    shedId: shed.id,
    shedName: shed.name,
    userName: report.reporter_name,
    userRole: getRoleLabel(report.reporter_role),
    action,
    type,
    notes,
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
  document.getElementById('farm-detail-title').textContent = farm.name;
  document.getElementById('farm-detail-create-shed').classList.toggle('hidden', !isFarmAdmin(currentUser, farm.id));
  document.getElementById('farm-detail-create-user').classList.toggle('hidden', !isFarmAdmin(currentUser, farm.id));
  renderSheds();
}

function closeFarmDetail() {
  const previousFarmId = currentFarmDetailId;
  currentFarmDetailId = null;
  const farmDetailView = document.getElementById('farm-detail-view');
  if (farmDetailView) farmDetailView.classList.add('hidden');
  if (currentOrganizationDetailId) {
    document.getElementById('organization-detail-view')?.classList.remove('hidden');
    document.getElementById('organization-content')?.classList.remove('hidden');
    document.getElementById('farms-grid')?.classList.remove('hidden');
  }
  if (currentUser && previousFarmId) saveNavigationState();
}

function renderSheds() {
  renderFarmCards();
  const sheds = db.sheds.filter(shed =>
    shed.farmId === currentFarmDetailId && isActiveShed(shed)
  );
  const grid = document.getElementById('sheds-grid');
  if (!grid) return;
  grid.innerHTML = sheds.map(s => `
    <article class="entity-card rounded-2xl glass-panel border border-white/10 space-y-4"
      data-entity-id="${escapeHtml(s.id)}" ontouchstart="beginEntitySwipe(event)"
      ontouchend="finishEntitySwipe(event, '${escapeHtml(s.id)}')">
      <div class="p-5 space-y-4">
      <div class="flex items-start justify-between gap-2">
        <div>
          <h3 class="font-display font-bold text-white">${escapeHtml(s.name)}</h3>
          <p class="text-[11px] text-slate-400">Código QR individual · monitoreo activo</p>
          <button type="button" onclick="toggleEntityActions('${escapeHtml(s.id)}')" class="mt-2 text-xs text-blue-300 hover:text-white">Editar o archivar</button>
        </div>
        <div id="qr-${escapeHtml(s.id)}" class="w-16 h-16 bg-white p-1 rounded-lg shrink-0" aria-label="Código QR de ${escapeHtml(s.name)}"></div>
      </div>
      <div class="flex gap-2">
        <button onclick="openQrPreview('${escapeHtml(s.id)}')" class="btn-outline flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 squash-btn">
          <i data-lucide="eye" class="w-4 h-4"></i> Ver QR
        </button>
        <button onclick="downloadShedPDF('${escapeHtml(s.id)}')" class="btn-secondary flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 squash-btn">
          <i data-lucide="file-down" class="w-4 h-4"></i> PDF QR
        </button>
      </div>
      </div>
      <div class="entity-actions flex justify-end gap-2 px-4 pb-4">
        <button type="button" onclick="editShed('${escapeHtml(s.id)}')" class="btn-secondary rounded-lg px-3 py-2 text-xs">Editar</button>
        <button type="button" onclick="archiveShed('${escapeHtml(s.id)}')" class="btn-outline rounded-lg px-3 py-2 text-xs text-amber-300">Archivar</button>
      </div>
    </article>
  `).join('');

  if (window.QRCode) {
    sheds.forEach(s => {
      const box = document.getElementById(`qr-${s.id}`);
      if (box) new QRCode(box, { text: s.qrToken, width: 56, height: 56 });
    });
  }
  if (window.lucide) lucide.createIcons();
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
  const { data, error } = await supabaseClient.from('sheds')
    .insert({ farm_id: farmId, name })
    .select('id, farm_id, name, qr_token')
    .single();
  if (error) {
    showToast(`No se pudo crear el galpón: ${error.message}`, 'alert');
    return;
  }
  db.sheds.push({ id: data.id, farmId: data.farm_id, name: data.name, qrToken: data.qr_token });
  document.getElementById('new-shed-name').value = '';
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
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Código de galpón: ${shed.qrToken}`, 105, 275, { align: 'center' });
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

function shareWhatsApp() {
  const latest = db.logs[0];
  if (!latest) {
    showToast('No hay reportes recientes para compartir.', 'alert');
    return;
  }
  const farm = db.farms.find(item => item.id === latest.farmId);
  const organization = db.organizations.find(item => item.id === farm?.organizationId);
  const msg = [
    '*Reporte MACK CONTROL AGRO:*',
    '',
    `*Avícola:* ${organization?.name || 'No especificada'}`,
    `*Granja:* ${farm?.name || 'No especificada'}`,
    `*Galpón:* ${latest.shedName}`,
    '',
    `*${latest.action}:* ${latest.notes || 'Sin detalle adicional.'}`,
    '',
    `*Fecha y hora:* ${latest.timestamp}`
  ].join('\n');
  window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
}

function renderAdminPanel() {
  const superPanel = document.getElementById('superadmin-panel');
  const isSuper = currentUser.role === 'super_admin';
  superPanel.classList.toggle('hidden', !isSuper);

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
  const customRoleId = role === 'personalizado'
    ? document.getElementById('edit-user-custom-role').value
    : null;
  const { data, error } = await supabaseClient.functions.invoke('manage-farm-member', {
    body: { farmId, userId, fullName, email, role, customRoleId }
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
      customRoleName: db.customRoles.find(item => item.id === customRoleId)?.name || ''
    }
    : user);
  closeModal('modal-edit-user');
  renderAdminPanel();
  renderProfileView();
  showToast('Perfil actualizado');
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

function openNewUserModal(mode = 'farm-member') {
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
  const assignableFarms = getAssignableFarms(organizationId);
  if (mode !== 'organization-admin' && !assignableFarms.length) {
    showToast('No tienes granjas administradas disponibles para asignar.', 'alert');
    return;
  }

  document.getElementById('new-user-organization-id').value = organizationId;
  document.getElementById('new-user-mode').value = mode;
  document.getElementById('new-user-title').textContent = mode === 'organization-admin'
    ? `Crear administrador · ${organization?.name || 'Avícola'}`
    : 'Crear perfil de usuario';
  document.getElementById('new-user-role-section').classList.toggle('hidden', mode === 'organization-admin');
  document.getElementById('new-user-farm-assignments').classList.toggle('hidden', mode === 'organization-admin');
  document.getElementById('new-user-invitation-note').textContent = mode === 'organization-admin'
    ? 'Se enviará una invitación. El administrador tendrá acceso a las granjas de esta avícola.'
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
    : 'Crear usuario';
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
  const organizationId = document.getElementById('new-user-organization-id').value;
  const mode = document.getElementById('new-user-mode').value;
  const fullName = `${document.getElementById('new-user-name').value.trim()} ${document.getElementById('new-user-last').value.trim()}`.trim();
  if (!hasActiveOrganizationScope(organizationId)) {
    showToast('Esta avícola está archivada; no se pueden crear usuarios nuevos.', 'alert');
    return;
  }
  const role = mode === 'organization-admin'
    ? 'organization_admin'
    : document.getElementById('new-user-role').value;
  const assignments = mode === 'organization-admin' ? [] :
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
  const { data, error } = await supabaseClient.functions.invoke('invite-farm-member', {
    body: {
      organizationId,
      fullName,
      email: document.getElementById('new-user-email').value.trim(),
      role,
      customRoleId: role === 'personalizado'
        ? document.getElementById('new-user-custom-role').value
        : null,
      assignments: assignments.map(assignment => ({
        ...assignment,
        role,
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
  showToast(`Invitación enviada a ${data.email}`);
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
  db.organizations.push({ ...data, spreadsheetId: data.spreadsheet_id });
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
  if (!isActiveOrganization(db.organizations.find(item => item.id === organizationId))) {
    showToast('Selecciona una avícola activa para crear la granja.', 'alert');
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
    showToast(`No se pudo crear la granja: ${error.message}`, 'alert');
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
      closeModal('modal-login');
      openModal('modal-password-update');
    }
  });
  restoreAuthSession();
}
