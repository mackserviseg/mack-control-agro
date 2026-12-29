/* Página de acceso: inicio de sesión, activación y recuperación de contraseña. */
(function loginPage() {
  const COOLDOWN_SECONDS = 60;
  const $ = id => document.getElementById(id);
  // La sesión se completa en la aplicación; los enlaces de invitación vuelven ahí.
  const appUrl = new URL('./', window.location.href).href;
  const hash = new URLSearchParams(window.location.hash.slice(1));
  const linkType = hash.get('type') || new URLSearchParams(window.location.search).get('type');
  if (linkType === 'invite' || linkType === 'recovery') {
    window.location.replace(`index.html${window.location.search}${window.location.hash}`);
    return;
  }

  const theme = localStorage.getItem('mack-control-theme');
  if (theme === 'blanco' || theme === 'sky') document.documentElement.dataset.theme = theme;
  $('auth-year').textContent = new Date().getFullYear();
  window.lucide?.createIcons();

  const config = window.MACK_SUPABASE_CONFIG;
  const client = window.supabase && config
    ? window.supabase.createClient(config.url, config.publishableKey) : null;
  const card = $('auth-card');
  let failedAttempts = 0;
  let helpMode = 'recover';

  function showMessage(element, text, tone) {
    element.textContent = text;
    element.className = `auth-message is-${tone}`;
    element.hidden = !text;
    if (tone === 'error' && text) {
      card.classList.remove('shake');
      void card.offsetWidth;
      card.classList.add('shake');
    }
  }

  function countdown(button, seconds, label) {
    button.disabled = true;
    let remaining = seconds;
    const tick = () => {
      if (remaining <= 0) {
        button.disabled = false;
        button.textContent = label;
        return;
      }
      button.textContent = `${label} (${remaining} s)`;
      remaining -= 1;
      setTimeout(tick, 1000);
    };
    tick();
  }

  function setLoading(button, loading, label) {
    button.disabled = loading;
    button.classList.toggle('is-loading', loading);
    button.textContent = label;
  }

  async function signIn(event) {
    event.preventDefault();
    const message = $('login-message');
    const submit = $('login-submit');
    const email = $('login-email').value.trim().toLowerCase();
    const password = $('login-pass').value;
    showMessage(message, '', 'error');
    if (!$('login-email').validity.valid || !password) {
      showMessage(message, 'Escribe un correo válido y tu contraseña.', 'error');
      return;
    }
    if (!client) {
      showMessage(message, 'No se pudo conectar con el servicio. Revisa tu conexión y recarga la página.', 'error');
      return;
    }
    setLoading(submit, true, 'Verificando…');
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (!error) {
      window.location.replace('index.html');
      return;
    }
    setLoading(submit, false, 'Entrar al sistema');
    failedAttempts += 1;
    const rateLimited = error.status === 429;
    showMessage(message, rateLimited
      ? 'Demasiados intentos. Espera un minuto antes de volver a probar.'
      : error.name === 'AuthRetryableFetchError'
        ? 'No hay conexión con el servidor. Revisa tu internet.'
        : 'No fue posible iniciar sesión. Revisa el correo y la contraseña.', 'error');
    // Freno adicional en el navegador; el límite real lo aplica Supabase Auth.
    if (rateLimited || failedAttempts >= 5) countdown(submit, 30, 'Entrar al sistema');
  }

  function openHelp(mode) {
    helpMode = mode;
    $('help-title').textContent = mode === 'activate' ? 'Activa tu cuenta' : 'Recupera tu contraseña';
    $('help-description').textContent = mode === 'activate'
      ? 'Te enviaremos un enlace para crear tu contraseña y activar el primer ingreso.'
      : 'Te enviaremos un enlace seguro para crear una contraseña nueva.';
    $('help-email').value = $('login-email').value.trim();
    showMessage($('help-message'), '', 'success');
    $('login-form').hidden = true;
    $('help-form').hidden = false;
    $('help-email').focus();
  }

  function closeHelp() {
    $('help-form').hidden = true;
    $('login-form').hidden = false;
    $('login-email').focus();
  }

  async function sendLink(event) {
    event.preventDefault();
    const message = $('help-message');
    const submit = $('help-submit');
    const email = $('help-email').value.trim().toLowerCase();
    if (!$('help-email').validity.valid || !email) {
      showMessage(message, 'Escribe un correo válido.', 'error');
      return;
    }
    if (!client) {
      showMessage(message, 'No se pudo conectar con el servicio. Recarga la página.', 'error');
      return;
    }
    setLoading(submit, true, 'Enviando…');
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: appUrl });
    setLoading(submit, false, 'Enviar enlace seguro');
    if (error) {
      showMessage(message, error.status === 429
        ? 'Ya enviamos varios correos. Espera unos minutos e inténtalo de nuevo.'
        : 'No se pudo enviar el enlace. Inténtalo más tarde.', 'error');
      return;
    }
    // Mensaje neutro: no confirma si el correo existe (evita enumerar cuentas).
    showMessage(message, helpMode === 'activate'
      ? 'Si tu correo está registrado, recibirás el enlace de activación en unos minutos.'
      : 'Si tu correo está registrado, recibirás el enlace para cambiar la contraseña.', 'success');
    countdown(submit, COOLDOWN_SECONDS, 'Enviar enlace seguro');
  }

  $('login-form').addEventListener('submit', signIn);
  $('help-form').addEventListener('submit', sendLink);
  $('help-back').addEventListener('click', closeHelp);
  document.querySelectorAll('[data-help]').forEach(button =>
    button.addEventListener('click', () => openHelp(button.dataset.help)));
  $('login-toggle').addEventListener('click', event => {
    const input = $('login-pass');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    const button = event.currentTarget;
    button.setAttribute('aria-pressed', String(show));
    button.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
    button.innerHTML = `<i data-lucide="${show ? 'eye-off' : 'eye'}"></i>`;
    window.lucide?.createIcons();
  });
  $('login-pass').addEventListener('keyup', event => {
    $('login-caps').hidden = !event.getModifierState?.('CapsLock');
  });

  const notice = sessionStorage.getItem('mack-login-notice');
  sessionStorage.removeItem('mack-login-notice');
  if (hash.get('error_code') || hash.get('error')) {
    history.replaceState(null, document.title, window.location.pathname);
    openHelp('activate');
    showMessage($('help-message'), 'El enlace ya venció o se usó. Pide uno nuevo aquí.', 'error');
  } else if (notice) {
    showMessage($('login-message'), notice, 'error');
  } else {
    client?.auth.getSession().then(({ data }) => {
      if (data.session) window.location.replace('index.html');
    });
  }
  if (new URLSearchParams(window.location.search).get('activar') === '1') openHelp('activate');
})();
