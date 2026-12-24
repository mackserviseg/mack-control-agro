/* ==========================================================================
   MACK CONTROL AGRO — Encabezado, Footer y Formularios de Páginas Internas
   Renderizado directo en cliente (sin fetch) para GitHub Pages y uso local.
   ========================================================================== */

window.MACK_SITE = {
  brand: "MACK CONTROL AGRO",
  company: "MACKSERVISEG SAS",
  addressLine1: "Calle 75 N.º 27B - 20,",
  addressLine2: "Barrios Unidos, Bogotá, D. C.",
  phone1Display: "+57 310 268 4941",
  phone1Tel: "+573102684941",
  phone2Display: "+57 315 772 4280",
  phone2Tel: "+573157724280",
  whatsapp: "573102684941",
  email: "mackserviseg@gmail.com",
  salesEmail: "soluciones.mackserviseg@gmail.com",
  hours: "Lunes a sábado, 7:00 a.m. a 6:00 p.m.",
  facebook: "https://www.facebook.com/groups/1884910058421189/user/61562045192323/",
  tiktok: "https://www.tiktok.com/@mackserviseg?_r=1&_t=ZS-9CJyKLZ6eGc"
};

(function initSubpages() {
  const S = window.MACK_SITE;
  const page = (window.location.pathname.split("/").pop() || "index.html").toLowerCase();
  const isCurrent = (f) => (page === f ? ' aria-current="page"' : "");

  const h = document.getElementById("page-header");
  if (h) {
    h.innerHTML = `
      <a class="skip-link" href="#contenido">Saltar al contenido principal</a>
      <header class="p-header">
        <div class="container p-nav-inner">
          <a class="p-brand" href="index.html" aria-label="${S.brand} — Inicio">
            <img class="p-brand-icon" src="img/Favicon.png" alt="" />
            <img class="p-brand-wordmark" src="img/Logotipo_con_Slogan_sin_fondo.png" alt="${S.company}, una solución integral" />
          </a>
          <nav aria-label="Navegación principal">
            <ul class="p-links">
              <li><a href="index.html#como-funciona">Cómo Funciona</a></li>
              <li><a href="index.html#beneficios">Seguridad y Bioseguridad</a></li>
              <li><a href="index.html#planes">Planes</a></li>
              <li><a href="index.html#faq">Preguntas</a></li>
            </ul>
          </nav>
          <div class="p-actions">
            <a class="btn btn-outline btn-sm" href="index.html?login=1">Acceso Clientes</a>
            <a class="btn btn-primary btn-sm" href="activar.html">Solicitar Activación</a>
          </div>
          <button class="p-menu-btn" id="p-menu-btn" type="button" aria-expanded="false" aria-controls="p-mobile-menu" aria-label="Abrir menú">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16M4 12h16M4 19h16" /></svg>
          </button>
        </div>
        <nav class="p-mobile-menu" id="p-mobile-menu" aria-label="Navegación móvil">
          <div class="container">
            <ul>
              <li><a href="index.html#como-funciona">Cómo Funciona</a></li>
              <li><a href="index.html#beneficios">Seguridad y Bioseguridad</a></li>
              <li><a href="index.html#planes">Planes</a></li>
              <li><a href="index.html#faq">Preguntas</a></li>
              <li><a href="acerca.html"${isCurrent("acerca.html")}>Acerca de</a></li>
              <li><a href="contacto.html"${isCurrent("contacto.html")}>Contacto</a></li>
              <li><a href="terminos.html"${isCurrent("terminos.html")}>Términos y condiciones</a></li>
              <li><a href="privacidad.html"${isCurrent("privacidad.html")}>Privacidad</a></li>
              <li><a href="seguridad.html"${isCurrent("seguridad.html")}>Seguridad de cuenta</a></li>
              <li><a href="accesibilidad.html"${isCurrent("accesibilidad.html")}>Accesibilidad</a></li>
              <li><a href="inversionistas.html"${isCurrent("inversionistas.html")}>Inversionistas y aliados</a></li>
            </ul>
            <div class="p-mobile-actions">
              <a class="btn btn-outline btn-block" href="index.html?login=1">Acceso Clientes</a>
              <a class="btn btn-primary btn-block" href="activar.html">Solicitar Activación</a>
            </div>
          </div>
        </nav>
      </header>
    `;
    const menuButton = h.querySelector("#p-menu-btn");
    const mobileMenu = h.querySelector("#p-mobile-menu");
    if (menuButton && mobileMenu) {
      menuButton.addEventListener("click", () => {
        const open = mobileMenu.classList.toggle("open");
        menuButton.setAttribute("aria-expanded", String(open));
        menuButton.setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú");
        menuButton.innerHTML = open
          ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>'
          : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16M4 12h16M4 19h16" /></svg>';
      });
      mobileMenu.querySelectorAll("a").forEach(link => {
        link.addEventListener("click", () => {
          mobileMenu.classList.remove("open");
          menuButton.setAttribute("aria-expanded", "false");
          menuButton.setAttribute("aria-label", "Abrir menú");
          menuButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16M4 12h16M4 19h16" /></svg>';
        });
      });
      h.addEventListener("keydown", event => {
        if (event.key === "Escape") {
          mobileMenu.classList.remove("open");
          menuButton.setAttribute("aria-expanded", "false");
          menuButton.setAttribute("aria-label", "Abrir menú");
          menuButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16M4 12h16M4 19h16" /></svg>';
        }
      });
    }
  }

  const f = document.getElementById("page-footer");
  if (f) {
    f.innerHTML = `
      <footer class="p-footer" aria-label="Pie de página corporativo">
        <div class="container">
          <div class="p-footer-grid">
            <div>
              <a href="index.html" aria-label="${S.company}">
                <img src="img/logo-mackserviseg.png" alt="${S.company}" style="height:46px;width:auto;max-width:210px;object-fit:contain;margin-bottom:12px;" />
              </a>
              <p>Soluciones de seguridad electrónica y control operativo para el sector agroindustrial.</p>
              <p>${S.addressLine1}<br />${S.addressLine2}</p>
              <p style="margin-bottom:4px;"><a href="tel:${S.phone1Tel}">Línea comercial: ${S.phone1Display}</a></p>
              <p style="margin-bottom:4px;"><a href="tel:${S.phone2Tel}">Línea alterna: ${S.phone2Display}</a></p>
              <p><a href="mailto:${S.email}">${S.email}</a></p>
            </div>
            <div>
              <h4>Plataforma</h4>
              <ul>
                <li><a href="index.html#como-funciona">Flujo Operativo</a></li>
                <li><a href="index.html#planes">Planes y Tarifas</a></li>
                <li><a href="activar.html">Solicitar Activación</a></li>
                <li><a href="index.html?login=1">Acceso Clientes</a></li>
              </ul>
            </div>
            <div>
              <h4>Acerca de</h4>
              <ul>
                <li><a href="acerca.html">Quiénes somos y qué hacemos</a></li>
                <li><a href="seguridad.html">Cómo usar tu cuenta de forma segura</a></li>
                <li><a href="privacidad.html">Cómo cuidamos tu privacidad</a></li>
                <li><a href="accesibilidad.html">Accesibilidad</a></li>
              </ul>
            </div>
            <div>
              <h4>Información</h4>
              <ul>
                <li><a href="terminos.html">Términos y condiciones</a></li>
                <li><a href="contacto.html">Horarios de atención</a></li>
                <li><a href="inversionistas.html">Relación con inversionistas</a></li>
              </ul>
              <p style="margin-top:12px;font-size:0.78rem;color:#64748B;">${S.hours}</p>
            </div>
          </div>

          <div class="p-footer-bottom">
            <span>&copy; 2026 ${S.company}. Todos los derechos reservados.</span>
            <div class="p-socials">
              <a href="terminos.html">TyC</a>
              <a href="privacidad.html">Privacidad</a>
              <a href="seguridad.html">Seguridad</a>
              <a href="accesibilidad.html">Accesibilidad</a>
              <a class="social-link social-link-facebook" href="${S.facebook}" target="_blank" rel="noopener noreferrer" aria-label="Mackserviseg en Facebook">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.55 21v-8h2.67l.4-3.11h-3.07V7.91c0-.9.25-1.51 1.54-1.51h1.64V3.62C15.94 3.5 15.15 3.44 14.13 3.44c-2.4 0-4.04 1.47-4.04 4.17v2.28H7.38V13h2.71v8h3.46z"/></svg>
              </a>
              <a class="social-link social-link-tiktok" href="${S.tiktok}" target="_blank" rel="noopener noreferrer" aria-label="Mackserviseg en TikTok">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.59 6.69a4.79 4.79 0 0 1-3.77-4.25V2h-3.63v13.67a2.9 2.9 0 1 1-2.9-2.9c.3 0 .6.05.88.14V9.2a6.5 6.5 0 1 0 5.65 6.47V8.68a8.36 8.36 0 0 0 4.88 1.57V6.62c-.38.04-.74.07-1.11.07z"/></svg>
              </a>
            </div>
          </div>
        </div>
      </footer>
    `;
  }

  /* Formularios genéricos hacia WhatsApp (contacto / inversionistas) */
  document.querySelectorAll("form[data-wa-form]").forEach((form) => {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const data = new FormData(form);
      const lines = [form.dataset.waForm, "---"];
      for (const [k, v] of data.entries()) {
        if (k === "autorizacion") continue;
        if (String(v).trim()) lines.push(`${k}: ${String(v).trim()}`);
      }
      const msg = lines.join("\n");
      window.open(`https://wa.me/${S.whatsapp}?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
      const fb = form.querySelector(".feedback");
      if (fb) {
        fb.classList.add("show");
        fb.textContent = "Abrimos WhatsApp con tu mensaje listo. También puedes escribirnos a " + S.email + ".";
      }
    });
  });

  /* Formulario de activación prellenado desde URL (activar.html) */
  const actForm = document.getElementById("activar-form");
  const P = window.MACK_PRICING;
  if (actForm && P) {
    const params = new URLSearchParams(window.location.search);
    const planSel = document.getElementById("act-plan");
    const farmsIn = document.getElementById("act-granjas");

    if (params.get("plan") && P.plans[params.get("plan")]) {
      planSel.value = params.get("plan");
    }
    if (params.get("granjas")) {
      farmsIn.value = String(Math.max(1, Math.min(30, Math.floor(Number(params.get("granjas")) || 1))));
    }

    const refresh = () => {
      const c = P.calculate(planSel.value, farmsIn.value);
      const put = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.textContent = v;
      };
      put("sum-plan", c.plan.name);
      put("sum-sheds", c.plan.sheds);
      put("sum-farms", c.farms + (c.farms === 1 ? " granja" : " granjas"));
      put("sum-tier", c.tier.short);
      put("sum-unit", P.formatCOP(c.unitPrice) + " COP / granja");
      put("sum-saving", c.monthlySaving > 0 ? P.formatCOP(c.monthlySaving) + "/mes (" + P.formatPct(c.discountPct) + ")" : "Tarifa base (desde 4 granjas baja)");
      put("sum-total", P.formatCOP(c.monthlyTotal) + "/mes");
      put("sum-annual", c.annualSaving > 0 ? "Ahorro anual estimado: " + P.formatCOP(c.annualSaving) + " COP" : "Agrega 4 granjas para activar el Escalón 2.");
      return c;
    };

    planSel.addEventListener("change", refresh);
    farmsIn.addEventListener("input", refresh);
    refresh();

    const buildMsg = () => {
      const c = refresh();
      const val = (id) => (document.getElementById(id)?.value || "").trim();
      return {
        c,
        text: [
          `Solicitud de activación — ${S.brand}`,
          `Plan: ${c.plan.name}`,
          `Cantidad de granjas: ${c.farms} (${c.tier.short})`,
          `Valor unitario: ${P.formatCOP(c.unitPrice)} COP/granja/mes`,
          `Total mensual estimado: ${P.formatCOP(c.monthlyTotal)} COP/mes`,
          `Ahorro mensual vs. base: ${P.formatCOP(c.monthlySaving)} COP`,
          "---",
          `Contacto: ${val("act-nombre")}`,
          `Empresa / Grupo: ${val("act-empresa")}`,
          `Teléfono / WhatsApp: ${val("act-tel")}`,
          `Correo: ${val("act-correo")}`,
          `Ubicación: ${val("act-ciudad")}`,
          val("act-notas") ? `Notas: ${val("act-notas")}` : ""
        ].filter(Boolean).join("\n")
      };
    };

    actForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!actForm.reportValidity()) return;
      const { c, text } = buildMsg();
      const subj = `Activación ${S.brand} — ${c.plan.shortName} (${c.farms} granjas)`;
      window.location.href = `mailto:${S.salesEmail}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(text)}`;
      const fb = document.getElementById("act-feedback");
      if (fb) {
        fb.classList.add("show");
        fb.textContent = "Se abrió un borrador de correo a " + S.salesEmail + ". Confirma el envío desde tu aplicación de correo.";
      }
    });

    const mailBtn = document.getElementById("act-mail-btn");
    if (mailBtn) {
      mailBtn.addEventListener("click", () => {
        if (!actForm.reportValidity()) return;
        const { text } = buildMsg();
        window.open(`https://wa.me/${S.whatsapp}?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
      });
    }
  }
})();
