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

function isFarmAdmin(user = currentUser, farmId = user?.farmId) {
  if (!user || !farmId) return false;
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
  if (!currentUser || !shed) return false;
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
  openModal('modal-login');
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
    supabaseClient.from('organizations').select('id, name, slug, spreadsheet_id').order('name'),
    supabaseClient.from('farms').select('id, organization_id, name, city, plan_tier, spreadsheet_tab, enabled_roles').order('name'),
    supabaseClient.from('sheds').select('id, farm_id, name, qr_token').order('name'),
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
    spreadsheetId: organization.spreadsheet_id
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
    plan: farm.plan_tier,
    enabledRoles: { ...getEnabledRoles(farm.plan_tier), ...(farm.enabled_roles || {}) }
  }));
  db.sheds = sheds.map(shed => ({
    id: shed.id,
    farmId: shed.farm_id,
    name: shed.name,
    qrToken: shed.qr_token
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
    name: person.name || profile.email || authUser.email,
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
  document.getElementById('login-error').classList.add('hidden');

  const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password: pass });
  if (error) {
    setLoginError('No fue posible iniciar sesión. Revisa el correo y la contraseña.');
    return;
  }

  try {
    const user = await loadAuthenticatedWorkspace(data.user);
    startSession(user);
  } catch (workspaceError) {
    await supabaseClient.auth.signOut();
    const message = workspaceError instanceof Error ? workspaceError.message : 'No se pudo cargar tu perfil.';
    setLoginError(message);
  }
}

function startSession(user) {
  currentUser = user;
  closeModal('modal-login');
  document.getElementById('landing-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
  document.getElementById('app-user-name').textContent = `${user.name} ${user.lastName}`;
  document.getElementById('app-user-role').textContent = getRoleLabel(user.role, user.customRoleId);

  const isAdmin = isManagementUser(user);
  document.getElementById('nav-tab-admin').classList.toggle('hidden', !isAdmin);
  document.querySelector('[data-tab="sheds"]').classList.toggle('hidden', !isAdmin);
  document.getElementById('app-tab-bar').classList.toggle('two-roles', !isAdmin);
  document.getElementById('profile-name').textContent = `${user.name} ${user.lastName}`.trim();
  document.getElementById('profile-email').textContent = user.email;
  document.getElementById('profile-role').textContent = getRoleLabel(user.role, user.customRoleId);

  populateFiltersAndSelects();
  renderOrganizationCards();
  renderLogs();
  renderSheds();
  renderScanActions();
  if (isAdmin) renderAdminPanel();
  switchTab('logs');
  showToast(`Bienvenido, ${user.name}`);
}

function changeActiveFarm(farmId) {
  const farm = db.farms.find(item => item.id === farmId);
  if (!farm || !getAccessibleFarmIds().includes(farmId)) return;
  currentUser.farmId = farmId;
  const membership = currentUser.memberships?.find(item => item.farmId === farmId);
  if (currentUser.role !== 'super_admin' && currentUser.role !== 'organization_admin') {
    currentUser.role = membership?.role === 'farm_admin' ? 'granja_admin' : membership?.role;
    currentUser.customRoleId = membership?.customRoleId || null;
  }
  localStorage.setItem(`mack-control-farm:${currentUser.id}`, farmId);
  document.getElementById('app-user-role').textContent = getRoleLabel(currentUser.role, currentUser.customRoleId);
  document.getElementById('profile-role').textContent = getRoleLabel(currentUser.role, currentUser.customRoleId);
  const adminFarmSelect = document.getElementById('admin-farm-select');
  if (adminFarmSelect) adminFarmSelect.value = farmId;
  populateFiltersAndSelects();
  renderLogs();
  renderSheds();
  renderScanActions();
  if (isManagementUser()) renderAdminPanel();
}

async function logout() {
  await stopQrScan();
  const { error } = await supabaseClient.auth.signOut();
  if (error) {
    showToast(`No se pudo cerrar sesión: ${error.message}`, 'alert');
    return;
  }
  currentUser = null;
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

async function requestPasswordReset() {
  if (!supabaseClient) {
    showToast('No se pudo conectar con el servicio de autenticación.', 'alert');
    return;
  }
  const email = currentUser ? currentUser.email : document.getElementById('login-email').value.trim();
  if (!email) {
    setLoginError('Escribe tu correo para enviarte el enlace de recuperación.');
    return;
  }
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin + window.location.pathname
  });
  if (error) {
    showToast(`No se pudo enviar el enlace: ${error.message}`, 'alert');
    return;
  }
  showToast('Si el correo está registrado, recibirás instrucciones para recuperar el acceso.');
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
  const { data, error } = await supabaseClient.auth.updateUser({ password });
  if (error) {
    showToast(`No se pudo actualizar la contraseña: ${error.message}`, 'alert');
    return;
  }
  e.currentTarget.reset();
  document.getElementById('new-password').type = 'password';
  document.getElementById('confirm-password').type = 'password';
  passwordSetupPending = false;
  history.replaceState(null, document.title, window.location.pathname);
  if (data.user) {
    try {
      startSession(await loadAuthenticatedWorkspace(data.user));
    } catch (workspaceError) {
      const message = workspaceError instanceof Error ? workspaceError.message : 'No se pudo cargar tu perfil.';
      showToast(`Contraseña actualizada, pero no se pudo abrir la cuenta: ${message}`, 'alert');
      closeModal('modal-password-update');
      return;
    }
  }
  closeModal('modal-password-update');
  showToast('Contraseña creada. Ya puedes ingresar a tu cuenta.');
}

async function restoreAuthSession() {
  if (!supabaseClient) return;
  const { data, error } = await supabaseClient.auth.getSession();
  if (error) {
    showToast(`No se pudo restaurar la sesión: ${error.message}`, 'alert');
    return;
  }
  if (!data.session) return;
  if (passwordSetupPending) {
    closeModal('modal-login');
    openModal('modal-password-update');
    return;
  }
  try {
    startSession(await loadAuthenticatedWorkspace(data.session.user));
  } catch (workspaceError) {
    await supabaseClient.auth.signOut();
    const message = workspaceError instanceof Error ? workspaceError.message : 'No se pudo cargar tu perfil.';
    showToast(message, 'alert');
  }
}

function switchTab(tab) {
  const isAdmin = isManagementUser();
  if ((tab === 'sheds' || tab === 'admin') && !isAdmin) tab = 'logs';
  if (tab !== 'scan') stopQrScan();
  if (tab !== 'sheds') closeFarmDetail();
  ['logs', 'scan', 'sheds', 'admin'].forEach(t => {
    document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== tab);
  });
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  if (window.lucide) lucide.createIcons();
}

function openProfile() {
  if (!currentUser) return;
  document.getElementById('profile-name').textContent = `${currentUser.name} ${currentUser.lastName}`.trim();
  document.getElementById('profile-email').textContent = currentUser.email;
  document.getElementById('profile-role').textContent = getRoleLabel(currentUser.role, currentUser.customRoleId);
  openModal('modal-profile');
}

function getVisibleSheds() {
  if (!currentUser) return [];
  const farmIds = new Set(getAccessibleFarmIds());
  return db.sheds.filter(shed => farmIds.has(shed.farmId) && hasShedAccess(shed));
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
  scanSelect.innerHTML = sheds.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('');
  scanSelect.value = '';
  document.getElementById('scanned-shed-card').classList.add('hidden');

  const farmSelect = document.getElementById('admin-farm-select');
  if (farmSelect) {
    const farms = db.farms.filter(farm => getAccessibleFarmIds().includes(farm.id));
    farmSelect.innerHTML = farms.map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)}${f.city ? ` (${escapeHtml(f.city)})` : ''}</option>`).join('');
    if (currentUser.farmId && farms.some(farm => farm.id === currentUser.farmId)) {
      farmSelect.value = currentUser.farmId;
    }
  }
  const contextSelect = document.getElementById('app-farm-context');
  if (contextSelect) {
    const farms = db.farms.filter(farm => getAccessibleFarmIds().includes(farm.id));
    contextSelect.innerHTML = farms.map(farm =>
      `<option value="${escapeHtml(farm.id)}">${escapeHtml(farm.name)}</option>`
    ).join('');
    contextSelect.classList.toggle('hidden', farms.length < 2);
    if (currentUser.farmId) contextSelect.value = currentUser.farmId;
  }
  const organizationSelect = document.getElementById('new-farm-org');
  if (organizationSelect) {
    const organizationIds = currentUser.role === 'super_admin'
      ? new Set(db.organizations.map(organization => organization.id))
      : new Set((currentUser.organizationMemberships || [])
        .filter(membership => membership.role === 'organization_admin')
        .map(membership => membership.organizationId));
    organizationSelect.innerHTML = db.organizations.filter(organization => organizationIds.has(organization.id))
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
  document.getElementById('scan-shed-select').value = shed.id;
  document.getElementById('scanned-shed-name').textContent = shed.name;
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
    currentUser?.role === 'super_admin' || accessibleOrganizationIds.has(organization.id)
  );
  const createButton = document.getElementById('create-organization-button');
  if (createButton) createButton.classList.toggle('hidden', currentUser?.role !== 'super_admin');
  container.innerHTML = organizations.map(organization => `
    <button type="button" onclick="openOrganizationProfile('${escapeHtml(organization.id)}')"
      class="p-5 rounded-2xl glass-panel border border-white/10 text-left hover:border-klein/50 transition squash-btn">
      <span class="inline-flex rounded-lg bg-klein/20 p-2 text-blue-300"><i data-lucide="building-2" class="w-5 h-5"></i></span>
      <span class="mt-4 block font-display text-lg font-bold text-white">${escapeHtml(organization.name)}</span>
      <span class="mt-1 block text-xs text-slate-400">Perfil Avícola · ${db.farms.filter(farm => farm.organizationId === organization.id).length} granjas</span>
    </button>
  `).join('');
  if (window.lucide) lucide.createIcons();
}

function openOrganizationProfile(organizationId) {
  const organization = db.organizations.find(item => item.id === organizationId);
  if (!organization) return;
  const accessible = currentUser.role === 'super_admin' ||
    (currentUser.organizationMemberships || []).some(item => item.organizationId === organizationId) ||
    db.farms.some(farm => farm.organizationId === organizationId && getAccessibleFarmIds().includes(farm.id));
  if (!accessible) return;
  currentOrganizationDetailId = organizationId;
  currentFarmDetailId = null;
  document.getElementById('organizations-grid').classList.add('hidden');
  document.getElementById('organization-detail-view').classList.remove('hidden');
  document.getElementById('farm-detail-view').classList.add('hidden');
  document.getElementById('farms-grid').classList.remove('hidden');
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
  document.getElementById('organization-detail-view').classList.add('hidden');
  document.getElementById('organizations-grid').classList.remove('hidden');
}

function renderFarmCards() {
  const container = document.getElementById('farms-grid');
  if (!container || !currentOrganizationDetailId) return;
  const accessibleFarmIds = new Set(getAccessibleFarmIds());
  const farms = db.farms.filter(farm =>
    farm.organizationId === currentOrganizationDetailId && accessibleFarmIds.has(farm.id)
  );
  container.innerHTML = farms.map(farm => `
    <button type="button" onclick="openFarmSheds('${escapeHtml(farm.id)}')"
      class="p-5 rounded-2xl glass-panel border border-white/10 text-left hover:border-klein/50 transition squash-btn">
      <span class="inline-flex rounded-lg bg-klein/20 p-2 text-blue-300"><i data-lucide="warehouse" class="w-5 h-5"></i></span>
      <span class="mt-4 block font-display text-lg font-bold text-white">${escapeHtml(farm.name)}</span>
      <span class="mt-1 block text-xs text-slate-400">${escapeHtml(farm.city || 'Granja')}</span>
      <span class="mt-3 block text-[11px] text-blue-300">${db.sheds.filter(shed => shed.farmId === farm.id).length} galpones · Ver códigos QR</span>
    </button>
  `).join('');
  if (window.lucide) lucide.createIcons();
}

function openFarmSheds(farmId) {
  const farm = db.farms.find(item => item.id === farmId);
  if (!farm || !isFarmAdmin(currentUser, farm.id)) return;
  currentFarmDetailId = farm.id;
  currentUser.farmId = farm.id;
  const membership = currentUser.memberships?.find(item => item.farmId === farm.id);
  if (currentUser.role !== 'super_admin' && currentUser.role !== 'organization_admin') {
    currentUser.role = membership?.role === 'farm_admin' ? 'granja_admin' : membership?.role;
    currentUser.customRoleId = membership?.customRoleId || null;
  }
  localStorage.setItem(`mack-control-farm:${currentUser.id}`, farm.id);
  const contextSelect = document.getElementById('app-farm-context');
  if (contextSelect) contextSelect.value = farm.id;
  const adminFarmSelect = document.getElementById('admin-farm-select');
  if (adminFarmSelect) adminFarmSelect.value = farm.id;
  document.getElementById('app-user-role').textContent = getRoleLabel(currentUser.role, currentUser.customRoleId);
  document.getElementById('farms-grid').classList.add('hidden');
  document.getElementById('farm-detail-view').classList.remove('hidden');
  document.getElementById('farm-detail-title').textContent = farm.name;
  document.getElementById('farm-detail-create-shed').classList.toggle('hidden', !isFarmAdmin(currentUser, farm.id));
  document.getElementById('farm-detail-create-user').classList.toggle('hidden', !isFarmAdmin(currentUser, farm.id));
  const organization = db.organizations.find(item => item.id === farm.organizationId);
  const spreadsheetLink = document.getElementById('farm-spreadsheet-link');
  if (organization?.spreadsheetId) {
    spreadsheetLink.href = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(organization.spreadsheetId)}/edit`;
    spreadsheetLink.classList.remove('hidden');
  } else {
    spreadsheetLink.classList.add('hidden');
    spreadsheetLink.removeAttribute('href');
  }
  renderSheds();
}

function closeFarmDetail() {
  currentFarmDetailId = null;
  const farmDetailView = document.getElementById('farm-detail-view');
  if (farmDetailView) farmDetailView.classList.add('hidden');
  if (currentOrganizationDetailId) {
    document.getElementById('organization-detail-view')?.classList.remove('hidden');
    document.getElementById('farms-grid')?.classList.remove('hidden');
  }
}

function renderSheds() {
  renderFarmCards();
  const sheds = db.sheds.filter(shed => shed.farmId === currentFarmDetailId);
  const grid = document.getElementById('sheds-grid');
  if (!grid) return;
  grid.innerHTML = sheds.map(s => `
    <div class="p-5 rounded-2xl glass-panel border border-white/10 space-y-4">
      <div class="flex items-start justify-between gap-2">
        <div>
          <h3 class="font-display font-bold text-white">${escapeHtml(s.name)}</h3>
          <p class="text-[11px] text-slate-400">Código QR individual · monitoreo activo</p>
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
  `).join('');

  if (window.QRCode) {
    sheds.forEach(s => {
      const box = document.getElementById(`qr-${s.id}`);
      if (box) new QRCode(box, { text: s.qrToken, width: 56, height: 56 });
    });
  }
  if (window.lucide) lucide.createIcons();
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

function exportLogsExcel() {
  if (!window.XLSX) return;
  const accessibleFarmIds = new Set(getAccessibleFarmIds());
  const rows = db.logs.filter(log => accessibleFarmIds.has(log.farmId))
    .map(l => ({
      FechaHora: l.timestamp,
      Galpon: l.shedName,
      Usuario: l.userName,
      Rol: l.userRole,
      Accion: l.action,
      Tipo: l.type,
      Detalle: l.notes,
      GPS: l.gps
    }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Bitacora');
  XLSX.writeFile(wb, 'MACK-CONTROL-AGRO-Bitacora.xlsx');
  showToast('Bitácora exportada a Excel');
}

function shareWhatsApp() {
  const latest = db.logs[0];
  const msg = latest
    ? `Reporte MACK CONTROL AGRO: ${latest.shedName} - ${latest.action} (${latest.timestamp}).`
    : 'Reporte MACK CONTROL AGRO sin registros.';
  window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
}

function downloadBriefPdf() {
  if (!window.jspdf) {
    showToast('No se pudo cargar el generador del brief PDF. Recarga la página e inténtalo de nuevo.', 'alert');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 18;
  const colors = {
    navy: [10, 18, 32],
    blue: [0, 71, 171],
    red: [230, 0, 0],
    ink: [22, 32, 48],
    muted: [91, 104, 121],
    paper: [247, 249, 252],
    white: [255, 255, 255],
    border: [220, 226, 234],
    paleBlue: [229, 239, 251],
    paleRed: [255, 237, 237]
  };

  function addParagraph(value, x, y, width, size, color, bold = false) {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(value, width);
    doc.text(lines, x, y);
    return y + lines.length * (size * 0.46 + 1.1);
  }

  function addFooter(pageNumber, dark = false) {
    const color = dark ? [174, 188, 206] : colors.muted;
    doc.setDrawColor(...(dark ? [56, 70, 88] : colors.border));
    doc.line(margin, 280, pageWidth - margin, 280);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...color);
    doc.text('MACK CONTROL AGRO  ·  MACKSERVISEG SAS', margin, 287);
    doc.text(`${pageNumber} / 4`, pageWidth - margin, 287, { align: 'right' });
  }

  function addPageHeader(section, pageNumber) {
    doc.setFillColor(...colors.paper);
    doc.rect(0, 0, pageWidth, pageHeight, 'F');
    doc.setFillColor(...colors.navy);
    doc.rect(0, 0, pageWidth, 14, 'F');
    doc.setFillColor(...colors.red);
    doc.rect(0, 14, pageWidth, 1.4, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...colors.white);
    doc.text('MACK CONTROL AGRO', margin, 9.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(197, 207, 220);
    doc.text(section.toUpperCase(), pageWidth - margin, 9.5, { align: 'right' });
    addFooter(pageNumber);
  }

  function addFeatureCard(x, y, width, height, title, body, accent = colors.blue, dark = false) {
    const fill = dark ? [19, 32, 49] : colors.white;
    const line = dark ? [42, 59, 79] : colors.border;
    doc.setFillColor(...fill);
    doc.setDrawColor(...line);
    doc.roundedRect(x, y, width, height, 3, 3, 'FD');
    doc.setFillColor(...accent);
    doc.roundedRect(x, y, 2, height, 1, 1, 'F');
    addParagraph(title, x + 7, y + 10, width - 12, 10, dark ? colors.white : colors.ink, true);
    addParagraph(body, x + 7, y + 18, width - 12, 8.5, dark ? [194, 205, 219] : colors.muted);
  }

  doc.setProperties({
    title: 'Mack Control Agro | Brief de producto',
    subject: 'Control operativo y trazabilidad para granjas avícolas',
    author: 'Mackserviseg SAS'
  });

  doc.setFillColor(...colors.navy);
  doc.rect(0, 0, pageWidth, pageHeight, 'F');
  doc.setFillColor(...colors.red);
  doc.rect(0, 0, pageWidth, 5, 'F');
  doc.setFillColor(...colors.blue);
  doc.roundedRect(margin, 18, 11, 11, 2, 2, 'F');
  doc.setFillColor(...colors.red);
  doc.circle(margin + 5.5, 23.5, 2.1, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...colors.white);
  doc.text('MACK CONTROL AGRO', margin + 16, 25);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(173, 190, 211);
  doc.text('BRIEF DE PRODUCTO  ·  DICIEMBRE 2026', pageWidth - margin, 25, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(115, 165, 255);
  doc.text('TRAZABILIDAD PRÁCTICA PARA EL SECTOR AVÍCOLA', margin, 52);
  addParagraph('Controla cada ronda.\\nEntiende cada operación.', margin, 70, 165, 28, colors.white, true);
  addParagraph(
    'Una plataforma web para organizar avícolas, granjas y galpones, registrar actividad con QR y GPS, y consultar la bitácora desde cualquier lugar.',
    margin,
    103,
    165,
    11,
    [202, 213, 227]
  );

  const coverCards = [
    { title: 'QR por galpón', body: 'Identifica el punto de trabajo y abre el registro adecuado.' },
    { title: 'GPS y evidencia', body: 'Ubicación, hora y fotos comprimidas en el dispositivo.' },
    { title: 'Bitácora y Excel', body: 'Consulta los reportes y descarga la información.' }
  ];
  coverCards.forEach((card, index) => {
    addFeatureCard(margin + index * 58, 137, 53, 42, card.title, card.body, index === 1 ? colors.red : colors.blue, true);
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...colors.white);
  doc.text('DEL GALPÓN A LA BITÁCORA, EN TRES PASOS', margin, 199);
  const coverSteps = [
    'El administrador organiza la avícola, sus granjas y galpones.',
    'El personal ingresa con su cuenta y los permisos asignados.',
    'Cada reporte queda disponible para consulta y exportación.'
  ];
  coverSteps.forEach((step, index) => {
    const y = 214 + index * 17;
    doc.setFillColor(...(index === 1 ? colors.red : colors.blue));
    doc.circle(margin + 2, y - 1, 2.3, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...colors.white);
    doc.text(`0${index + 1}`, margin + 8, y);
    addParagraph(step, margin + 22, y, 150, 9, [205, 215, 228]);
  });
  addFooter(1, true);

  doc.addPage();
  addPageHeader('01 · Cómo funciona', 2);
  addParagraph('Un flujo sencillo para el trabajo diario', margin, 37, 174, 23, colors.ink, true);
  addParagraph('La operación se configura una vez y luego acompaña al equipo en cada recorrido.', margin, 49, 174, 10, colors.muted);

  const workflow = [
    ['01', 'Organiza el cliente', 'Crea el perfil Avícola y dentro de este registra una o varias granjas.'],
    ['02', 'Define los puntos de control', 'Añade galpones; cada uno tiene un código QR para identificar el lugar del reporte.'],
    ['03', 'Asigna personas y permisos', 'Invita usuarios por correo y limita su acceso a las granjas y galpones correspondientes.'],
    ['04', 'Registra desde el teléfono', 'Entra al sistema, escanea el QR con la cámara integrada y registra la actividad con ubicación GPS.']
  ];
  workflow.forEach((step, index) => {
    const y = 70 + index * 45;
    doc.setFillColor(...colors.white);
    doc.setDrawColor(...colors.border);
    doc.roundedRect(margin, y, 174, 39, 3, 3, 'FD');
    doc.setFillColor(...(index === 3 ? colors.red : colors.blue));
    doc.circle(margin + 12, y + 12, 6, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...colors.white);
    doc.text(step[0], margin + 12, y + 14.5, { align: 'center' });
    addParagraph(step[1], margin + 24, y + 11, 142, 11, colors.ink, true);
    addParagraph(step[2], margin + 24, y + 21, 142, 9, colors.muted);
  });
  doc.setFillColor(...colors.paleBlue);
  doc.roundedRect(margin, 256, 174, 14, 3, 3, 'F');
  addParagraph('Los reportes pueden incluir observaciones y fotos; las imágenes se comprimen en el teléfono antes de subirlas (máximo 150 KB).', margin + 5, 265, 164, 8.5, colors.blue, true);

  doc.addPage();
  addPageHeader('02 · Funciones clave', 3);
  addParagraph('Control claro, con permisos adecuados', margin, 37, 174, 23, colors.ink, true);
  addParagraph('La plataforma reúne tareas y evidencia sin convertir el trabajo de campo en un proceso complicado.', margin, 49, 174, 10, colors.muted);

  const benefits = [
    ['Estructura por cliente', 'Avícola → granjas → galpones, en un solo espacio organizado.'],
    ['Permisos por alcance', 'Cada cuenta ve las granjas y los galpones que tiene asignados.'],
    ['Seguridad en roles personalizados', 'Solo pueden incluir acciones de vigilancia y seguridad.'],
    ['QR y GPS', 'Identificación del galpón y ubicación capturada al registrar.'],
    ['Evidencia optimizada', 'Las fotos se comprimen en el navegador para reducir almacenamiento.'],
    ['Bitácora exportable', 'Consulta reportes y descarga datos en formato Excel.'],
    ['Desde el navegador', 'Funciona en teléfonos y computadores sin instalación obligatoria.'],
    ['Instalable si se desea', 'También se puede añadir a la pantalla de inicio como aplicación web.']
  ];
  const cardWidth = 83;
  const cardHeight = 43;
  benefits.forEach((benefit, index) => {
    const column = index % 2;
    const row = Math.floor(index / 2);
    const x = margin + column * 91;
    const y = 67 + row * 47;
    addFeatureCard(x, y, cardWidth, cardHeight, benefit[0], benefit[1],
      index === 2 || index === 3 ? colors.red : colors.blue);
  });
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(9);
  doc.setTextColor(...colors.muted);
  doc.text('Una herramienta operativa: cada función responde a una tarea concreta del equipo.', margin, 263);

  doc.addPage();
  addPageHeader('03 · Planes y siguiente paso', 4);
  addParagraph('Empieza con lo esencial. Amplía cuando lo necesites.', margin, 37, 174, 22, colors.ink, true);
  addParagraph('Los módulos y roles disponibles dependen del plan activo de cada granja.', margin, 50, 174, 10, colors.muted);

  const plans = [
    { name: 'VIGÍA', price: '$180.000', accent: colors.blue, body: 'Rondas, seguridad física y control de puntos QR.' },
    { name: 'OPERATIVO', price: '$350.000', accent: colors.red, body: 'Rondas y registro de labores operativas de la granja.' },
    { name: 'INTEGRAL', price: '$580.000', accent: colors.blue, body: 'Roles ampliados para una trazabilidad más completa.' }
  ];
  plans.forEach((plan, index) => {
    const x = margin + index * 59;
    doc.setFillColor(...colors.white);
    doc.setDrawColor(...colors.border);
    doc.roundedRect(x, 68, 54, 91, 3, 3, 'FD');
    doc.setFillColor(...plan.accent);
    doc.roundedRect(x, 68, 54, 3, 1, 1, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...plan.accent);
    doc.text(plan.name, x + 6, 82);
    doc.setFontSize(15);
    doc.setTextColor(...colors.ink);
    doc.text(plan.price, x + 6, 99);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...colors.muted);
    doc.text('COP / mes', x + 6, 106);
    addParagraph(plan.body, x + 6, 119, 42, 8.5, colors.muted);
  });

  doc.setFillColor(...colors.navy);
  doc.roundedRect(margin, 174, 174, 76, 4, 4, 'F');
  doc.setFillColor(...colors.red);
  doc.roundedRect(margin, 174, 3, 76, 1.5, 1.5, 'F');
  addParagraph('Conoce la plataforma y organiza tu operación', margin + 10, 190, 153, 15, colors.white, true);
  addParagraph('Empieza desde el navegador. Si lo prefieres, instala la aplicación web desde la página. Solicita información para activar el plan que se ajuste a tu operación.', margin + 10, 202, 153, 9.5, [204, 215, 229]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text('+57 310 268 4941', margin + 10, 238);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(173, 190, 211);
  doc.text('mackserviseg.github.io/mack-control-agro', margin + 68, 238);
  addParagraph('MACKSERVISEG SAS · Bogotá, Colombia', margin, 263, 174, 8.5, colors.muted);
  doc.save('Mack-Control-Agro-Brief.pdf');
  showToast('Brief de producto descargado en PDF');
}

function renderAdminPanel() {
  const superPanel = document.getElementById('superadmin-panel');
  const isSuper = currentUser.role === 'super_admin';
  superPanel.classList.toggle('hidden', !isSuper);

  const farmSelect = document.getElementById('admin-farm-select');
  const accessibleFarms = db.farms.filter(item => getAccessibleFarmIds().includes(item.id));
  const selectedFarmId = farmSelect?.value || currentUser.farmId;
  const farm = accessibleFarms.find(item => item.id === selectedFarmId) || accessibleFarms[0];
  document.getElementById('admin-scope-selector').classList.toggle('hidden', accessibleFarms.length < 2);
  if (farm && farmSelect && farmSelect.value !== farm.id) farmSelect.value = farm.id;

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
  }

  const users = farm ? db.users.filter(user => user.farmId === farm.id) : [];
  document.getElementById('users-list').innerHTML = users.map(u => `
    <article class="swipe-card p-4 rounded-xl glass-panel border border-white/10 space-y-1"
      data-user-id="${escapeHtml(u.id)}" ontouchstart="beginUserSwipe(event)"
      ontouchend="finishUserSwipe(event, '${escapeHtml(u.id)}')">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <p class="text-sm font-bold text-white">${escapeHtml(u.name)} ${escapeHtml(u.lastName)}</p>
          <p class="text-xs text-blue-400">${escapeHtml(getRoleLabel(u.role, u.customRoleId))}</p>
          <p class="text-[11px] text-slate-400">${u.allSheds ? 'Todos los galpones' : `${u.shedIds.length} galpón(es) asignado(s)`}</p>
          <p class="text-[11px] text-slate-400 break-all">${escapeHtml(u.email)}</p>
        </div>
        <button type="button" class="btn-outline rounded-lg p-2" aria-label="Acciones de ${escapeHtml(u.name)}"
          onclick="toggleUserActions('${escapeHtml(u.id)}')">
          <i data-lucide="ellipsis" class="w-4 h-4"></i>
        </button>
      </div>
      <div class="swipe-actions flex justify-end gap-2 pt-2">
        <button type="button" onclick="editUserProfile('${escapeHtml(u.id)}')" class="btn-secondary rounded-lg px-3 py-2 text-xs">Modificar</button>
        <button type="button" onclick="removeFarmMember('${escapeHtml(u.id)}')" class="btn-outline rounded-lg px-3 py-2 text-xs text-red-300">Eliminar</button>
      </div>
    </article>
  `).join('');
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

async function removeFarmMember(userId) {
  const farmId = getSelectedAdminFarmId();
  if (!window.confirm('¿Quitar este perfil de la granja? La cuenta conservará acceso a otras granjas asignadas.')) return;
  const { error } = await supabaseClient.from('farm_members').delete()
    .eq('farm_id', farmId)
    .eq('user_id', userId);
  if (error) {
    showToast(`No se pudo quitar el perfil: ${error.message}`, 'alert');
    return;
  }
  db.users = db.users.filter(user => !(user.id === userId && user.farmId === farmId));
  renderAdminPanel();
  showToast('Perfil quitado de esta granja');
}

function editUserProfile(userId) {
  const farmId = getSelectedAdminFarmId();
  const user = db.users.find(item => item.id === userId && item.farmId === farmId);
  const farm = db.farms.find(item => item.id === farmId);
  if (!user || !farm) {
    showToast('No se encontró el perfil seleccionado.', 'alert');
    return;
  }

  document.getElementById('edit-user-id').value = user.id;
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
  const farmId = getSelectedAdminFarmId();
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
  showToast('Perfil actualizado');
}

async function toggleRoleSwitch(farmId, roleId, enabled) {
  const farm = db.farms.find(item => item.id === farmId);
  if (!farm || !getEnabledRoles(farm.plan)[roleId]) return;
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
  if (!farm) return;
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
  const farmsInOrganization = db.farms.filter(farm => farm.organizationId === organizationId);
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
  const selectedFarm = db.farms.find(farm => farm.id === getSelectedAdminFarmId());
  const organizationId = currentOrganizationDetailId ||
    db.farms.find(farm => farm.id === currentFarmDetailId)?.organizationId ||
    selectedFarm?.organizationId ||
    db.farms.find(farm => farm.id === currentUser.farmId)?.organizationId;
  if (!organizationId) {
    showToast('Abre primero el perfil de una avícola para crear usuarios.', 'alert');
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
    const assignedSheds = db.sheds.filter(shed => shed.farmId === farm.id);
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
  const { data, error } = await supabaseClient.from('farms').insert({
    organization_id: document.getElementById('new-farm-org').value,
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
if (supabaseClient) {
  supabaseClient.auth.onAuthStateChange(event => {
    if (event === 'PASSWORD_RECOVERY' || (event === 'SIGNED_IN' && passwordSetupPending)) {
      closeModal('modal-login');
      openModal('modal-password-update');
    }
  });
  restoreAuthSession();
}
