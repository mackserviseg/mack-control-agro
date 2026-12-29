/* ==========================================================================
   Panel de métricas: puntaje de la granja, indicadores, gráficas SVG,
   seguimiento de lotes, pesajes y calculadoras zootécnicas.
   Depende de app.js (datos y utilidades) y farm-analytics.js (fórmulas).
   ========================================================================== */
(function dashboard() {
  const FA = window.FarmAnalytics;
  const CLIMATE_KEY = 'mack-control-climate';
  const CLIMATE_LABELS = { calido: 'Cálido', templado: 'Templado', frio: 'Frío' };
  const DAY_MS = 86400000;
  let cycleData = { requestId: null, cycles: [], events: [], weighings: [], notice: '', loading: false };
  let weighingCycle = null;

  const $ = id => document.getElementById(id);
  const esc = value => escapeHtml(String(value ?? ''));
  const fmt = (value, decimals = 0) => value === null || value === undefined || !Number.isFinite(Number(value))
    ? '—' : formatNumber(Number(value), decimals);
  const climateStorageKey = () => `${CLIMATE_KEY}:${$('metrics-farm')?.value || 'all'}`;
  const getClimate = () => {
    const stored = localStorage.getItem(climateStorageKey());
    return CLIMATE_LABELS[stored] ? stored : 'templado';
  };
  const dayKey = value => {
    const date = new Date(value);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  const sum = (list, pick) => list.reduce((total, item) => total + (Number(pick(item)) || 0), 0);
  const eventQuantity = (events, type) => sum(events.filter(event => event.event_type === type), event => event.quantity);

  /* ---------- Carga de lotes completos (no solo el periodo filtrado) ---------- */

  async function loadCycleData(context) {
    const result = { requestId: context.requestId, cycles: [], events: [], weighings: [], notice: '', loading: false };
    if (!currentUser?.featureMigrationStatus?.flock) {
      result.notice = 'Aplica la migración de ciclos para ver el seguimiento de lotes.';
      return result;
    }
    let cycleQuery = supabaseClient.from('flock_cycles')
      .select('id, farm_id, shed_id, name, breed_code, initial_birds, started_at, status, closed_at, area_m2, closure_data')
      .in('farm_id', context.farmIds)
      .lt('started_at', context.end.toISOString())
      .or(`status.eq.active,closed_at.gte.${context.start.toISOString()}`)
      .order('started_at', { ascending: false })
      .limit(60);
    if (context.shedId !== 'all') cycleQuery = cycleQuery.eq('shed_id', context.shedId);
    const { data: cycles, error } = await cycleQuery;
    if (error) {
      result.notice = `No se pudieron consultar los lotes: ${error.message}`;
      return result;
    }
    result.cycles = cycles || [];
    const ids = result.cycles.map(cycle => cycle.id);
    if (!ids.length) return result;

    // PostgREST devuelve como máximo 1.000 filas por solicitud.
    for (let from = 0; from < 10000; from += 1000) {
      const { data, error: eventError } = await supabaseClient.from('flock_events')
        .select('cycle_id, event_type, quantity, unit, occurred_at')
        .in('cycle_id', ids)
        .order('occurred_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + 999);
      if (eventError) {
        result.notice = `No se pudieron consultar los eventos de lote: ${eventError.message}`;
        break;
      }
      result.events.push(...(data || []));
      if ((data || []).length < 1000) break;
    }

    const { data: weighings, error: weighingError } = await supabaseClient.from('flock_weighings')
      .select('cycle_id, sample_size, average_weight_g, within_10_count, measured_at')
      .in('cycle_id', ids)
      .order('measured_at', { ascending: true })
      .limit(1000);
    if (weighingError) {
      result.notice = isMissingMigrationFeature(weighingError)
        ? 'Para calcular FCR, IEE y uniformidad falta aplicar la migración de pesajes.'
        : `No se pudieron consultar los pesajes: ${weighingError.message}`;
    } else {
      result.weighings = weighings || [];
    }
    return result;
  }

  /* ---------- Indicadores por lote ---------- */

  function analyzeCycle(cycle) {
    const events = cycleData.events.filter(event => event.cycle_id === cycle.id);
    const weighings = cycleData.weighings.filter(item => item.cycle_id === cycle.id);
    const lastWeighing = weighings[weighings.length - 1] || null;
    const initial = Number(cycle.initial_birds);
    const dead = eventQuantity(events, 'MORTALITY');
    const removed = eventQuantity(events, 'EXIT') + eventQuantity(events, 'DISCARD');
    const alive = Math.max(0, initial - dead - removed);
    const closed = cycle.status === 'closed';
    const age = getFlockCycleAgeDays(cycle.started_at, cycle.closed_at);
    const feedEvents = events.filter(event => event.event_type === 'FEED');
    const feed = FA.summarizeFeed(feedEvents);
    const lastWeek = FA.summarizeFeed(feedEvents.filter(event => Date.now() - new Date(event.occurred_at).getTime() < 7 * DAY_MS));
    const viability = FA.viabilityPct(dead, initial);

    let weightG = null;
    let weightAge = null;
    let liveKg = null;
    let feedForFcr = null;
    const closure = cycle.closure_data || {};
    if (closed && Number(closure.total_live_weight_kg) > 0) {
      liveKg = Number(closure.total_live_weight_kg);
      weightG = Number(closure.average_final_weight_kg) > 0 ? Number(closure.average_final_weight_kg) * 1000 : null;
      weightAge = age;
      feedForFcr = feed.kg;
    } else if (lastWeighing) {
      weightG = Number(lastWeighing.average_weight_g);
      weightAge = getFlockCycleAgeDays(cycle.started_at, lastWeighing.measured_at);
      feedForFcr = FA.summarizeFeed(feedEvents.filter(event => event.occurred_at <= lastWeighing.measured_at)).kg;
      liveKg = weightG / 1000 * alive;
    }
    let conversion = feedForFcr > 0 && liveKg > 0 ? FA.fcr(feedForFcr, liveKg) : null;
    // Un FCR tan bajo solo ocurre cuando faltan consumos por registrar.
    const incompleteFeed = conversion !== null && conversion < 0.8;
    if (incompleteFeed) conversion = null;
    const iee = conversion && weightG && viability !== null
      ? FA.efficiencyIndex(viability, weightG / 1000, weightAge, conversion) : null;
    const uniformity = lastWeighing?.within_10_count !== null && lastWeighing
      ? FA.round(lastWeighing.within_10_count / lastWeighing.sample_size * 100, 1) : null;

    return {
      cycle, initial, dead, alive, age, closed, feed, viability, weightG, weightAge, conversion, incompleteFeed, iee, uniformity,
      lastWeighing, weighings,
      mortality: FA.mortalityPct(dead, initial),
      density: cycle.area_m2 ? FA.density(alive, Number(cycle.area_m2)) : null,
      gramsPerBirdDay: lastWeek.kg > 0 && alive > 0 ? FA.feedPerBirdDayG(lastWeek.kg, alive, Math.min(7, age)) : null,
      dailyGain: weightG ? FA.dailyGainG(weightG, weightAge) : null,
      shedName: db.sheds.find(shed => shed.id === cycle.shed_id)?.name || 'Galpón',
      farmName: db.farms.find(farm => farm.id === cycle.farm_id)?.name || 'Granja'
    };
  }

  function summarize() {
    const analyzed = cycleData.cycles.map(analyzeCycle);
    const active = analyzed.filter(item => !item.closed && item.alive > 0);
    const reference = active.length ? active : analyzed;
    const weighted = (list, key, weightKey = 'initial') => {
      const valid = list.filter(item => item[key] !== null);
      const total = sum(valid, item => item[weightKey]);
      return total ? sum(valid, item => item[key] * item[weightKey]) / total : null;
    };
    const initial = sum(reference, item => item.initial);
    const withArea = active.filter(item => item.density !== null);
    const area = sum(withArea, item => item.cycle.area_m2);
    const context = metricsContext;
    const earliestStart = reference.length
      ? Math.min(...reference.map(item => new Date(item.cycle.started_at).getTime())) : 0;
    const from = context ? Math.max(context.start.getTime(), earliestStart) : 0;
    const to = context ? Math.min(context.end.getTime(), Date.now()) : 0;
    const elapsedDays = context && to > from ? Math.ceil((to - from) / DAY_MS) : null;
    const daysWithReports = new Set(metricsRows
      .filter(row => new Date(row.createdAt).getTime() >= from)
      .map(row => dayKey(row.createdAt))).size;
    const incidents = metricsRows.filter(row => row.type === 'Novedad').length;
    const climate = getClimate();
    const score = FA.scoreFarm({
      mortalityPct: initial ? FA.mortalityPct(sum(reference, item => item.dead), initial) : null,
      ageDays: weighted(reference, 'age'),
      density: area ? FA.density(sum(withArea, item => item.alive), area) : null,
      densityLimit: FA.DENSITY_LIMITS[climate],
      uniformityPct: weighted(reference, 'uniformity'),
      incidents: metricsRows.length ? incidents : null,
      reports: metricsRows.length,
      fcr: weighted(reference, 'conversion', 'alive') ?? weighted(reference, 'conversion'),
      iee: weighted(reference, 'iee'),
      elapsedDays: metricsRows.length || reference.length ? elapsedDays : null,
      daysWithReports: Math.min(daysWithReports, elapsedDays || 0),
      trackedItems: context?.trackedItemCount ?? null,
      lowStockItems: metricsLowStockCount
    });
    return {
      analyzed, active, score, climate, incidents,
      initial, dead: sum(reference, item => item.dead), alive: sum(active, item => item.alive),
      viability: initial ? FA.viabilityPct(sum(reference, item => item.dead), initial) : null,
      conversion: weighted(reference, 'conversion'),
      iee: weighted(reference, 'iee'),
      uniformity: weighted(reference, 'uniformity'),
      weightG: weighted(active, 'weightG', 'alive'),
      feed: FA.summarizeFeed(metricsFlockRows.filter(row => row.event_type === 'FEED')),
      received: FA.summarizeFeed(metricsInventoryRows.filter(row =>
        row.movement_type === 'ENTRADA_BODEGA' && row.category === 'ALIMENTO'))
    };
  }

  /* ---------- Gráficas SVG ---------- */

  // Un viewBox más angosto en celulares mantiene legibles los textos de los ejes.
  const chartWidth = () => window.innerWidth < 640 ? 360 : 640;

  function axisDays() {
    const context = metricsContext;
    const stamps = [...metricsRows.map(row => row.createdAt), ...metricsFlockRows.map(row => row.occurred_at)];
    if (!context || !stamps.length) return [];
    const last = Math.min(context.end.getTime() - 1, Date.now());
    const first = Math.max(context.start.getTime(), Math.min(...stamps.map(value => new Date(value).getTime())), last - 29 * DAY_MS);
    const days = [];
    const cursor = new Date(first);
    cursor.setHours(12, 0, 0, 0);
    while (dayKey(cursor) <= dayKey(last) && days.length < 31) {
      days.push(dayKey(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    return days;
  }

  function groupByDay(rows, stamp, value) {
    const totals = new Map();
    rows.forEach(row => {
      const key = dayKey(row[stamp]);
      totals.set(key, (totals.get(key) || 0) + value(row));
    });
    return totals;
  }

  function emptyChart(message) {
    return `<p class="dash-empty">${esc(message)}</p>`;
  }

  function chart(days, series, { type = 'bar', label }) {
    const width = chartWidth(), height = 220, left = 40, right = 8, top = 10, bottom = 24;
    const max = Math.max(...series.flatMap(item => item.values), 0);
    if (!days.length || max <= 0) return emptyChart('Aún no hay datos en este periodo.');
    const ceiling = Math.ceil(max / 4) * 4;
    const plotW = width - left - right;
    const plotH = height - top - bottom;
    const step = plotW / days.length;
    const x = index => left + step * index + step / 2;
    const y = value => top + plotH - value / ceiling * plotH;
    const grid = [0, 0.25, 0.5, 0.75, 1].map(ratio => {
      const value = ceiling * ratio;
      return `<line class="dash-grid" x1="${left}" x2="${width - right}" y1="${y(value)}" y2="${y(value)}"/>
        <text class="dash-axis" x="${left - 6}" y="${y(value) + 3}" text-anchor="end">${esc(fmt(value, value % 1 ? 1 : 0))}</text>`;
    }).join('');
    const every = Math.ceil(days.length / (width < 640 ? 5 : 8));
    const labels = days.map((day, index) => index % every ? '' :
      `<text class="dash-axis" x="${x(index)}" y="${height - 6}" text-anchor="middle">${day.slice(8)}/${day.slice(5, 7)}</text>`).join('');
    let marks = '';
    if (type === 'area') {
      series.forEach(item => {
        const points = item.values.map((value, index) => `${x(index)},${y(value)}`).join(' ');
        marks += `<polygon class="dash-area ${item.tone}" points="${x(0)},${y(0)} ${points} ${x(days.length - 1)},${y(0)}"/>
          <polyline class="dash-line ${item.tone}" points="${points}"/>`;
        marks += item.values.map((value, index) =>
          `<circle class="dash-dot ${item.tone}" cx="${x(index)}" cy="${y(value)}" r="3"><title>${days[index]} · ${esc(item.name)}: ${esc(fmt(value, 2))}</title></circle>`).join('');
      });
    } else {
      const barW = Math.min(22, step * 0.7 / series.length);
      series.forEach((item, position) => {
        marks += item.values.map((value, index) => value <= 0 ? '' :
          `<rect class="dash-bar ${item.tone}" x="${x(index) - barW * series.length / 2 + barW * position}" y="${y(value)}" width="${barW - 1}" height="${y(0) - y(value)}" rx="2"><title>${days[index]} · ${esc(item.name)}: ${esc(fmt(value, 2))}</title></rect>`).join('');
      });
    }
    const legend = series.map(item => `<span><i class="dash-swatch ${item.tone}"></i>${esc(item.name)}</span>`).join('');
    return `<svg viewBox="0 0 ${width} ${height}" class="dash-svg" role="img" aria-label="${esc(label)}">${grid}${marks}${labels}</svg>
      <div class="dash-legend">${legend}</div>`;
  }

  function donut(entries) {
    const total = sum(entries, item => item[1]);
    if (!total) return emptyChart('Aún no hay reportes en este periodo.');
    const tones = ['tone-blue', 'tone-red', 'tone-green', 'tone-amber', 'tone-violet', 'tone-slate'];
    const top = entries.slice(0, 5);
    const rest = total - sum(top, item => item[1]);
    if (rest > 0) top.push(['Otros', rest]);
    let offset = 25;
    const rings = top.map(([name, value], index) => {
      const share = value / total * 100;
      const ring = `<circle class="dash-ring ${tones[index]}" cx="21" cy="21" r="15.915" stroke-dasharray="${share} ${100 - share}" stroke-dashoffset="${offset}"><title>${esc(name)}: ${value}</title></circle>`;
      offset -= share;
      return ring;
    }).join('');
    return `<div class="dash-donut">
      <svg viewBox="0 0 42 42" role="img" aria-label="Distribución de reportes por tipo">${rings}
        <text class="dash-donut-total" x="21" y="21" text-anchor="middle">${total}</text>
        <text class="dash-donut-caption" x="21" y="26" text-anchor="middle">reportes</text></svg>
      <ul>${top.map(([name, value], index) => `<li><i class="dash-swatch ${tones[index]}"></i><span>${esc(name)}</span><strong>${fmt(value / total * 100)} %</strong></li>`).join('')}</ul>
    </div>`;
  }

  function weightChart(items) {
    const series = items.filter(item => item.weighings.length).slice(0, 4);
    if (!series.length) return emptyChart('Registra pesajes para ver la curva de crecimiento.');
    const width = chartWidth(), height = 220, left = 46, right = 10, top = 10, bottom = 24;
    const points = series.map(item => ({
      item,
      values: [[1, 42], ...item.weighings.map(weighing => [
        getFlockCycleAgeDays(item.cycle.started_at, weighing.measured_at), Number(weighing.average_weight_g)
      ])]
    }));
    const maxAge = Math.max(14, ...points.flatMap(line => line.values.map(point => point[0])));
    const maxWeight = Math.ceil(Math.max(...points.flatMap(line => line.values.map(point => point[1]))) / 500) * 500;
    const x = age => left + (age - 1) / (maxAge - 1) * (width - left - right);
    const y = value => top + (height - top - bottom) * (1 - value / maxWeight);
    const tones = ['tone-blue', 'tone-red', 'tone-green', 'tone-amber'];
    const grid = [0, 0.25, 0.5, 0.75, 1].map(ratio => `<line class="dash-grid" x1="${left}" x2="${width - right}" y1="${y(maxWeight * ratio)}" y2="${y(maxWeight * ratio)}"/>
      <text class="dash-axis" x="${left - 6}" y="${y(maxWeight * ratio) + 3}" text-anchor="end">${fmt(maxWeight * ratio)} g</text>`).join('');
    const ages = [1, Math.round(maxAge / 4), Math.round(maxAge / 2), Math.round(maxAge * 3 / 4), maxAge]
      .map(age => `<text class="dash-axis" x="${x(age)}" y="${height - 6}" text-anchor="middle">Día ${age}</text>`).join('');
    const lines = points.map((line, index) => `<polyline class="dash-line ${tones[index]}" points="${line.values.map(([age, value]) => `${x(age)},${y(value)}`).join(' ')}"/>
      ${line.values.slice(1).map(([age, value]) => `<circle class="dash-dot ${tones[index]}" cx="${x(age)}" cy="${y(value)}" r="3.5"><title>${esc(line.item.shedName)} · día ${age}: ${fmt(value)} g</title></circle>`).join('')}`).join('');
    return `<svg viewBox="0 0 ${width} ${height}" class="dash-svg" role="img" aria-label="Peso promedio por edad">${grid}${lines}${ages}</svg>
      <div class="dash-legend">${points.map((line, index) => `<span><i class="dash-swatch ${tones[index]}"></i>${esc(line.item.shedName)} · ${esc(line.item.cycle.name)}</span>`).join('')}</div>`;
  }

  /* ---------- Vistas ---------- */

  const ADVICE = {
    viability: 'Revise ventilación, agua y cama; consulte al veterinario si la mortalidad sube dos días seguidos.',
    density: 'Reduzca aves por m² o amplíe el área útil del galpón.',
    uniformity: 'Verifique espacio de comedero y bebedero y separe las aves rezagadas.',
    incidents: 'Atienda las novedades pendientes y refuerce la bioseguridad.',
    conversion: 'Controle desperdicio de alimento, altura de comederos y robos en bodega.',
    efficiency: 'Mejore la ganancia diaria y la viabilidad antes de la salida.',
    routines: 'Programe las rondas para que cada día quede al menos un reporte.',
    stock: 'Haga el pedido de los insumos que llegaron al mínimo.'
  };

  function scoreView(data) {
    const { score } = data;
    const value = score.score ?? 0;
    const priorities = score.parts.filter(part => part.score !== null && part.score < 80)
      .sort((a, b) => a.score - b.score).slice(0, 3);
    const groups = [['Salud', score.health, 'heart-pulse'], ['Rendimiento', score.performance, 'trending-up'], ['Operación', score.operation, 'clipboard-check']];
    return `<section class="dash-card dash-hero" aria-label="Puntaje de la granja">
      <div class="dash-gauge tone-${score.grade.tone}">
        <svg viewBox="0 0 120 120" role="img" aria-label="Puntaje ${score.score ?? 'sin datos'} de 100">
          <circle class="dash-gauge-track" cx="60" cy="60" r="50"/>
          <circle class="dash-gauge-value" cx="60" cy="60" r="50" stroke-dasharray="${value * 3.1416} 314.16"/>
          <text class="dash-gauge-score" x="60" y="64" text-anchor="middle">${score.score ?? '—'}</text>
          <text class="dash-gauge-caption" x="60" y="82" text-anchor="middle">de 100</text>
        </svg>
        <p><strong>${score.grade.letter}</strong> ${esc(score.grade.label)}</p>
      </div>
      <div class="dash-hero-body">
        <h3>Puntaje de la granja</h3>
        <p class="dash-muted">Indicador interno con ${score.coverage} % de la información disponible. No reemplaza el diagnóstico veterinario.</p>
        <div class="dash-subscores">
          ${groups.map(([label, group, icon]) => `<div>
            <span><i data-lucide="${icon}"></i>${label}</span><strong>${group ?? '—'}</strong>
            <b class="dash-meter tone-${FA.gradeFor(group).tone}"><i style="width:${group ?? 0}%"></i></b>
          </div>`).join('')}
        </div>
        ${priorities.length ? `<div class="dash-priorities"><h4>Qué mejorar primero</h4><ul>${priorities.map(part =>
          `<li><strong>${esc(part.label)} (${part.score})</strong> ${esc(ADVICE[part.id])}</li>`).join('')}</ul></div>` : ''}
        <details class="dash-details"><summary>Ver cómo se calcula</summary><ul>
          ${score.parts.map(part => `<li><span>${esc(part.label)} <em>peso ${part.weight}</em></span><span>${esc(part.detail)}</span><strong>${part.score ?? '—'}</strong></li>`).join('')}
        </ul></details>
      </div>
    </section>`;
  }

  function kpiView(data) {
    const unconverted = Object.entries(data.feed.unconverted)
      .map(([unit, quantity]) => `${fmt(quantity, 2)} ${unit}`).join(' · ');
    const hasFeed = data.feed.kg > 0 || unconverted;
    const cards = [
      ['wheat', 'Alimento registrado', hasFeed ? `${fmt(data.feed.kg, 2)} kg` : 'Sin registros', unconverted ? `Además: ${unconverted} (sin equivalencia)` : 'Consumo del periodo', 'blue'],
      ['package', 'Bultos consumidos', hasFeed ? `≈ ${fmt(data.feed.bags, 2)}` : '—', `Bultos/lonas de ${FA.BAG_KG} kg`, 'amber'],
      ['truck', 'Bultos ingresados', data.received.kg > 0 ? `≈ ${fmt(data.received.bags, 2)}` : '—', 'Entradas de alimento a bodega en el periodo', 'blue'],
      ['bird', 'Aves vivas estimadas', data.active.length ? fmt(data.alive) : '—', data.active.length ? `${data.active.length} lote(s) activo(s)` : 'Sin lotes activos', 'green'],
      ['heart-pulse', 'Viabilidad', data.viability === null ? '—' : `${fmt(data.viability, 2)} %`, `${fmt(data.dead)} aves muertas en ${data.active.length ? 'lotes activos' : 'los lotes'}`, 'red'],
      ['scale', 'Conversión (FCR)', fmt(data.conversion, 2), data.conversion === null ? 'Requiere un pesaje' : 'kg de alimento por kg de ave', 'violet'],
      ['gauge', 'Índice de eficiencia', fmt(data.iee), data.iee === null ? 'Requiere un pesaje' : 'IEE · meta mayor a 350', 'violet'],
      ['ruler', 'Uniformidad', data.uniformity === null ? '—' : `${fmt(data.uniformity, 1)} %`, data.weightG ? `Peso promedio ${fmt(data.weightG)} g` : 'Requiere un pesaje', 'green'],
      ['siren', 'Novedades', fmt(data.incidents), `${fmt(metricsRows.length)} reportes en el periodo`, 'red'],
      ['boxes', 'Movimientos de insumos', fmt(metricsInventoryRows.length), metricsLowStockCount ? `${metricsLowStockCount} insumo(s) en el mínimo` : 'Sin alertas de stock', 'amber']
    ];
    return `<div class="dash-kpis">${cards.map(([icon, label, value, hint, tone]) => `
      <article class="dash-kpi tone-${tone}">
        <span class="dash-kpi-icon"><i data-lucide="${icon}"></i></span>
        <p>${esc(label)}</p><strong>${esc(value)}</strong><small>${esc(hint)}</small>
      </article>`).join('')}</div>`;
  }

  function chartsView(data) {
    const days = axisDays();
    const reports = groupByDay(metricsRows, 'createdAt', () => 1);
    const incidents = groupByDay(metricsRows.filter(row => row.type === 'Novedad'), 'createdAt', () => 1);
    const mortality = groupByDay(metricsFlockRows.filter(row => row.event_type === 'MORTALITY'), 'occurred_at', row => Number(row.quantity));
    const feed = groupByDay(metricsFlockRows.filter(row => row.event_type === 'FEED'), 'occurred_at',
      row => (FA.unitKgFactor(row.unit) || 0) * Number(row.quantity) / FA.BAG_KG);
    let running = 0;
    const cumulative = days.map(day => (running += feed.get(day) || 0));
    const types = new Map();
    metricsRows.forEach(row => {
      const label = row.action.split(':')[0].trim();
      types.set(label, (types.get(label) || 0) + 1);
    });
    const card = (title, body) => `<article class="dash-card"><h3>${esc(title)}</h3>${body}</article>`;
    return `<div class="dash-charts">
      ${card('Actividad diaria', chart(days, [
        { name: 'Reportes', tone: 'tone-blue', values: days.map(day => reports.get(day) || 0) },
        { name: 'Novedades', tone: 'tone-red', values: days.map(day => incidents.get(day) || 0) }
      ], { label: 'Reportes y novedades por día' }))}
      ${card('Reportes por tipo', donut([...types.entries()].sort((a, b) => b[1] - a[1])))}
      ${card('Bultos consumidos (acumulado)', chart(days, [
        { name: 'Bultos de 40 kg', tone: 'tone-amber', values: cumulative.map(value => FA.round(value, 2)) }
      ], { type: 'area', label: 'Bultos consumidos acumulados' }))}
      ${card('Mortalidad diaria', chart(days, [
        { name: 'Aves muertas', tone: 'tone-red', values: days.map(day => mortality.get(day) || 0) }
      ], { label: 'Mortalidad por día' }))}
      ${card('Curva de peso', weightChart(data.analyzed))}
      ${card('Comparativo por galpón', shedComparison(data))}
    </div>`;
  }

  function shedComparison(data) {
    const items = (data.active.length ? data.active : data.analyzed).filter(item => item.mortality !== null);
    if (!items.length) return emptyChart('Registra lotes para comparar galpones.');
    const max = Math.max(1, ...items.map(item => item.mortality));
    return `<ul class="dash-compare">${items.sort((a, b) => b.mortality - a.mortality).slice(0, 8).map(item => `
      <li>
        <span><strong>${esc(item.shedName)}</strong> <em>${esc(item.farmName)}</em></span>
        <b>${fmt(item.mortality, 2)} % mortalidad</b>
        <span class="dash-meter tone-${item.mortality > 5 ? 'critical' : item.mortality > 3 ? 'warning' : 'ok'}"><i style="width:${Math.max(2, item.mortality / max * 100)}%"></i></span>
      </li>`).join('')}</ul>`;
  }

  function cyclesView(data) {
    const items = data.analyzed.slice(0, 12);
    const limit = FA.DENSITY_LIMITS[data.climate];
    const stat = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
    return `<section class="dash-section">
      <header>
        <div><h3>Seguimiento de lotes</h3><p class="dash-muted">Acumulado desde el ingreso de cada lote.</p></div>
        <label class="dash-muted">Clima de la zona
          <select id="dash-climate">${Object.entries(CLIMATE_LABELS).map(([value, label]) =>
            `<option value="${value}"${value === data.climate ? ' selected' : ''}>${label} (≤ ${FA.DENSITY_LIMITS[value]} aves/m²)</option>`).join('')}</select>
        </label>
      </header>
      ${cycleData.notice ? `<p class="dash-notice">${esc(cycleData.notice)}</p>` : ''}
      ${items.length ? `<div class="dash-cycles">${items.map(item => `
        <article class="dash-card">
          <div class="dash-cycle-head">
            <div><h4>${esc(item.shedName)} · ${esc(item.cycle.name)}</h4><p class="dash-muted">${esc(item.farmName)} · Día ${item.age}</p></div>
            <span class="dash-badge ${item.closed ? '' : 'tone-ok'}">${item.closed ? 'Cerrado' : 'Activo'}</span>
          </div>
          <dl>
            ${stat('Aves', `${fmt(item.alive)} / ${fmt(item.initial)}`)}
            ${stat('Mortalidad', `${fmt(item.mortality, 2)} %`)}
            ${stat('Densidad', item.density === null ? '—' : `<span class="${item.density > limit ? 'dash-bad' : ''}">${fmt(item.density, 1)} /m²</span>`)}
            ${stat('Bultos', fmt(item.feed.bags, 2))}
            ${stat('Consumo (7 d)', item.gramsPerBirdDay === null ? '—' : `${fmt(item.gramsPerBirdDay)} g/ave/día`)}
            ${stat('Peso prom.', item.weightG ? `${fmt(item.weightG)} g` : '—')}
            ${stat('Ganancia', item.dailyGain === null ? '—' : `${fmt(item.dailyGain, 1)} g/día`)}
            ${stat('FCR', fmt(item.conversion, 2))}
            ${stat('IEE', fmt(item.iee))}
          </dl>
          ${item.incompleteFeed ? '<p class="dash-notice">El alimento registrado es muy bajo para el peso medido: revise que todos los suministros estén reportados.</p>' : ''}
          ${item.closed ? '' : `<button type="button" class="btn-outline rounded-xl px-3 py-2 text-xs" data-dash-weigh="${esc(item.cycle.id)}">Registrar pesaje</button>`}
        </article>`).join('')}</div>` : emptyChart(cycleData.loading ? 'Cargando lotes…' : 'No hay lotes en este periodo. Registra el ingreso de pollitos desde el galpón.')}
    </section>`;
  }

  /* ---------- Calculadoras ---------- */

  const field = (name, label, attributes = '') =>
    `<label>${label}<input name="${name}" type="number" step="any" min="0" inputmode="decimal" ${attributes}></label>`;

  const CALCULATORS = [
    {
      id: 'capacity', icon: 'layout-grid', title: 'Densidad y equipos',
      fields: `${field('area', 'Área útil (m²)')}${field('birds', 'Aves a alojar')}
        <label>Clima<select name="climate">${Object.entries(CLIMATE_LABELS).map(([value, label]) => `<option value="${value}"${value === 'templado' ? ' selected' : ''}>${label}</option>`).join('')}</select></label>`,
      compute(values) {
        const max = FA.capacity(values.area, values.climate);
        const birds = values.birds || max;
        const equipment = FA.equipment(birds);
        if (!equipment) return null;
        return [
          max !== null ? ['Capacidad máxima', `${fmt(max)} aves`] : null,
          values.area && values.birds ? ['Densidad', `${fmt(FA.density(values.birds, values.area), 1)} aves/m²`, values.birds > max ? 'bad' : ''] : null,
          ['Comederos (1 por 40)', fmt(equipment.feeders)],
          ['Bebederos (1 por 80)', fmt(equipment.drinkers)]
        ];
      }
    },
    {
      id: 'thermal', icon: 'thermometer-sun', title: 'Estrés calórico (ITH)',
      fields: `${field('temperature', 'Temperatura (°C)', 'min="-10"')}${field('humidity', 'Humedad relativa (%)', 'max="100"')}`,
      compute(values) {
        const result = FA.thermalIndex(values.temperature, values.humidity);
        return result && [['ITH', fmt(result.value, 1), result.level === 'ok' ? 'good' : 'bad'], ['Acción', result.label]];
      }
    },
    {
      id: 'budget', icon: 'calculator', title: 'Presupuesto de alimento',
      fields: `${field('birds', 'Aves')}${field('grams', 'Consumo (g/ave/día)')}${field('days', 'Días')}${field('price', 'Precio por bulto (COP, opcional)')}`,
      compute(values) {
        const bags = FA.bagsRequired(values.grams, values.birds, values.days);
        if (bags === null) return null;
        return [
          ['Alimento', `${fmt(bags * FA.BAG_KG, 1)} kg`],
          ['Bultos a pedir', fmt(Math.ceil(bags))],
          values.price ? ['Costo estimado', `$ ${fmt(Math.ceil(bags) * values.price)}`] : null
        ];
      }
    },
    {
      id: 'weights', icon: 'scale', title: 'Uniformidad de pesaje',
      fields: '<label class="dash-wide">Pesos de la muestra (g o kg, separados por espacio)<textarea name="weights" rows="3" placeholder="1850 1920 2010 1780"></textarea></label>',
      compute(values) {
        const stats = FA.weightStats(FA.parseWeights(values.weights));
        return stats && [
          ['Muestra', `${stats.sampleSize} aves`], ['Peso promedio', `${fmt(stats.averageG)} g`],
          ['Uniformidad ±10 %', `${fmt(stats.uniformityPct, 1)} %`, stats.uniformityPct >= 80 ? 'good' : 'bad'],
          ['Coeficiente de variación', `${fmt(stats.cvPct, 1)} %`]
        ];
      }
    },
    {
      id: 'layers', icon: 'egg', title: 'Postura (ponedoras)',
      fields: `${field('eggs', 'Huevos del día')}${field('liveHens', 'Gallinas vivas')}${field('housedHens', 'Gallinas alojadas')}
        ${field('totalEggs', 'Huevos del periodo')}${field('eggWeightG', 'Peso del huevo (g)')}${field('feedKg', 'Alimento del periodo (kg)')}`,
      compute(values) {
        const result = FA.layerIndicators(values);
        const rows = [
          ['% de postura', result.layingPct, ' %'], ['Huevo/ave alojada (día)', result.henHousedPct, ' %'],
          ['Huevos por ave alojada', result.eggsPerHoused, ''], ['Masa de huevo', result.eggMassG, ' g/ave/día'],
          ['Kg alimento/docena', result.feedPerDozen, ''], ['Conversión (kg/kg huevo)', result.feedPerEggKg, '']
        ].filter(([, value]) => value !== null).map(([label, value, unit]) => [label, `${fmt(value, 2)}${unit}`]);
        return rows.length ? rows : null;
      }
    },
    {
      id: 'audit', icon: 'shield-check', title: 'Auditoría de bultos (antirrobo)',
      fields: `${field('initial', 'Inventario inicial (bultos)')}${field('received', 'Recibidos')}${field('consumed', 'Consumidos')}
        ${field('transferred', 'Trasladados')}${field('waste', 'Mermas registradas')}${field('physical', 'Conteo físico')}${field('emptyBags', 'Lonas vacías entregadas')}`,
      compute(values) {
        if (values.initial === null && values.received === null) return null;
        const result = FA.inventoryAudit(Object.fromEntries(Object.entries(values)
          .map(([key, value]) => [key, value === null && !['physical', 'emptyBags'].includes(key) ? 0 : value])));
        return [
          ['Deberían quedar', `${fmt(result.expected, 2)} bultos`],
          result.gap === null ? null : ['Faltante', `${fmt(result.gap, 2)} bultos`, result.gap > 0.01 ? 'bad' : 'good'],
          result.bagGap === null ? null : ['Lonas sin entregar', fmt(result.bagGap, 2), result.bagGap > 0.01 ? 'bad' : 'good'],
          result.alert ? ['Alerta', 'Hay diferencias: verifique la bodega antes de cerrar el turno.', 'bad'] : null
        ];
      }
    }
  ];

  function renderCalculators() {
    const root = $('metrics-calculators');
    if (!root || root.childElementCount) return;
    root.innerHTML = `<header><div><h3>Calculadoras de campo</h3>
      <p class="dash-muted">Funcionan sin guardar datos. Los rangos son orientativos; siga la guía de su línea genética.</p></div></header>
      <div class="dash-calculators">${CALCULATORS.map(item => `
        <details class="dash-card" data-calculator="${item.id}">
          <summary><i data-lucide="${item.icon}"></i>${item.title}</summary>
          <form novalidate>${item.fields}</form>
          <dl class="dash-result" aria-live="polite"><p class="dash-muted">Complete los datos.</p></dl>
        </details>`).join('')}</div>`;
    root.addEventListener('submit', event => event.preventDefault());
    root.addEventListener('input', event => {
      const card = event.target.closest('[data-calculator]');
      if (!card) return;
      const calculator = CALCULATORS.find(item => item.id === card.dataset.calculator);
      const values = {};
      card.querySelectorAll('[name]').forEach(input => {
        values[input.name] = input.type === 'number'
          ? (input.value === '' || Number(input.value) < Number(input.min || 0) ? null : Number(input.value))
          : input.value;
      });
      const rows = (calculator.compute(values) || []).filter(Boolean);
      card.querySelector('.dash-result').innerHTML = rows.length
        ? rows.map(([label, value, tone]) => `<div class="${tone ? `dash-${tone}` : ''}"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')
        : '<p class="dash-muted">Complete los datos.</p>';
    });
  }

  /* ---------- Render principal ---------- */

  function paint() {
    const root = $('metrics-dashboard');
    if (!root) return;
    const data = summarize();
    const detailsOpen = root.querySelector('.dash-details')?.open;
    root.innerHTML = scoreView(data) + kpiView(data) + chartsView(data) + cyclesView(data);
    if (detailsOpen) root.querySelector('.dash-details').open = true;
    $('dash-climate')?.addEventListener('change', event => {
      localStorage.setItem(climateStorageKey(), event.target.value);
      paint();
    });
    if (window.lucide) lucide.createIcons();
  }

  async function render() {
    renderCalculators();
    const context = metricsContext;
    if (!context) {
      cycleData = { requestId: null, cycles: [], events: [], weighings: [], notice: '', loading: false };
      paint();
      return;
    }
    if (cycleData.requestId === context.requestId) {
      paint();
      return;
    }
    cycleData = { requestId: context.requestId, cycles: [], events: [], weighings: [], notice: '', loading: true };
    paint();
    const loaded = await loadCycleData(context);
    if (metricsContext?.requestId !== loaded.requestId) return;
    cycleData = loaded;
    paint();
  }

  /* ---------- Registro de pesajes ---------- */

  function openWeighing(cycle) {
    weighingCycle = cycle;
    const form = $('flock-weighing-form');
    form.reset();
    $('flock-weighing-title').textContent = `${cycle.shedName} · ${cycle.name}`;
    $('flock-weighing-summary').textContent = 'Pese al menos 30 aves de distintos puntos del galpón.';
    $('flock-weighing-error').textContent = '';
    openModal('modal-flock-weighing');
  }

  function readWeighing() {
    return FA.weightStats(FA.parseWeights($('flock-weighing-values').value));
  }

  async function saveWeighing(event) {
    event.preventDefault();
    const error = $('flock-weighing-error');
    const button = $('flock-weighing-save');
    const stats = readWeighing();
    error.textContent = '';
    if (!weighingCycle || !stats) {
      error.textContent = 'Digite los pesos de la muestra.';
      return;
    }
    if (stats.averageG < 20 || stats.averageG > 15000) {
      error.textContent = 'El peso promedio debe estar entre 20 g y 15 kg.';
      return;
    }
    button.disabled = true;
    const { error: insertError } = await supabaseClient.from('flock_weighings').insert({
      cycle_id: weighingCycle.id,
      farm_id: weighingCycle.farmId,
      shed_id: weighingCycle.shedId,
      sample_size: stats.sampleSize,
      average_weight_g: stats.averageG,
      within_10_count: stats.within10Count
    });
    button.disabled = false;
    if (insertError) {
      error.textContent = isMissingMigrationFeature(insertError)
        ? 'Falta aplicar la migración de pesajes en Supabase.'
        : `No se pudo guardar: ${insertError.message}`;
      return;
    }
    closeModal('modal-flock-weighing');
    showToast(`Pesaje guardado: ${fmt(stats.averageG)} g promedio, uniformidad ${fmt(stats.uniformityPct, 1)} %.`);
    if (!$('tab-metrics').classList.contains('hidden')) loadMetrics();
  }

  function init() {
    $('metrics-dashboard')?.addEventListener('click', event => {
      const button = event.target.closest('[data-dash-weigh]');
      if (!button) return;
      const item = cycleData.cycles.find(cycle => cycle.id === button.dataset.dashWeigh);
      if (!item) return;
      openWeighing({
        id: item.id, farmId: item.farm_id, shedId: item.shed_id, name: item.name,
        shedName: db.sheds.find(shed => shed.id === item.shed_id)?.name || 'Galpón'
      });
    });
    $('shed-cycle-weigh')?.addEventListener('click', () => {
      const cycle = db.flockCycles.find(item => item.shedId === currentShedDetailId && item.status === 'active');
      if (!cycle) return;
      openWeighing({ ...cycle, shedName: db.sheds.find(shed => shed.id === cycle.shedId)?.name || 'Galpón' });
    });
    $('flock-weighing-form')?.addEventListener('submit', saveWeighing);
    $('flock-weighing-values')?.addEventListener('input', () => {
      const stats = readWeighing();
      $('flock-weighing-summary').textContent = stats
        ? `${stats.sampleSize} aves · promedio ${fmt(stats.averageG)} g · uniformidad ${fmt(stats.uniformityPct, 1)} %`
        : 'Pese al menos 30 aves de distintos puntos del galpón.';
    });
  }

  init();
  window.MackDashboard = { render };
})();
