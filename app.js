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

let db = { organizations: [], farms: [], users: [], sheds: [], logs: [] };
let currentUser = null;
let pendingReportAction = null;
let deferredInstallPrompt = null;
let compressedReportPhoto = null;
let reportPhotoPreviewUrl = null;
let activeQrScanner = null;
let currentFarmDetailId = null;

function getRoleLabel(roleId) {
  if (roleId === 'super_admin') return 'SuperAdmin Mackserviseg';
  if (roleId === 'granja_admin') return 'Administrador de Granja';
  const found = ALL_ROLES.find(r => r.id === roleId);
  return found ? found.label : roleId;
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
    .select('farm_id, user_id, role');
  if (membershipError) throw membershipError;

  const isPlatformAdmin = Boolean(platformAdmin);
  if (!isPlatformAdmin && !memberships.length) {
    throw new Error('Tu cuenta todavía no está asignada a una granja. Contacta al administrador.');
  }

  const [
    { data: organizations, error: organizationsError },
    { data: farms, error: farmsError },
    { data: sheds, error: shedsError },
    { data: reports, error: reportsError }
  ] = await Promise.all([
    supabaseClient.from('organizations').select('id, name, slug, spreadsheet_id').order('name'),
    supabaseClient.from('farms').select('id, organization_id, name, city, plan_tier, spreadsheet_tab, enabled_roles').order('name'),
    supabaseClient.from('sheds').select('id, farm_id, name, qr_token').order('name'),
    supabaseClient.from('reports')
      .select('id, farm_id, shed_id, action_label, report_type, notes, gps_latitude, gps_longitude, gps_accuracy_meters, reporter_name, reporter_role, created_at')
      .order('created_at', { ascending: false })
      .limit(250)
  ]);
  if (organizationsError) throw organizationsError;
  if (farmsError) throw farmsError;
  if (shedsError) throw shedsError;
  if (reportsError) throw reportsError;

  const userIds = [...new Set(memberships.map(member => member.user_id))];
  const { data: profiles, error: profilesError } = userIds.length
    ? await supabaseClient.from('profiles').select('id, email, full_name').in('id', userIds)
    : { data: [], error: null };
  if (profilesError) throw profilesError;

  db.organizations = organizations.map(organization => ({
    ...organization,
    spreadsheetId: organization.spreadsheet_id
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
    return {
      id: member.user_id,
      farmId: member.farm_id,
      name: person.name,
      lastName: person.lastName,
      email: memberProfile ? memberProfile.email : '',
      role: member.role === 'farm_admin' ? 'granja_admin' : member.role
    };
  });

  const membership = memberships.find(item => item.user_id === authUser.id);
  const person = formatPersonName(profile.full_name || '');
  return {
    id: authUser.id,
    email: profile.email || authUser.email,
    name: person.name || profile.email || authUser.email,
    lastName: person.lastName,
    role: isPlatformAdmin ? 'super_admin' : membership.role === 'farm_admin' ? 'granja_admin' : membership.role,
    farmId: membership ? membership.farm_id : 'all'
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
  document.getElementById('app-user-role').textContent = getRoleLabel(user.role);

  const isAdmin = user.role === 'super_admin' || user.role === 'granja_admin';
  document.getElementById('nav-tab-admin').classList.toggle('hidden', !isAdmin);
  document.querySelector('[data-tab="sheds"]').classList.toggle('hidden', !isAdmin);
  document.getElementById('app-tab-bar').classList.toggle('two-roles', !isAdmin);
  document.getElementById('profile-name').textContent = `${user.name} ${user.lastName}`.trim();
  document.getElementById('profile-email').textContent = user.email;
  document.getElementById('profile-role').textContent = getRoleLabel(user.role);

  populateFiltersAndSelects();
  renderLogs();
  renderSheds();
  renderScanActions();
  if (isAdmin) renderAdminPanel();
  switchTab('logs');
  showToast(`Bienvenido, ${user.name}`);
}

async function logout() {
  await stopQrScan();
  const { error } = await supabaseClient.auth.signOut();
  if (error) {
    showToast(`No se pudo cerrar sesión: ${error.message}`, 'alert');
    return;
  }
  currentUser = null;
  db = { organizations: [], farms: [], users: [], sheds: [], logs: [] };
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
  const isAdmin = currentUser && ['super_admin', 'granja_admin'].includes(currentUser.role);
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
  document.getElementById('profile-role').textContent = getRoleLabel(currentUser.role);
  openModal('modal-profile');
}

function getVisibleSheds() {
  if (!currentUser) return [];
  return currentUser.role === 'super_admin'
    ? db.sheds
    : db.sheds.filter(s => s.farmId === currentUser.farmId);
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
  scanSelect.innerHTML = sheds.map(s => `<option value="${s.id}">${s.name}</option>`).join('');
  scanSelect.value = '';
  document.getElementById('scanned-shed-card').classList.add('hidden');

  const farmSelect = document.getElementById('admin-farm-select');
  if (farmSelect) {
    const farms = currentUser.role === 'super_admin'
      ? db.farms
      : db.farms.filter(farm => farm.id === currentUser.farmId);
    farmSelect.innerHTML = farms.map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)}${f.city ? ` (${escapeHtml(f.city)})` : ''}</option>`).join('');
    if (currentUser.role === 'granja_admin') farmSelect.value = currentUser.farmId;
  }
  const organizationSelect = document.getElementById('new-farm-org');
  if (organizationSelect) {
    organizationSelect.innerHTML = db.organizations
      .map(organization => `<option value="${escapeHtml(organization.id)}">${escapeHtml(organization.name)}</option>`)
      .join('');
  }
}

function renderLogs() {
  const shedFilter = document.getElementById('filter-shed').value;
  const typeFilter = document.getElementById('filter-type').value;
  let list = currentUser.role === 'super_admin'
    ? [...db.logs]
    : db.logs.filter(l => l.farmId === currentUser.farmId);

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
  const roleKey = (currentUser.role === 'super_admin' || currentUser.role === 'granja_admin')
    ? 'vigilante'
    : currentUser.role;
  const actions = ROLE_ACTIONS[roleKey] || ROLE_ACTIONS.vigilante;

  container.innerHTML = actions.map((a, idx) => `
    <button onclick="triggerScanAction('${roleKey}', ${idx})"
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
        if (!shed || (currentUser.role !== 'super_admin' && shed.farmId !== currentUser.farmId)) {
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

async function triggerScanAction(roleKey, idx) {
  const action = ROLE_ACTIONS[roleKey][idx];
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
    photoPath = `${shed.farmId}/${uniqueId}.jpg`;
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

function renderFarmCards() {
  const container = document.getElementById('farms-grid');
  const farms = currentUser.role === 'super_admin'
    ? db.farms
    : db.farms.filter(farm => farm.id === currentUser.farmId);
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
  if (!farm || (currentUser.role !== 'super_admin' && farm.id !== currentUser.farmId)) return;
  currentFarmDetailId = farm.id;
  document.getElementById('farms-grid').classList.add('hidden');
  document.getElementById('farm-detail-view').classList.remove('hidden');
  document.getElementById('farm-detail-title').textContent = farm.name;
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
  document.getElementById('farm-detail-view').classList.add('hidden');
  document.getElementById('farms-grid').classList.remove('hidden');
}

function renderSheds() {
  renderFarmCards();
  const sheds = db.sheds.filter(shed => shed.farmId === currentFarmDetailId);
  const grid = document.getElementById('sheds-grid');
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
  if (!shed) return;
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
  if (!farmId || (currentUser.role !== 'super_admin' && farmId !== currentUser.farmId)) {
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
  if (!shed || !window.jspdf) {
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
  const rows = (currentUser.role === 'super_admin' ? db.logs : db.logs.filter(l => l.farmId === currentUser.farmId))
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

function renderAdminPanel() {
  const superPanel = document.getElementById('superadmin-panel');
  const isSuper = currentUser.role === 'super_admin';
  superPanel.classList.toggle('hidden', !isSuper);

  const selectedFarmId = isSuper ? document.getElementById('admin-farm-select').value : currentUser.farmId;
  const farm = db.farms.find(f => f.id === selectedFarmId) || db.farms[0];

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

  const users = db.users.filter(u => u.farmId === selectedFarmId);
  document.getElementById('users-list').innerHTML = users.map(u => `
    <article class="swipe-card p-4 rounded-xl glass-panel border border-white/10 space-y-1"
      data-user-id="${escapeHtml(u.id)}" ontouchstart="beginUserSwipe(event)"
      ontouchend="finishUserSwipe(event, '${escapeHtml(u.id)}')">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <p class="text-sm font-bold text-white">${escapeHtml(u.name)} ${escapeHtml(u.lastName)}</p>
          <p class="text-xs text-blue-400">${escapeHtml(getRoleLabel(u.role))}</p>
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
  const farmId = currentUser.role === 'super_admin'
    ? document.getElementById('admin-farm-select').value
    : currentUser.farmId;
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
  const farmId = currentUser.role === 'super_admin'
    ? document.getElementById('admin-farm-select').value
    : currentUser.farmId;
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
  if (currentUser.role === 'super_admin' || selectedRole === 'farm_admin') {
    const adminCount = db.users.filter(item => item.farmId === farmId && item.role === 'granja_admin').length;
    const adminAvailable = currentUser.role === 'super_admin' && (adminCount < 3 || selectedRole === 'farm_admin');
    roleOptions.unshift(`<option value="farm_admin" ${selectedRole === 'farm_admin' ? 'selected' : ''} ${adminAvailable ? '' : 'disabled'}>Administrador de Granja${adminAvailable ? '' : ' · 🔒 Disponible para Super Admin'}</option>`);
  }
  document.getElementById('edit-user-role').innerHTML = roleOptions.join('');
  openModal('modal-edit-user');
}

async function saveUserProfile(event) {
  event.preventDefault();
  const farmId = currentUser.role === 'super_admin'
    ? document.getElementById('admin-farm-select').value
    : currentUser.farmId;
  const userId = document.getElementById('edit-user-id').value;
  const fullName = `${document.getElementById('edit-user-name').value.trim()} ${document.getElementById('edit-user-last').value.trim()}`.trim();
  const email = document.getElementById('edit-user-email').value.trim();
  const role = document.getElementById('edit-user-role').value;
  const { data, error } = await supabaseClient.functions.invoke('manage-farm-member', {
    body: { farmId, userId, fullName, email, role }
  });
  if (error || data?.error) {
    showToast(`No se pudo actualizar el perfil: ${data?.error || error.message}`, 'alert');
    return;
  }

  db.users = db.users.map(user => user.id === userId && user.farmId === farmId
    ? { ...user, name: document.getElementById('edit-user-name').value.trim(), lastName: document.getElementById('edit-user-last').value.trim(), email, role: role === 'farm_admin' ? 'granja_admin' : role }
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

function openNewUserModal() {
  const farmId = currentUser.role === 'super_admin' ? document.getElementById('admin-farm-select').value : currentUser.farmId;
  const farm = db.farms.find(f => f.id === farmId) || db.farms[0];
  if (!farm) {
    showToast('Selecciona una granja antes de crear perfiles.', 'alert');
    return;
  }
  const select = document.getElementById('new-user-role');
  const roleOptions = ALL_ROLES.map(role => {
    const enabled = farm.enabledRoles[role.id] && getEnabledRoles(farm.plan)[role.id];
    return `<option value="${escapeHtml(role.id)}" ${enabled ? '' : 'disabled'}>${escapeHtml(role.label)}${enabled ? '' : ' · 🔒 Disponible con otro plan'}</option>`;
  });
  if (currentUser.role === 'super_admin') {
    const adminCount = db.users.filter(user => user.farmId === farmId && user.role === 'granja_admin').length;
    const adminSlotsAvailable = adminCount < 3;
    roleOptions.unshift(`<option value="farm_admin" ${adminSlotsAvailable ? '' : 'disabled'}>Administrador de Granja${adminSlotsAvailable ? '' : ' · 🔒 Límite de 3 alcanzado'}</option>`);
  }
  select.innerHTML = roleOptions.join('');
  openModal('modal-new-user');
}

async function createUser(e) {
  e.preventDefault();
  const farmId = currentUser.role === 'super_admin' ? document.getElementById('admin-farm-select').value : currentUser.farmId;
  const fullName = `${document.getElementById('new-user-name').value.trim()} ${document.getElementById('new-user-last').value.trim()}`.trim();
  const { data, error } = await supabaseClient.functions.invoke('invite-farm-member', {
    body: {
      farmId,
      fullName,
      email: document.getElementById('new-user-email').value.trim(),
      role: document.getElementById('new-user-role').value
    }
  });
  if (error) {
    showToast(`No se pudo enviar la invitación: ${error.message}. Verifica que la función segura esté desplegada y el SMTP configurado.`, 'alert');
    return;
  }
  const person = formatPersonName(fullName);
  db.users.push({
    id: data.userId,
    farmId,
    name: person.name,
    lastName: person.lastName,
    email: data.email,
    role: document.getElementById('new-user-role').value === 'farm_admin'
      ? 'granja_admin'
      : document.getElementById('new-user-role').value
  });
  closeModal('modal-new-user');
  renderAdminPanel();
  showToast(`Invitación enviada a ${data.email}`);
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
