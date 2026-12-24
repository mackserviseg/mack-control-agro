/* ==========================================================================
   MACK CONTROL AGRO — Tarifario y Calculadora por Granja (MACKSERVISEG SAS)
   Fuente única de verdad compartida entre index.html y activar.html.
   Valores mensuales por granja en pesos colombianos (COP).
   ========================================================================== */

window.MACK_PRICING = {
  plans: {
    vigia: {
      id: "vigia",
      name: "Plan Vigía",
      shortName: "Vigía",
      badge: "Ideal para comenzar",
      badgeClass: "text-blue-400",
      tagline: "Control de rondas y seguridad durante la noche.",
      sheds: "Hasta 10 galpones / puntos QR por granja",
      basePrice: 180000,   // 1 a 3 granjas
      tier2Price: 153000,  // 4 a 9 granjas (-15,0%)
      tier3Price: 144000,  // 10+ granjas (-20,0%)
      featured: false,
      features: [
        "Hasta 10 galpones / puntos QR por granja",
        "Administrador de granja y vigilantes",
        "Descarga de carteles QR en PDF",
        "Registro de actividades y descarga en Excel"
      ]
    },
    operativo: {
      id: "operativo",
      name: "Plan Operativo",
      shortName: "Operativo",
      badge: "Operación Diaria",
      badgeClass: "text-red-400",
      tagline: "Vigilancia nocturna + control de labores de galpón.",
      sheds: "Hasta 25 galpones / puntos QR por granja",
      basePrice: 350000,   // 1 a 3 granjas
      tier2Price: 295000,  // 4 a 9 granjas (-15,7%)
      tier3Price: 280000,  // 10+ granjas (-20,0%)
      featured: true,
      features: [
        "Hasta 25 galpones / puntos QR por granja",
        "Vigilante + Galponero + Auxiliar + Mantenimiento",
        "Evidencia fotográfica de novedades",
        "Alertas automáticas por correo"
      ]
    },
    integral: {
      id: "integral",
      name: "Plan Integral",
      shortName: "Integral",
      badge: "Para varias granjas",
      badgeClass: "text-blue-400",
      tagline: "Control de tareas, salud de las aves y seguridad de la granja.",
      sheds: "Galpones ilimitados por granja",
      basePrice: 580000,   // 1 a 3 granjas
      tier2Price: 490000,  // 4 a 9 granjas (-15,5%)
      tier3Price: 464000,  // 10+ granjas (-20,0%)
      featured: false,
      features: [
        "Galpones ilimitados por granja",
        "Veterinario, agrónomo, vacunador y más",
        "Integración WhatsApp y soporte prioritario",
        "Resumen de varias granjas en un solo lugar"
      ]
    }
  },

  tierInfo(farms) {
    if (farms >= 10) {
      return { id: "t3", short: "10+ · mayor descuento", full: "Escalón 3 · 10 o más granjas (20% menos por granja)" };
    }
    if (farms >= 4) {
      return { id: "t2", short: "4–9 · precio por volumen", full: "Escalón 2 · 4 a 9 granjas (hasta 15,7% menos por granja)" };
    }
    return { id: "t1", short: "1–3 · precio normal", full: "Escalón 1 · 1 a 3 granjas (precio normal por granja)" };
  },

  calculate(planId, rawFarms) {
    const plan = this.plans[planId] || this.plans.operativo;
    const farms = Math.max(1, Math.min(30, Math.floor(Number(rawFarms) || 1)));
    let unitPrice = plan.basePrice;
    if (farms >= 10) unitPrice = plan.tier3Price;
    else if (farms >= 4) unitPrice = plan.tier2Price;

    const baseTotal = plan.basePrice * farms;
    const monthlyTotal = unitPrice * farms;
    const monthlySaving = baseTotal - monthlyTotal;
    const annualSaving = monthlySaving * 12;
    const discountPct = baseTotal > 0 ? (monthlySaving / baseTotal) * 100 : 0;

    return {
      plan,
      farms,
      tier: this.tierInfo(farms),
      unitPrice,
      baseTotal,
      monthlyTotal,
      monthlySaving,
      annualSaving,
      discountPct
    };
  },

  formatCOP(val) {
    return "$" + Math.round(val).toLocaleString("es-CO");
  },

  formatPct(val) {
    return val.toFixed(1).replace(".", ",") + "%";
  },

  renderLandingCalculator() {
    const rangeEl = document.getElementById("calc-farm-range");
    const numEl = document.getElementById("calc-farm-number");
    const pillEl = document.getElementById("calc-farm-pill");
    const tierTitleEl = document.getElementById("calc-tier-title");
    const tierDescEl = document.getElementById("calc-tier-desc");
    const gridEl = document.getElementById("calc-plans-grid");
    if (!gridEl) return;

    const update = (rawVal) => {
      const farms = Math.max(1, Math.min(30, Math.floor(Number(rawVal) || 1)));
      if (rangeEl) {
        rangeEl.value = String(farms);
        const min = Number(rangeEl.min) || 1;
        const max = Number(rangeEl.max) || 30;
        rangeEl.style.setProperty("--range-progress", `${((farms - min) / (max - min)) * 100}%`);
      }
      if (numEl) numEl.value = String(farms);
      if (pillEl) pillEl.textContent = farms + (farms === 1 ? " granja" : " granjas");

      const t = this.tierInfo(farms);
      document.querySelectorAll("[data-tier-chip]").forEach((el) => {
        const active = el.dataset.tierChip === t.id;
        el.className = active
          ? "px-3 py-1 rounded-full text-xs font-semibold border border-blue-400/60 bg-klein text-white transition"
          : "px-3 py-1 rounded-full text-xs font-medium border border-white/10 bg-white/5 text-slate-400 transition";
      });

      if (tierTitleEl) tierTitleEl.textContent = t.full;
      if (tierDescEl) {
        if (farms < 4) {
          const faltan = 4 - farms;
          tierDescEl.textContent = `Agrega ${faltan} ${faltan === 1 ? "granja" : "granjas"} para entrar al Escalón 2 y pagar hasta 15,7% menos por granja.`;
        } else if (farms < 10) {
          const faltan = 10 - farms;
          tierDescEl.textContent = `Agrega ${faltan} ${faltan === 1 ? "granja" : "granjas"} para entrar al Escalón 3 y pagar 20% menos por granja.`;
        } else {
          tierDescEl.textContent = `El descuento del 20% ya está aplicado al valor mensual de cada una de tus ${farms} granjas.`;
        }
      }

      gridEl.innerHTML = Object.keys(this.plans).map((key) => {
        const c = this.calculate(key, farms);
        const features = c.plan.features.map((f) =>
          `<li class="flex items-start gap-2"><span class="text-emerald-400 font-bold mt-0.5" aria-hidden="true">✓</span><span>${f}</span></li>`
        ).join("");
        const savingBadge = c.monthlySaving > 0
          ? `<p class="mt-2 inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">Ahorras ${this.formatCOP(c.monthlySaving)}/mes (${this.formatCOP(c.annualSaving)}/año)</p>`
          : `<p class="mt-2 inline-block px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-white/5 text-slate-400 border border-white/10">Tarifa base · baja desde 4 granjas</p>`;
        const borderCls = c.plan.featured
          ? "border-2 border-ducati relative shadow-2xl shadow-ducati/10"
          : "border border-white/10";
        const btnCls = c.plan.featured ? "btn-primary" : (key === "integral" ? "btn-secondary" : "btn-outline");
        const ctaLabel = key === "vigia" ? "Activar Plan Vigía" : (key === "operativo" ? "Solicitar Activación" : "Cotizar Plan Integral");

        return `
          <div data-reveal class="p-7 rounded-2xl glass-panel ${borderCls} flex flex-col justify-between space-y-6">
            ${c.plan.featured ? '<span class="absolute -top-3 right-6 px-3 py-1 rounded-full bg-ducati text-white text-[11px] font-bold uppercase tracking-wider">Más Popular</span>' : ""}
            <div class="space-y-4">
              <span class="text-xs font-semibold uppercase tracking-wider ${c.plan.badgeClass}">${c.plan.badge}</span>
              <h3 class="font-display text-2xl font-bold text-white">${c.plan.name}</h3>
              <p class="text-sm text-slate-400">${c.plan.tagline}</p>
              <div class="p-4 rounded-xl bg-obsidian/60 border border-white/10">
                <div class="flex flex-wrap items-baseline gap-1.5">
                  <span class="font-display text-3xl sm:text-4xl font-bold text-white">${this.formatCOP(c.unitPrice)}</span>
                  <span class="text-xs text-slate-400">COP / granja / mes</span>
                </div>
                <p class="text-xs text-slate-300 mt-1.5">Total ${farms} ${farms === 1 ? "granja" : "granjas"}: <strong class="text-white">${this.formatCOP(c.monthlyTotal)} / mes</strong></p>
                ${savingBadge}
              </div>
              <ul class="space-y-2.5 text-sm text-slate-300 pt-1">${features}</ul>
            </div>
            <a href="activar.html?plan=${encodeURIComponent(key)}&granjas=${farms}" class="${btnCls} w-full py-3 rounded-xl font-semibold text-sm squash-btn text-center block">
              ${ctaLabel} (${farms} ${farms === 1 ? "granja" : "granjas"})
            </a>
          </div>
        `;
      }).join("");
    };

    update(1);
    if (rangeEl) rangeEl.addEventListener("input", (e) => update(e.target.value));
    if (numEl) {
      numEl.addEventListener("input", (e) => update(e.target.value));
      numEl.addEventListener("change", (e) => update(e.target.value));
    }
  }
};

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => window.MACK_PRICING.renderLandingCalculator());
} else {
  window.MACK_PRICING.renderLandingCalculator();
}
