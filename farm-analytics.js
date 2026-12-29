/* ==========================================================================
   Fórmulas zootécnicas y de auditoría (Mejoras 3). Funciones puras: sin DOM ni red.
   Disponible como window.FarmAnalytics en la web y vía require() en las pruebas.
   ========================================================================== */
(function attach(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FarmAnalytics = api;
})(typeof window !== 'undefined' ? window : globalThis, function buildAnalytics() {
  const BAG_KG = 40;
  const DENSITY_LIMITS = { calido: 10, templado: 12, frio: 14 };
  const UNIT_TO_KG = {
    kg: 1, kgs: 1, kilo: 1, kilos: 1, kilogramo: 1, kilogramos: 1,
    g: 0.001, gr: 0.001, gramo: 0.001, gramos: 0.001,
    bulto: BAG_KG, bultos: BAG_KG, lona: BAG_KG, lonas: BAG_KG,
    saco: BAG_KG, sacos: BAG_KG, costal: BAG_KG, costales: BAG_KG,
    arroba: 12.5, arrobas: 12.5, tonelada: 1000, toneladas: 1000, ton: 1000
  };

  const isNumber = value => value !== null && value !== '' && Number.isFinite(Number(value));
  const positive = value => isNumber(value) && Number(value) > 0;
  const round = (value, decimals = 2) => {
    if (!isNumber(value)) return null;
    const factor = 10 ** decimals;
    return Math.round(Number(value) * factor) / factor;
  };
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function unitKgFactor(unit) {
    const key = String(unit || '').trim().toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\.$/, '')
      .replace(/\s*(de)?\s*40\s*kg$/, '');
    return Object.prototype.hasOwnProperty.call(UNIT_TO_KG, key) ? UNIT_TO_KG[key] : null;
  }

  /** Suma consumos con unidades mixtas; lo que no se puede convertir se informa aparte. */
  function summarizeFeed(entries) {
    let kg = 0;
    const unconverted = {};
    (entries || []).forEach(entry => {
      const quantity = Number(entry?.quantity) || 0;
      const factor = unitKgFactor(entry?.unit);
      if (factor === null) {
        const unit = String(entry?.unit || 'unidad');
        unconverted[unit] = (unconverted[unit] || 0) + quantity;
      } else {
        kg += quantity * factor;
      }
    });
    return { kg: round(kg, 3), bags: round(kg / BAG_KG, 2), unconverted };
  }

  const mortalityPct = (dead, initial) => positive(initial) ? round(Number(dead) / initial * 100) : null;
  const viabilityPct = (dead, initial) => {
    const mortality = mortalityPct(dead, initial);
    return mortality === null ? null : round(100 - mortality);
  };
  const density = (birds, areaM2) => positive(areaM2) && isNumber(birds) ? round(birds / areaM2) : null;
  const feedPerBirdDayG = (feedKg, birds, days = 1) =>
    positive(birds) && positive(days) && isNumber(feedKg) ? round(feedKg * 1000 / birds / days, 1) : null;
  const fcr = (feedKg, liveWeightKg) => positive(feedKg) && positive(liveWeightKg)
    ? round(feedKg / liveWeightKg) : null;
  const dailyGainG = (finalG, ageDays, initialG = 42) =>
    positive(finalG) && positive(ageDays) ? round((finalG - initialG) / ageDays, 1) : null;
  const efficiencyIndex = (viability, weightKg, ageDays, conversion) =>
    [viability, weightKg, ageDays, conversion].every(positive)
      ? round(viability * weightKg / (ageDays * conversion) * 100, 1) : null;
  const bagsRequired = (gramsPerBird, birds, days = 1) =>
    positive(gramsPerBird) && positive(birds) && positive(days)
      ? round(gramsPerBird * birds * days / (BAG_KG * 1000), 2) : null;
  const equipment = birds => positive(birds)
    ? { feeders: Math.ceil(birds / 40), drinkers: Math.ceil(birds / 80) } : null;
  const capacity = (areaM2, climate) =>
    positive(areaM2) ? Math.floor(areaM2 * (DENSITY_LIMITS[climate] || DENSITY_LIMITS.templado)) : null;

  function thermalIndex(temperatureC, humidityPct) {
    if (!isNumber(temperatureC) || !isNumber(humidityPct) || humidityPct < 0 || humidityPct > 100) return null;
    const t = Number(temperatureC);
    const value = round(0.8 * t + (humidityPct / 100) * (t - 14.4) + 46.4, 1);
    if (value >= 84) return { value, level: 'critical', label: 'Riesgo crítico: ventile, nebulice y suspenda el alimento en horas calientes.' };
    if (value >= 78) return { value, level: 'warning', label: 'Alerta: aumente la ventilación y revise el agua.' };
    return { value, level: 'ok', label: 'Confort térmico.' };
  }

  /** Acepta pesos en gramos o kg separados por espacio, coma con espacio, punto y coma o salto de línea. */
  function parseWeights(text) {
    return String(text || '')
      .split(/[\s;]+|,(?=\s)/)
      .map(token => token.replace(/,$/, '').replace(',', '.').trim())
      .filter(Boolean)
      .map(Number)
      .filter(value => Number.isFinite(value) && value > 0)
      .map(value => value < 15 ? value * 1000 : value);
  }

  function weightStats(weightsG) {
    const values = (weightsG || []).filter(positive).map(Number);
    if (!values.length) return null;
    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    const within = values.filter(value => Math.abs(value - average) <= average * 0.1).length;
    const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / values.length;
    return {
      sampleSize: values.length,
      averageG: round(average, 1),
      within10Count: within,
      uniformityPct: round(within / values.length * 100, 1),
      cvPct: round(Math.sqrt(variance) / average * 100, 1)
    };
  }

  function layerIndicators({ eggs, liveHens, housedHens, totalEggs, eggWeightG, feedKg }) {
    const layingPct = positive(liveHens) && isNumber(eggs) ? round(eggs / liveHens * 100) : null;
    const dozens = positive(totalEggs) ? totalEggs / 12 : null;
    const eggKg = positive(totalEggs) && positive(eggWeightG) ? totalEggs * eggWeightG / 1000 : null;
    return {
      layingPct,
      henHousedPct: positive(housedHens) && isNumber(eggs) ? round(eggs / housedHens * 100) : null,
      eggsPerHoused: positive(housedHens) && isNumber(totalEggs) ? round(totalEggs / housedHens, 1) : null,
      eggMassG: layingPct !== null && positive(eggWeightG) ? round(layingPct * eggWeightG / 100, 1) : null,
      feedPerDozen: positive(feedKg) && dozens ? round(feedKg / dozens) : null,
      feedPerEggKg: positive(feedKg) && eggKg ? round(feedKg / eggKg) : null
    };
  }

  /** Conciliación de bodega en bultos de 40 kg. */
  function inventoryAudit({ initial = 0, received = 0, consumed = 0, transferred = 0, waste = 0, physical = null, emptyBags = null }) {
    const available = Number(initial) + Number(received);
    const expected = available - (Number(consumed) + Number(transferred) + Number(waste));
    const gap = isNumber(physical) ? expected - Number(physical) : null;
    const bagGap = isNumber(emptyBags) ? Number(consumed) - Number(emptyBags) : null;
    return {
      expected: round(expected),
      gap: round(gap),
      wastePct: gap === null || available <= 0 ? null : round(gap / available * 100),
      bagGap: round(bagGap),
      alert: (gap !== null && gap > 0.01) || (bagGap !== null && bagGap > 0.01)
    };
  }

  // Puntaje lineal: 100 en el valor ideal, 0 en el límite.
  const linear = (value, ideal, limit) => Math.round(clamp((value - limit) / (ideal - limit), 0, 1) * 100);

  /**
   * Puntaje 0–100 de la granja. Solo puntúan los indicadores con datos; `coverage`
   * indica qué parte del peso total tiene información real.
   */
  function scoreFarm(input) {
    const definitions = [
      ['viability', 'Viabilidad del lote', 25, 'health', () => {
        if (!isNumber(input.mortalityPct)) return null;
        // Meta orientativa: hasta 5 % al día 42, proporcional a la edad (mínimo 1 %).
        const target = clamp(5 * (Number(input.ageDays) || 42) / 42, 1, 5);
        return [linear(input.mortalityPct, target, target * 3), `Mortalidad ${round(input.mortalityPct)} % · meta ≤ ${round(target, 1)} %`];
      }],
      ['density', 'Densidad de alojamiento', 10, 'health', () => isNumber(input.density)
        ? [linear(input.density, input.densityLimit || 12, (input.densityLimit || 12) + 6), `${round(input.density, 1)} aves/m² · máx. ${input.densityLimit || 12}`] : null],
      ['uniformity', 'Uniformidad de peso', 10, 'health', () => isNumber(input.uniformityPct)
        ? [linear(input.uniformityPct, 85, 55), `${round(input.uniformityPct, 1)} % dentro de ±10 % · meta ≥ 85 %`] : null],
      ['incidents', 'Novedades sanitarias y de seguridad', 10, 'health', () => isNumber(input.incidents) && positive(input.reports)
        ? [linear(input.incidents / input.reports, 0.02, 0.25), `${input.incidents} novedades en ${input.reports} reportes`] : null],
      ['conversion', 'Conversión alimenticia (FCR)', 15, 'performance', () => positive(input.fcr)
        ? [linear(input.fcr, 1.65, 2.3), `FCR ${round(input.fcr)} · meta ≤ 1,65`] : null],
      ['efficiency', 'Índice de eficiencia (IEE)', 10, 'performance', () => positive(input.iee)
        ? [linear(input.iee, 350, 200), `IEE ${round(input.iee, 0)} · meta > 350`] : null],
      ['routines', 'Constancia operativa', 12, 'operation', () => positive(input.elapsedDays) && isNumber(input.daysWithReports)
        ? [linear(input.daysWithReports / input.elapsedDays, 0.95, 0.3), `${input.daysWithReports} de ${input.elapsedDays} días con reportes`] : null],
      ['stock', 'Inventario sobre el mínimo', 8, 'operation', () => positive(input.trackedItems) && isNumber(input.lowStockItems)
        ? [linear(input.lowStockItems / input.trackedItems, 0, 0.5), `${input.lowStockItems} de ${input.trackedItems} insumos en el mínimo`] : null]
    ];
    const parts = definitions.map(([id, label, weight, group, evaluate]) => {
      const result = evaluate();
      return { id, label, weight, group, score: result ? result[0] : null, detail: result ? result[1] : 'Sin datos suficientes' };
    });
    const average = list => {
      const scored = list.filter(part => part.score !== null);
      const weight = scored.reduce((sum, part) => sum + part.weight, 0);
      return weight ? Math.round(scored.reduce((sum, part) => sum + part.score * part.weight, 0) / weight) : null;
    };
    const totalWeight = parts.reduce((sum, part) => sum + part.weight, 0);
    const coveredWeight = parts.filter(part => part.score !== null).reduce((sum, part) => sum + part.weight, 0);
    const score = average(parts);
    return {
      score,
      grade: gradeFor(score),
      health: average(parts.filter(part => part.group === 'health')),
      performance: average(parts.filter(part => part.group === 'performance')),
      operation: average(parts.filter(part => part.group === 'operation')),
      coverage: Math.round(coveredWeight / totalWeight * 100),
      parts
    };
  }

  function gradeFor(score) {
    if (score === null) return { letter: '—', label: 'Sin datos', tone: 'neutral' };
    if (score >= 90) return { letter: 'A', label: 'Excelente', tone: 'ok' };
    if (score >= 75) return { letter: 'B', label: 'Bueno', tone: 'ok' };
    if (score >= 60) return { letter: 'C', label: 'Por mejorar', tone: 'warning' };
    return { letter: 'D', label: 'Crítico', tone: 'critical' };
  }

  return {
    BAG_KG, DENSITY_LIMITS, unitKgFactor, summarizeFeed, mortalityPct, viabilityPct, density,
    feedPerBirdDayG, fcr, dailyGainG, efficiencyIndex, bagsRequired, equipment, capacity,
    thermalIndex, parseWeights, weightStats, layerIndicators, inventoryAudit, scoreFarm, gradeFor, round
  };
});
