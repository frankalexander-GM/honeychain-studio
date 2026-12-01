/* ═══════════════════════════════════════════════════════════════
   HoneyChain Studio — lógica de la demo
   EVM local (simulador) + MetaMask opcional + informe off-chain
   ═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const { HoneyChainSim, ChainRevert, sha256Hex, buildLabPayload } = window.HoneyChain;

  const ADDRESSES = {
    coop: '0x5a1f7c2e9d3b48a0f6c2e7b9d4a18c3f5e70b2d6',
    lab: '0x8e2d4b6f0a3c5e9d1f7b2a8c4e6d0f3b5a9c1e7d',
    buyer: '0xb4d7f1a3c5e90b2d6f8a4c1e3b7d5a9f0c2e6b8d',
  };

  const ROLE_META = {
    coop: { name: 'Cooperativa', panel: 'coop' },
    lab: { name: 'Laboratorio', panel: 'lab' },
    buyer: { name: 'Comprador', panel: 'buyer' },
  };

  const STATE_META = {
    0: { label: 'Sin lote', cls: 's-none', text: 'Aún no hay lote registrado en el contrato.' },
    1: { label: 'Pendiente de análisis', cls: 's-pending', text: 'El lote espera el envío de los 3 valores físico-químicos por el laboratorio.' },
    2: { label: 'Certificado ✓', cls: 's-certified', text: 'El contrato validó las 3 reglas: humedad, HMF y δ¹³C dentro de rango.' },
    3: { label: 'Rechazado / Adulterado', cls: 's-rejected', text: 'Al menos un parámetro incumple el límite: la compra quedó bloqueada.' },
  };

  const ABI = [
    'function submitBatch(string name_, uint32 kg_)',
    'function submitLabResults(uint16 humidityX10_, uint16 hmfX10_, int256 deltaC13X10_, bytes32 reportHash_, bytes32 labSignature_, uint64 timestamp_)',
    'function acceptBatch()',
    'function batchName() view returns (string)',
    'function batchKg() view returns (uint32)',
    'function state() view returns (uint8)',
    'function purchased() view returns (bool)',
    'function results() view returns (uint16 humidityX10, uint16 hmfX10, int256 deltaC13X10, bytes32 reportHash, bytes32 labSignature, uint64 timestamp)',
    'function humidityOk() view returns (bool)',
    'function hmfOk() view returns (bool)',
    'function deltaC13Ok() view returns (bool)',
    'function coop() view returns (address)',
    'function lab() view returns (address)',
    'function buyer() view returns (address)',
    'event BatchSubmitted(string batchName, uint32 kg, address indexed coop)',
    'event LabResultsVerified(uint16 humidityX10, uint16 hmfX10, int256 deltaC13X10, bool humidityOk, bool hmfOk, bool deltaC13Ok)',
    'event CertificateIssued(string batchName, bytes32 reportHash, bytes32 labSignature, uint64 timestamp)',
    'event BatchRejected(string batchName, string failedRule, bytes32 reportHash)',
    'event PurchaseConfirmed(address indexed buyer, string batchName, uint32 kg)',
  ];

  const PRESETS = {
    pure: {
      hum: 17.8,
      hmf: 18.5,
      delta: -26.2,
      floral: 'Multifloral de páramo · Cundinamarca',
      notes: 'Perfil isotópico consistente con néctar floral de páramo. Sin residuos de jarabes C4.',
      label: 'Miel 100 % pura',
    },
    fake: {
      hum: 18.2,
      hmf: 22.0,
      delta: -19.4,
      floral: 'Mezcla comercial · origen declarado: flores silvestres',
      notes: 'δ13C anómalo: indica mezcla con azúcares C4 (jarabe de maíz). Se recomienda rechazo y retención del lote.',
      label: 'Miel adulterada con jarabe',
    },
  };

  const CHROMATOGRAPHY = {
    pure: [
      { name: 'Glucosa', pct: 34.2 },
      { name: 'Fructosa', pct: 40.1 },
      { name: 'Sacarosa', pct: 0.4 },
      { name: 'Maltosa', pct: 1.3 },
    ],
    fake: [
      { name: 'Glucosa', pct: 38.5 },
      { name: 'Fructosa', pct: 33.2 },
      { name: 'Sacarosa', pct: 11.8, flag: true },
      { name: 'Maltosa', pct: 3.4 },
    ],
  };

  const SPECTRUM = {
    pure: [
      { x: 0.12, y: 0.22 }, { x: 0.2, y: 0.36 }, { x: 0.3, y: 0.86 }, { x: 0.4, y: 0.5 },
      { x: 0.5, y: 0.66 }, { x: 0.62, y: 0.44 }, { x: 0.72, y: 0.58 }, { x: 0.82, y: 0.3 }, { x: 0.9, y: 0.16 },
    ],
    fake: [
      { x: 0.12, y: 0.22 }, { x: 0.2, y: 0.36 }, { x: 0.3, y: 0.8 }, { x: 0.4, y: 0.48 },
      { x: 0.5, y: 0.6 }, { x: 0.58, y: 0.62 }, { x: 0.61, y: 0.96, flag: true }, { x: 0.65, y: 0.5 },
      { x: 0.72, y: 0.58 }, { x: 0.82, y: 0.3 }, { x: 0.9, y: 0.16 },
    ],
  };

  const S = {
    mode: 'local',
    role: 'coop',
    busy: false,
    chain: {
      exists: false,
      name: '',
      kg: 0,
      state: 0,
      purchased: false,
      results: null,
      humOk: null,
      hmfOk: null,
      d13cOk: null,
      reason: '',
      actors: null,
    },
    report: null,
    verify: null,
    highlight: null,
    mm: { provider: null, signer: null, contract: null, account: '', chainId: 0 },
    lines: [],
    lineEls: [],
  };

  const sim = new HoneyChainSim(ADDRESSES);
  const $ = (id) => document.getElementById(id);

  const els = {
    roleSwitch: $('roleSwitch'),
    mmBar: $('mmBar'),
    mmAddress: $('mmAddress'),
    mmContract: $('mmContract'),
    mmStatus: $('mmStatus'),
    btnConnect: $('btnConnect'),
    flowSteps: $('flowSteps'),
    flowGuide: $('flowGuide'),
    stateBadge: $('stateBadge'),
    stateText: $('stateText'),
    batchLabel: $('batchLabel'),
    addrCoop: $('addrCoop'),
    addrLab: $('addrLab'),
    addrBuyer: $('addrBuyer'),
    humVal: $('humVal'),
    humFlag: $('humFlag'),
    hmfVal: $('hmfVal'),
    hmfFlag: $('hmfFlag'),
    d13cVal: $('d13cVal'),
    d13cFlag: $('d13cFlag'),
    certCard: $('certCard'),
    certState: $('certState'),
    certEmpty: $('certEmpty'),
    certBody: $('certBody'),
    certHash: $('certHash'),
    certTime: $('certTime'),
    certSig: $('certSig'),
    certPurchase: $('certPurchase'),
    evmLog: $('evmLog'),
    evmCount: $('evmCount'),
    presetPure: $('presetPure'),
    presetFake: $('presetFake'),
    activeRoleName: $('activeRoleName'),
    signerAddr: $('signerAddr'),
    batchInput: $('batchInput'),
    kgInput: $('kgInput'),
    btnRegister: $('btnRegister'),
    humInput: $('humInput'),
    hmfInput: $('hmfInput'),
    deltaInput: $('deltaInput'),
    floralInput: $('floralInput'),
    notesInput: $('notesInput'),
    btnCertify: $('btnCertify'),
    buyerHint: $('buyerHint'),
    btnBuy: $('btnBuy'),
    buyLabel: $('buyLabel'),
    btnDownload: $('btnDownload'),
    btnVerify: $('btnVerify'),
    verifyEmpty: $('verifyEmpty'),
    verifyList: $('verifyList'),
    vHashFlag: $('vHashFlag'),
    vSigFlag: $('vSigFlag'),
    vSize: $('vSize'),
    reportEmpty: $('reportEmpty'),
    reportDoc: $('reportDoc'),
    reportTag: $('reportTag'),
    docReportId: $('docReportId'),
    docMeta: $('docMeta'),
    docBatch: $('docBatch'),
    docFloral: $('docFloral'),
    docAnalyst: $('docAnalyst'),
    docSeal: $('docSeal'),
    docParams: $('docParams'),
    docSpectrumNote: $('docSpectrumNote'),
    spectrum: $('spectrum'),
    docNotes: $('docNotes'),
    docHash: $('docHash'),
    docSig: $('docSig'),
    btnCode: $('btnCode'),
    btnReset: $('btnReset'),
    codeModal: $('codeModal'),
    solCode: $('solCode'),
    btnCopyCode: $('btnCopyCode'),
    btnDownloadSol: $('btnDownloadSol'),
    btnCloseCode: $('btnCloseCode'),
    toasts: $('toasts'),
  };

  const actorPanels = document.querySelectorAll('.actor-panel');
  const rolePills = document.querySelectorAll('.role-pill');
  const modeBtns = document.querySelectorAll('.seg-btn');

  const WAIT = (ms) => new Promise((r) => setTimeout(r, ms));
  const fmt1 = (x10) => (Number(x10) / 10).toFixed(1);
  const nOf = (v) => (typeof v === 'bigint' ? Number(v) : v);
  const short = (h) => (!h ? '—' : h.length > 16 ? h.slice(0, 10) + '…' + h.slice(-6) : h);
  const fmtNum = (n) => Number(n).toLocaleString('es-CO');
  const nowClock = () => {
    const d = new Date();
    const p = (x) => String(x).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };
  const formatStamp = (ts) => {
    const d = new Date(ts * 1000);
    const p = (x) => String(x).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };
  const escapeHtml = (s) =>
    String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const readNum = (el) => Number(String(el.value).replace(',', '.').trim());

  /* ───────────────────────── UI básica ───────────────────────── */

  function setRole(role) {
    S.role = role;
    rolePills.forEach((b) => b.classList.toggle('is-active', b.dataset.role === role));
    els.activeRoleName.textContent = ROLE_META[role].name;
    actorPanels.forEach((p) => {
      p.hidden = p.dataset.panel !== role;
    });
    document.querySelectorAll('.actor-row').forEach((row) => {
      row.classList.toggle('is-active', row.dataset.roleRow === role);
    });
    renderSigner();
    renderBuyer();
    renderFlow();
  }

  function setMode(mode) {
    S.mode = mode;
    modeBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.mode === mode));
    els.mmBar.hidden = mode !== 'metamask';
    renderSigner();
    renderBuyer();
    if (mode === 'metamask' && !window.ethereum) {
      els.mmStatus.textContent = 'MetaMask no detectado en este navegador.';
    }
  }

  function renderSigner() {
    const actors = S.chain.actors || ADDRESSES;
    if (S.mode === 'metamask') {
      els.signerAddr.textContent = S.mm.account || 'wallet no conectada';
    } else {
      els.signerAddr.textContent = actors[S.role];
    }
  }

  function renderAddresses() {
    const actors = S.chain.actors || ADDRESSES;
    els.addrCoop.textContent = actors.coop;
    els.addrLab.textContent = actors.lab;
    els.addrBuyer.textContent = actors.buyer;
  }

  function toast(title, msg, type) {
    const icons = { success: '✓', error: '✕', warn: '!', info: 'i' };
    const el = document.createElement('div');
    el.className = 'toast ' + (type || 'info');
    el.innerHTML =
      `<span class="t-ico">${icons[type] || 'i'}</span><div><strong></strong><p></p></div>`;
    el.querySelector('strong').textContent = title;
    el.querySelector('p').textContent = msg;
    els.toasts.appendChild(el);
    setTimeout(() => {
      el.classList.add('is-out');
      setTimeout(() => el.remove(), 320);
    }, 4400);
  }

  function setBusy(busy) {
    S.busy = busy;
    els.btnRegister.disabled = busy;
    els.btnCertify.disabled = busy;
    els.btnBuy.disabled = busy || els.btnBuy.disabled;
    if (!busy) renderBuyer();
  }

  /* ───────────────────────── Render on-chain ───────────────────────── */

  function setParamRow(param, valueEl, flagEl, x10, ok) {
    const row = valueEl.closest('.param-row');
    row.classList.remove('is-ok', 'is-bad');
    if (x10 === null || x10 === undefined) {
      valueEl.textContent = '—';
      valueEl.title = '';
      flagEl.className = 'param-flag f-none';
      flagEl.textContent = 'Sin datos';
      return;
    }
    const unit = param === 'humidity' ? ' %' : param === 'hmf' ? ' mg/kg' : ' ‰';
    valueEl.textContent = fmt1(x10) + unit;
    valueEl.title = `${param === 'd13c' ? 'deltaC13X10' : param + 'X10'} = ${x10}`;
    row.classList.add(ok ? 'is-ok' : 'is-bad');
    flagEl.className = 'param-flag ' + (ok ? 'f-ok' : 'f-bad');
    flagEl.textContent = ok ? 'OK' : 'FUERA';
  }

  function renderChain() {
    const ch = S.chain;
    const meta = STATE_META[ch.state];
    els.stateBadge.className = 'state-badge ' + meta.cls;
    els.stateBadge.innerHTML = '<span class="dot"></span>' + meta.label;
    els.stateText.textContent = ch.state === 3 && ch.reason ? meta.text + ' Regla fallida: ' + ch.reason + '.' : meta.text;
    els.batchLabel.textContent = ch.exists ? `${ch.name} · ${ch.kg} kg` : '— sin lote —';

    const r = ch.results;
    setParamRow('humidity', els.humVal, els.humFlag, r ? r.humidityX10 : null, ch.humOk);
    setParamRow('hmf', els.hmfVal, els.hmfFlag, r ? r.hmfX10 : null, ch.hmfOk);
    setParamRow('d13c', els.d13cVal, els.d13cFlag, r ? r.deltaC13X10 : null, ch.d13cOk);

    els.certCard.classList.toggle('is-certified', ch.state === 2);
    els.certCard.classList.toggle('is-rejected', ch.state === 3);
    els.certState.textContent =
      ch.state === 2 ? 'certificado' : ch.state === 3 ? 'rechazado' : ch.state === 1 ? 'pendiente' : 'sin emitir';

    if (!r) {
      els.certEmpty.hidden = false;
      els.certBody.hidden = true;
      return;
    }
    els.certEmpty.hidden = true;
    els.certBody.hidden = false;
    els.certHash.textContent = r.reportHash || '—';
    els.certTime.textContent = r.timestamp ? `${formatStamp(r.timestamp)} · ${r.timestamp}` : '—';
    els.certSig.textContent = r.labSignature || '—';
    els.certPurchase.textContent =
      ch.state === 3
        ? 'venta bloqueada · ' + (ch.reason || 'regla incumplida')
        : ch.state === 2
          ? ch.purchased
            ? `compra aceptada · ${ch.kg} kg`
            : 'pendiente de compra'
          : '—';
  }

  function renderFlow() {
    const steps = els.flowSteps.querySelectorAll('.step');
    steps.forEach((s) => s.classList.remove('is-done', 'is-active', 'is-warn', 'is-locked'));
    const add = (i, cls) => steps[i] && steps[i].classList.add(cls);
    const st = S.chain.state;
    if (st === 0) {
      add(0, 'is-active');
      add(1, 'is-locked');
      add(2, 'is-locked');
      add(3, 'is-locked');
    } else if (st === 1) {
      add(0, 'is-done');
      add(1, 'is-active');
      add(2, 'is-locked');
      add(3, 'is-locked');
    } else if (st === 2) {
      add(0, 'is-done');
      add(1, 'is-done');
      add(2, 'is-done');
      add(3, S.chain.purchased ? 'is-done' : 'is-active');
    } else {
      add(0, 'is-done');
      add(1, 'is-done');
      add(2, 'is-warn');
      add(3, 'is-locked');
    }
    els.flowGuide.textContent = guideText();
  }

  function guideText() {
    const st = S.chain.state;
    if (st === 0) {
      return S.role === 'coop'
        ? 'Registra el lote cosechado y solicita el análisis de calidad.'
        : 'Selecciona la Cooperativa para registrar el primer lote.';
    }
    if (st === 1) {
      return S.role === 'lab'
        ? 'Sube el informe off-chain y envía los 3 valores + hash para el dictamen.'
        : 'El Laboratorio debe enviar los resultados del análisis al contrato.';
    }
    if (st === 2) {
      if (S.chain.purchased) return 'Compra confirmada: el lote certificado pasó al comprador con evidencia on-chain.';
      return S.role === 'buyer'
        ? 'Certificado válido: puedes aceptar y comprar el lote.'
        : 'Compra habilitada: el Comprador ya puede aceptar el lote.';
    }
    return 'Lote rechazado: la venta quedó bloqueada y la regla incumplida quedó en la consola EVM.';
  }

  function renderBuyer() {
    const ch = S.chain;
    els.btnBuy.classList.remove('is-locked', 'is-done');
    els.buyerHint.className = 'buyer-status';

    if (ch.state === 2 && !ch.purchased) {
      els.btnBuy.disabled = S.busy;
      els.buyLabel.textContent = 'Aceptar y comprar lote';
      els.buyerHint.textContent = 'Certificado emitido por el contrato: la compra está habilitada.';
      els.buyerHint.classList.add('is-ok');
      return;
    }
    if (ch.state === 2 && ch.purchased) {
      els.btnBuy.disabled = true;
      els.btnBuy.classList.add('is-done');
      els.buyLabel.textContent = 'Compra confirmada ✓';
      els.buyerHint.textContent = 'Compra registrada on-chain por el comprador.';
      els.buyerHint.classList.add('is-ok');
      return;
    }
    if (ch.state === 3) {
      els.btnBuy.disabled = true;
      els.btnBuy.classList.add('is-locked');
      els.buyLabel.textContent = 'Venta bloqueada — lote rechazado';
      els.buyerHint.textContent = `acceptBatch() revertiría: ${ch.reason || 'el lote no está certificado'}.`;
      els.buyerHint.classList.add('is-locked');
      return;
    }
    els.btnBuy.disabled = true;
    els.buyLabel.textContent = 'Aceptar y comprar lote';
    els.buyerHint.textContent = ch.state === 1
      ? 'Esperando el dictamen del laboratorio…'
      : 'Aún no hay un lote certificado que comprar.';
  }

  function renderVerify() {
    const available = !!S.report && !!S.chain.results;
    els.btnDownload.disabled = !S.report || S.busy;
    els.btnVerify.disabled = !available || S.busy;
    els.verifyEmpty.hidden = !!S.report;
    els.verifyList.hidden = !S.report;
    if (!S.report) return;

    const setFlag = (el, ok, textOk, textBad) => {
      el.className = 'param-flag ' + (ok === null ? 'f-none' : ok ? 'f-ok' : 'f-bad');
      el.textContent = ok === null ? 'sin verificar' : ok ? textOk : textBad;
    };

    if (!S.verify) {
      setFlag(els.vHashFlag, null);
      setFlag(els.vSigFlag, null);
      els.vSize.textContent = '—';
      return;
    }
    setFlag(els.vHashFlag, S.verify.hashOk, '✓ coincide', '✗ alterado');
    setFlag(els.vSigFlag, S.verify.sigOk, '✓ válida', '✗ inválida');
    els.vSize.textContent = `${fmtNum(S.verify.bytes)} B off-chain · ≈ 168 B on-chain`;
  }

  function renderReport() {
    if (!S.report) {
      els.reportEmpty.hidden = false;
      els.reportDoc.hidden = true;
      return;
    }
    const rep = S.report;
    const b = rep.body;
    els.reportEmpty.hidden = true;
    els.reportDoc.hidden = false;
    els.reportTag.textContent = rep.bad ? 'revisión: lote rechazado' : 'documento completo';
    els.docReportId.textContent = b.reportId;
    els.docMeta.textContent = `Emitido ${formatStamp(rep.timestamp)} · ${b.lab.name} · ${b.lab.analyst}`;
    els.docBatch.textContent = `${b.batch.name} · ${b.batch.kg} kg`;
    els.docFloral.textContent = b.floralOrigin;
    els.docAnalyst.textContent = b.lab.analyst;
    els.docSeal.textContent = rep.bad ? 'FAIL' : 'LAB';
    els.docSeal.classList.toggle('is-rejected', rep.bad);

    const defs = [
      ['Humedad', b.parameters.humidity],
      ['HMF', b.parameters.hmf],
      ['δ¹³C', b.parameters.deltaC13],
    ];
    els.docParams.innerHTML = defs
      .map(
        ([label, p]) =>
          `<tr class="${p.ok ? '' : 'row-bad'}"><td>${label}</td><td>${escapeHtml(p.value)}</td><td>${escapeHtml(p.limit)}</td>` +
          `<td><span class="param-flag ${p.ok ? 'f-ok' : 'f-bad'}">${p.ok ? 'OK' : 'FUERA'}</span></td></tr>`
      )
      .join('');

    els.docSpectrumNote.textContent = rep.bad
      ? 'Pico anómalo en 6.1 min — compatible con jarabe C4'
      : 'Perfil floral consistente · sin picos anómalos';
    els.docNotes.textContent = b.notes;
    els.docHash.textContent = rep.hash;
    els.docSig.textContent = rep.signature;
    requestAnimationFrame(drawSpectrum);
  }

  function drawSpectrum() {
    const cv = els.spectrum;
    if (!S.report || !cv || cv.offsetParent === null) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = cv.clientWidth || 560;
    const h = cv.clientHeight || 150;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const padL = 30, padR = 14, padT = 18, padB = 20;
    const pts = S.report.body.spectrometry;
    const X = (p) => padL + p.x * (w - padL - padR);
    const Y = (p) => padT + (1 - p.y) * (h - padT - padB);

    ctx.strokeStyle = 'rgba(214,190,150,0.09)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = padT + (i / 3) * (h - padT - padB);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(170,158,138,0.6)';
    ctx.font = '9px "JetBrains Mono", monospace';
    for (let m = 0; m <= 10; m += 2) {
      const x = padL + (m / 10) * (w - padL - padR);
      ctx.fillText(String(m), x - 3, h - 6);
    }
    ctx.fillText('min', w - padR - 18, padT - 7);

    const path = () => {
      ctx.moveTo(X(pts[0]), Y(pts[0]));
      for (let i = 1; i < pts.length; i++) {
        const prev = pts[i - 1];
        const cur = pts[i];
        const mx = (X(prev) + X(cur)) / 2;
        ctx.bezierCurveTo(mx, Y(prev), mx, Y(cur), X(cur), Y(cur));
      }
    };

    const grad = ctx.createLinearGradient(0, padT, 0, h - padB);
    grad.addColorStop(0, 'rgba(245,181,68,0.32)');
    grad.addColorStop(1, 'rgba(245,181,68,0.02)');
    ctx.beginPath();
    ctx.moveTo(X(pts[0]), h - padB);
    ctx.lineTo(X(pts[0]), Y(pts[0]));
    path();
    ctx.lineTo(X(pts[pts.length - 1]), h - padB);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    path();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#f5b544';
    ctx.shadowColor = 'rgba(245,181,68,0.55)';
    ctx.shadowBlur = 9;
    ctx.stroke();
    ctx.shadowBlur = 0;

    pts.filter((p) => p.flag).forEach((p) => {
      const x = X(p);
      const y = Y(p);
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(251,113,133,0.65)';
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, h - padB);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#fb7185';
      ctx.fill();
      ctx.fillStyle = '#fda4af';
      ctx.font = '9px "Outfit", sans-serif';
      ctx.fillText('jarabe C4', x + 6, padT + 8);
    });
  }

  function renderAll() {
    renderAddresses();
    renderChain();
    renderFlow();
    renderBuyer();
    renderVerify();
    renderReport();
    renderSigner();
    updateLogCount();
  }

  /* ───────────────────────── Consola ───────────────────────── */

  function updateLogCount() {
    const n = els.evmLog.querySelectorAll('.log-line').length;
    els.evmCount.textContent = n === 0 ? '0 eventos' : n === 1 ? '1 evento' : `${n} eventos`;
  }

  function addLogLine(cls, pill, text) {
    const empty = els.evmLog.querySelector('.log-empty');
    if (empty) empty.remove();
    const el = document.createElement('div');
    el.className = 'log-line ' + cls;
    el.dataset.base = text;
    el.innerHTML =
      `<span class="log-time">${nowClock()}</span>` +
      `<span class="log-block">#${S.mode === 'local' ? sim.block : 'rpc'}</span>` +
      `<span class="log-pill">${escapeHtml(pill)}</span>` +
      `<span class="log-text">${escapeHtml(text)}</span>`;
    els.evmLog.appendChild(el);
    els.evmLog.scrollTop = els.evmLog.scrollHeight;
    updateLogCount();
    return el;
  }

  function settleLine(el, res) {
    if (!el) return;
    el.className = 'log-line ev-info';
    el.querySelector('.log-pill').textContent = 'mined';
    el.querySelector('.log-text').textContent =
      `${el.dataset.base} · gas ${fmtNum(res.gasUsed)} · ${short(res.txHash)} · bloque #${fmtNum(res.block)}`;
    els.evmLog.scrollTop = els.evmLog.scrollHeight;
  }

  function markPendingHash(el, hash) {
    if (!el) return;
    el.querySelector('.log-text').textContent = `${el.dataset.base} · tx ${short(hash)} · esperando confirmación…`;
  }

  function failLine(el, err) {
    const msg = cleanErr(err);
    if (el) {
      el.className = 'log-line ev-error';
      el.querySelector('.log-pill').textContent = 'reverted';
      el.querySelector('.log-text').textContent = `${el.dataset.base} · Revert: ${msg}`;
    } else {
      addLogLine('ev-error', 'reverted', msg);
    }
    els.evmLog.scrollTop = els.evmLog.scrollHeight;
  }

  function cleanErr(err) {
    let msg = (err && (err.reason || err.shortMessage || err.message)) || 'Error desconocido';
    msg = String(msg).replace(/^execution reverted:?\s*/i, '').replace(/^Error:\s*/i, '');
    if (/user rejected|ACTION_REJECTED/i.test(msg)) return 'Transacción cancelada en la wallet.';
    return msg;
  }

  function handleActionError(err) {
    const msg = cleanErr(err);
    toast('Transacción revertida', msg, 'error');
    setHighlightRevert(msg);
  }

  /* ───────────────────────── Eventos ───────────────────────── */

  function describeEvent(evt) {
    const a = evt.args || {};
    switch (evt.type) {
      case 'BatchSubmitted':
        return `Lote "${a.batchName}" registrado · ${nOf(a.kg)} kg · análisis solicitado`;
      case 'LabResultsVerified':
        return (
          `Humedad ${fmt1(a.humidityX10)} % ${a.humidityOk ? '✓' : '✗'} · ` +
          `HMF ${fmt1(a.hmfX10)} mg/kg ${a.hmfOk ? '✓' : '✗'} · ` +
          `δ¹³C ${fmt1(a.deltaC13X10)} ‰ ${a.deltaC13Ok ? '✓' : '✗'}`
        );
      case 'CertificateIssued':
        return `Certificado emitido · reportHash ${short(a.reportHash)}`;
      case 'BatchRejected':
        return `Lote rechazado · regla fallida: ${a.failedRule}`;
      case 'PurchaseConfirmed':
        return `Compra confirmada · ${nOf(a.kg)} kg · buyer ${short(a.buyer)}`;
      default:
        return evt.type;
    }
  }

  const EVENT_STYLE = {
    BatchSubmitted: { cls: 'ev-submitted', pill: 'BatchSubmitted' },
    LabResultsVerified: { cls: 'ev-verified', pill: 'LabResultsVerified' },
    CertificateIssued: { cls: 'ev-certificate', pill: 'CertificateIssued' },
    BatchRejected: { cls: 'ev-rejected', pill: 'BatchRejected' },
    PurchaseConfirmed: { cls: 'ev-bought', pill: 'PurchaseConfirmed' },
  };

  function handleEvent(evt) {
    const ch = S.chain;
    const a = evt.args || {};
    const n = nOf;

    if (evt.type === 'BatchSubmitted') {
      ch.exists = true;
      ch.name = a.batchName;
      ch.kg = n(a.kg);
      ch.state = 1;
    } else if (evt.type === 'LabResultsVerified') {
      ch.results = ch.results || {};
      ch.results.humidityX10 = n(a.humidityX10);
      ch.results.hmfX10 = n(a.hmfX10);
      ch.results.deltaC13X10 = n(a.deltaC13X10);
      ch.humOk = !!a.humidityOk;
      ch.hmfOk = !!a.hmfOk;
      ch.d13cOk = !!a.deltaC13Ok;
    } else if (evt.type === 'CertificateIssued') {
      ch.state = 2;
      ch.results = ch.results || {};
      ch.results.reportHash = String(a.reportHash);
      ch.results.labSignature = String(a.labSignature);
      ch.results.timestamp = n(a.timestamp);
    } else if (evt.type === 'BatchRejected') {
      ch.state = 3;
      ch.reason = String(a.failedRule);
      ch.results = ch.results || {};
      ch.results.reportHash = String(a.reportHash);
    } else if (evt.type === 'PurchaseConfirmed') {
      ch.purchased = true;
    }

    const style = EVENT_STYLE[evt.type] || { cls: 'ev-info', pill: evt.type };
    const meta = evt.txHash ? ` · ${short(evt.txHash)}` : '';
    addLogLine(style.cls, style.pill, describeEvent(evt) + meta);
    renderAll();
  }

  /* ───────────────────────── Código Solidity ───────────────────────── */

  const TOKEN_RE =
    /(\/\/[^\n]*)|("(?:[^"\\]|\\.)*")|\b(contract|function|event|struct|enum|constructor|modifier|returns|return|require|emit|if|else|public|external|internal|private|pure|view|immutable|constant|memory|calldata|indexed|pragma|is|new)\b|\b(uint16|uint32|uint64|uint256|int256|uint8|address|string|bytes32|bytes|bool)\b|\b([0-9]+)\b/g;

  function highlightLine(raw) {
    let out = '';
    let last = 0;
    let m;
    TOKEN_RE.lastIndex = 0;
    while ((m = TOKEN_RE.exec(raw))) {
      out += escapeHtml(raw.slice(last, m.index));
      if (m[1]) out += `<span class="tok-com">${escapeHtml(m[1])}</span>`;
      else if (m[2]) out += `<span class="tok-str">${escapeHtml(m[2])}</span>`;
      else if (m[3]) out += `<span class="tok-kw">${m[3]}</span>`;
      else if (m[4]) out += `<span class="tok-typ">${m[4]}</span>`;
      else out += `<span class="tok-num">${m[5]}</span>`;
      last = m.index + m[0].length;
    }
    out += escapeHtml(raw.slice(last));
    return out;
  }

  function renderCode() {
    if (S.lines.length) return;
    S.lines = String(window.HONEY_SOLIDITY).replace(/\r\n/g, '\n').split('\n');
    els.solCode.innerHTML = S.lines
      .map(
        (line, i) =>
          `<div class="cl" data-line="${i + 1}"><span class="ln">${i + 1}</span>` +
          `<span class="code">${highlightLine(line) || ' '}</span></div>`
      )
      .join('');
    S.lineEls = Array.from(els.solCode.children);
  }

  function lineNumbersFor(needle) {
    const out = [];
    S.lines.forEach((l, i) => {
      if (l.includes(needle)) out.push(i + 1);
    });
    return out;
  }

  function setHighlight(needles) {
    renderCode();
    const lines = [];
    needles.forEach((needle) => {
      lineNumbersFor(needle).forEach((n) => {
        if (!lines.includes(n)) lines.push(n);
      });
    });
    S.highlight = { lines, errors: [] };
    applyHighlight();
  }

  function setHighlightRevert(msg) {
    renderCode();
    let nums = lineNumbersFor(msg);
    if (!nums.length) nums = lineNumbersFor(msg.slice(0, 36));
    S.highlight = { lines: [], errors: nums };
    applyHighlight();
  }

  function applyHighlight() {
    S.lineEls.forEach((el) => el.classList.remove('hl', 'hl-error'));
    if (!S.highlight) return;
    S.highlight.lines.forEach((n) => {
      const el = S.lineEls[n - 1];
      if (el) el.classList.add('hl');
    });
    S.highlight.errors.forEach((n) => {
      const el = S.lineEls[n - 1];
      if (el) el.classList.add('hl-error');
    });
  }

  function openCode() {
    renderCode();
    els.codeModal.hidden = false;
    els.codeModal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    applyHighlight();
    setTimeout(() => {
      const target = els.solCode.querySelector('.hl, .hl-error');
      if (target) target.scrollIntoView({ block: 'center' });
    }, 60);
  }

  function closeCode() {
    els.codeModal.hidden = true;
    els.codeModal.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('modal-open');
  }

  /* ───────────────────────── Informe off-chain ───────────────────────── */

  function getActors() {
    return S.chain.actors || ADDRESSES;
  }

  async function createLabReport({ batchName, kg, humX10, hmfX10, deltaX10, floral, notes }) {
    const ts = Math.floor(Date.now() / 1000);
    const actors = getActors();
    const labAddr = actors.lab;
    const humOk = humX10 <= 200;
    const hmfOk = hmfX10 <= 400;
    const dOk = deltaX10 <= -245;
    const bad = !(humOk && hmfOk && dOk);

    const body = {
      schema: 'honeychain.report/v1',
      reportId: `LAB-HNY-${String(kg).padStart(3, '0')}-${String(ts).slice(-4)}`,
      generatedAt: new Date(ts * 1000).toISOString(),
      batch: { name: batchName, kg },
      lab: { name: 'Laboratorio Apícola Andino', address: labAddr, analyst: 'Q. Ana Torres' },
      floralOrigin: floral,
      parameters: {
        humidity: { x10: humX10, value: fmt1(humX10) + ' %', limit: '20.0 %', ok: humOk },
        hmf: { x10: hmfX10, value: fmt1(hmfX10) + ' mg/kg', limit: '40.0 mg/kg', ok: hmfOk },
        deltaC13: { x10: deltaX10, value: fmt1(deltaX10) + ' ‰', limit: '−24.5 ‰', ok: dOk },
      },
      chromatography: JSON.parse(JSON.stringify(CHROMATOGRAPHY[bad ? 'fake' : 'pure'])),
      spectrometry: JSON.parse(JSON.stringify(SPECTRUM[bad ? 'fake' : 'pure'])),
      pesticides: 'No detectados (LOQ 0.01 mg/kg)',
      notes,
    };

    const canonical = JSON.stringify(body);
    const hash = await sha256Hex(canonical);
    const signature = await sha256Hex(buildLabPayload(batchName, humX10, hmfX10, deltaX10, ts, labAddr));
    return { canonical, hash, signature, timestamp: ts, body, bad, humOk, hmfOk, dOk };
  }

  function readLabInputs() {
    const humX10 = Math.round(readNum(els.humInput) * 10);
    const hmfX10 = Math.round(readNum(els.hmfInput) * 10);
    const deltaX10 = Math.round(readNum(els.deltaInput) * 10);
    if (!Number.isFinite(humX10) || humX10 < 0 || humX10 > 65535) {
      throw new Error('Humedad fuera del rango uint16 (0 – 6 553.5 %)');
    }
    if (!Number.isFinite(hmfX10) || hmfX10 < 0 || hmfX10 > 65535) {
      throw new Error('HMF fuera del rango uint16 (0 – 6 553.5 mg/kg)');
    }
    if (!Number.isFinite(deltaX10) || Math.abs(deltaX10) > 1e9) {
      throw new Error('δ¹³C fuera de rango para int256');
    }
    return {
      batchName: S.chain.name || '',
      kg: S.chain.kg || 0,
      humX10,
      hmfX10,
      deltaX10,
      floral: els.floralInput.value.trim() || 'Origen no declarado',
      notes: els.notesInput.value.trim() || 'Sin observaciones del químico.',
    };
  }

  /* ───────────────────────── Acciones ───────────────────────── */

  async function actCreate() {
    if (S.busy) return;
    const name = els.batchInput.value.trim();
    const kgNum = readNum(els.kgInput);
    const kg = Math.round(kgNum);
    let pending = null;
    setBusy(true);
    try {
      if (!name) throw new Error('El nombre del lote no puede estar vacio');
      if (!Number.isFinite(kgNum) || kg <= 0) throw new Error('La cantidad debe ser mayor a cero');

      if (S.mode === 'local') {
        pending = addLogLine('ev-pending', 'submitBatch', `COOP → submitBatch("${name}", ${kg} kg)`);
        await WAIT(560);
        const res = sim.submitBatch(ADDRESSES.coop, name, kg);
        syncFromSim();
        settleLine(pending, res);
        res.events.forEach(handleEvent);
      } else {
        const contract = requireMM();
        pending = addLogLine('ev-pending', 'submitBatch', `COOP → submitBatch("${name}", ${kg} kg) · esperando wallet…`);
        const tx = await contract.submitBatch(name, kg);
        markPendingHash(pending, tx.hash);
        const receipt = await tx.wait();
        settleLine(pending, { gasUsed: Number(receipt.gasUsed), txHash: tx.hash, block: receipt.blockNumber });
        parseReceiptEvents(receipt, contract);
        await syncFromMM();
      }

      setHighlight(['function submitBatch', 'state = State.PendingAnalysis;']);
      toast('Lote registrado', `"${name}" (${kg} kg) quedó PendienteAnálisis en el contrato.`, 'success');
    } catch (err) {
      failLine(pending, err);
      handleActionError(err);
    } finally {
      setBusy(false);
      renderAll();
    }
  }

  async function actCertify() {
    if (S.busy) return;
    let pending = null;
    setBusy(true);
    try {
      const inputs = readLabInputs();
      if (!S.chain.exists) throw new Error('El lote no esta pendiente de analisis');
      const report = await createLabReport(inputs);
      const { humX10, hmfX10, deltaX10 } = inputs;

      if (S.mode === 'local') {
        pending = addLogLine(
          'ev-pending',
          'submitLabResults',
          `LAB → submitLabResults(${humX10}, ${hmfX10}, ${deltaX10}, ${short(report.hash)}, …)`
        );
        await WAIT(680);
        const res = sim.submitLabResults(
          ADDRESSES.lab,
          humX10,
          hmfX10,
          deltaX10,
          report.hash,
          report.signature,
          report.timestamp
        );
        S.report = report;
        S.verify = null;
        syncFromSim();
        settleLine(pending, res);
        res.events.forEach(handleEvent);
      } else {
        const contract = requireMM();
        pending = addLogLine(
          'ev-pending',
          'submitLabResults',
          `LAB → submitLabResults(${humX10}, ${hmfX10}, ${deltaX10}, ${short(report.hash)}, …)`
        );
        const tx = await contract.submitLabResults(
          BigInt(humX10),
          BigInt(hmfX10),
          BigInt(deltaX10),
          report.hash,
          report.signature,
          BigInt(report.timestamp)
        );
        markPendingHash(pending, tx.hash);
        const receipt = await tx.wait();
        S.report = report;
        S.verify = null;
        settleLine(pending, { gasUsed: Number(receipt.gasUsed), txHash: tx.hash, block: receipt.blockNumber });
        parseReceiptEvents(receipt, contract);
        await syncFromMM();
      }

      if (S.chain.state === 2) {
        setHighlight(['function submitLabResults', 'state = State.Certified;']);
        toast('Certificado emitido', 'Las 3 reglas se cumplen: el lote quedó certificado on-chain.', 'success');
      } else {
        setHighlight(['function submitLabResults', 'state = State.Rejected;']);
        toast('Lote rechazado', `Regla incumplida: ${S.chain.reason || 'parámetro fuera de rango'}. Compra bloqueada.`, 'error');
      }
    } catch (err) {
      failLine(pending, err);
      handleActionError(err);
    } finally {
      setBusy(false);
      renderAll();
    }
  }

  async function actBuy() {
    if (S.busy || S.chain.state !== 2 || S.chain.purchased) return;
    let pending = null;
    setBusy(true);
    try {
      if (S.mode === 'local') {
        pending = addLogLine('ev-pending', 'acceptBatch', `BUYER → acceptBatch() · ${S.chain.kg} kg`);
        await WAIT(520);
        const res = sim.acceptBatch(ADDRESSES.buyer);
        syncFromSim();
        settleLine(pending, res);
        res.events.forEach(handleEvent);
      } else {
        const contract = requireMM();
        pending = addLogLine('ev-pending', 'acceptBatch', `BUYER → acceptBatch() · ${S.chain.kg} kg`);
        const tx = await contract.acceptBatch();
        markPendingHash(pending, tx.hash);
        const receipt = await tx.wait();
        settleLine(pending, { gasUsed: Number(receipt.gasUsed), txHash: tx.hash, block: receipt.blockNumber });
        parseReceiptEvents(receipt, contract);
        await syncFromMM();
      }
      setHighlight(['function acceptBatch', 'purchased = true;']);
      toast('Compra confirmada', `El comprador aceptó ${S.chain.kg} kg del lote certificado.`, 'success');
    } catch (err) {
      failLine(pending, err);
      handleActionError(err);
    } finally {
      setBusy(false);
      renderAll();
    }
  }

  /* ───────────────────────── Verificación y descarga ───────────────────────── */

  async function verifyReport() {
    if (!S.report || !S.chain.results) return;
    setBusy(true);
    try {
      const recomputed = await sha256Hex(S.report.canonical);
      const chainHash = String(S.chain.results.reportHash).toLowerCase();
      const b = S.report.body;
      const sigPayload = buildLabPayload(
        b.batch.name,
        b.parameters.humidity.x10,
        b.parameters.hmf.x10,
        b.parameters.deltaC13.x10,
        S.report.timestamp,
        b.lab.address
      );
      const recomputedSig = await sha256Hex(sigPayload);
      const chainSig = String(S.chain.results.labSignature).toLowerCase();
      S.verify = {
        hashOk: recomputed === chainHash,
        sigOk: recomputedSig === chainSig,
        bytes: new TextEncoder().encode(S.report.canonical).length,
      };
      if (S.verify.hashOk && S.verify.sigOk) {
        toast('Integridad verificada', 'El informe descargable coincide exactamente con el reportHash on-chain.', 'success');
      } else {
        toast('Integridad alterada', 'El informe o la firma no coinciden con el registro del contrato.', 'error');
      }
    } catch (err) {
      toast('No se pudo verificar', cleanErr(err), 'error');
    } finally {
      setBusy(false);
      renderVerify();
    }
  }

  function downloadReport() {
    if (!S.report) return;
    const filename = `informe-${S.report.body.reportId}.json`;
    downloadText(filename, S.report.canonical, 'application/json');
    toast('Informe descargado', `${filename} · súbelo al verificador para comprobar el SHA-256.`, 'info');
  }

  function downloadText(name, text, type) {
    const blob = new Blob([text], { type: type || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  /* ───────────────────────── MetaMask ───────────────────────── */

  function requireMM() {
    if (!S.mm.signer || !S.mm.contract) {
      throw new Error('Conecta MetaMask e ingresa la dirección del contrato desplegado.');
    }
    return S.mm.contract;
  }

  function ensureEthers() {
    if (window.ethers) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/ethers@6.13.4/dist/ethers.umd.min.js';
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('No se pudo cargar ethers (revisa tu conexión).'));
      document.head.appendChild(s);
      setTimeout(() => reject(new Error('Tiempo de espera agotado cargando ethers.')), 15000);
    });
  }

  async function connectMetaMask() {
    if (!window.ethereum) {
      toast('MetaMask no disponible', 'Instala la extensión o usa el modo EVM local.', 'warn');
      return;
    }
    try {
      await ensureEthers();
      const provider = new window.ethers.BrowserProvider(window.ethereum);
      const accounts = await provider.send('eth_requestAccounts', []);
      const signer = await provider.getSigner();
      const net = await provider.getNetwork();
      S.mm = {
        provider,
        signer,
        contract: null,
        account: accounts[0],
        chainId: Number(net.chainId),
      };
      els.mmAddress.textContent = short(accounts[0]);
      els.btnConnect.textContent = 'Reconectar';
      initMMContract();
      autoDetectRole(accounts[0]);
      renderSigner();
      if (S.mm.contract) {
        await syncFromMM();
        renderAll();
      }
      toast('Wallet conectada', 'Cuenta ' + short(accounts[0]) + ' lista para firmar transacciones.', 'success');
    } catch (err) {
      toast('No se pudo conectar', cleanErr(err), 'error');
    }
  }

  function initMMContract() {
    const addr = els.mmContract.value.trim();
    if (!S.mm.signer) return;
    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) {
      els.mmStatus.textContent = 'Ingresa la dirección del contrato desplegado (0x…).';
      els.mmStatus.classList.remove('ok');
      return;
    }
    S.mm.contract = new window.ethers.Contract(addr, ABI, S.mm.signer);
    els.mmStatus.textContent = `Contrato ${short(addr)} · chainId ${S.mm.chainId}`;
    els.mmStatus.classList.add('ok');
  }

  function autoDetectRole(account) {
    const actors = S.chain.actors || ADDRESSES;
    const acc = String(account).toLowerCase();
    if (acc === actors.coop) setRole('coop');
    else if (acc === actors.lab) setRole('lab');
    else if (acc === actors.buyer) setRole('buyer');
  }

  function parseReceiptEvents(receipt, contract) {
    (receipt.logs || []).forEach((log) => {
      let parsed = null;
      try {
        parsed = contract.interface.parseLog({ topics: log.topics.slice(), data: log.data });
      } catch (_) {
        return;
      }
      if (!parsed) return;
      handleEvent({
        type: parsed.name,
        args: parsed.args,
        txHash: receipt.hash,
        block: receipt.blockNumber,
        gasUsed: null,
      });
    });
  }

  async function syncFromMM() {
    const c = S.mm.contract;
    if (!c) return;
    const [name, kg, st, purchased, r, hOk, mOk, dOk, coopA, labA, buyerA] = await Promise.all([
      c.batchName(), c.batchKg(), c.state(), c.purchased(), c.results(),
      c.humidityOk(), c.hmfOk(), c.deltaC13Ok(), c.coop(), c.lab(), c.buyer(),
    ]);
    const state = Number(st);
    const actors = { coop: String(coopA).toLowerCase(), lab: String(labA).toLowerCase(), buyer: String(buyerA).toLowerCase() };
    S.chain = {
      exists: !!name,
      name,
      kg: Number(kg),
      state,
      purchased: !!purchased,
      results:
        state === 0
          ? null
          : {
              humidityX10: Number(r[0]),
              hmfX10: Number(r[1]),
              deltaC13X10: Number(r[2]),
              reportHash: String(r[3]),
              labSignature: String(r[4]),
              timestamp: Number(r[5]),
            },
      humOk: state === 0 ? null : !!hOk,
      hmfOk: state === 0 ? null : !!mOk,
      d13cOk: state === 0 ? null : !!dOk,
      reason: S.chain.reason || '',
      actors,
    };
  }

  function syncFromSim() {
    const reason = S.chain.reason;
    S.chain = {
      exists: !!sim.batchName,
      name: sim.batchName,
      kg: sim.batchKg,
      state: sim.state,
      purchased: sim.purchased,
      results: sim.results ? { ...sim.results } : null,
      humOk: sim.humidityOk,
      hmfOk: sim.hmfOk,
      d13cOk: sim.deltaC13Ok,
      reason: sim.state === 3 ? reason : '',
      actors: S.chain.actors,
    };
  }

  function netName(id) {
    const map = { 1: 'Ethereum', 11155111: 'Sepolia', 17000: 'Holesky', 31337: 'Hardhat', 1337: 'Local' };
    return map[id] || 'Red ' + id;
  }

  /* ───────────────────────── Presets y reset ───────────────────────── */

  function loadPreset(kind) {
    if (S.busy) return;
    const p = PRESETS[kind];
    els.humInput.value = p.hum.toFixed(1);
    els.hmfInput.value = p.hmf.toFixed(1);
    els.deltaInput.value = p.delta.toFixed(1);
    els.floralInput.value = p.floral;
    els.notesInput.value = p.notes;
    setRole('lab');
    if (!S.chain.exists) {
      toast('Preset cargado', `${p.label}. Primero registra un lote con la Cooperativa.`, 'warn');
    } else {
      toast('Preset cargado', `${p.label}: pulsa "Generar informe y certificar on-chain".`, 'info');
    }
  }

  function resetView() {
    if (S.busy) return;
    sim.reset();
    S.report = null;
    S.verify = null;
    S.highlight = null;
    S.chain = {
      exists: false, name: '', kg: 0, state: 0, purchased: false,
      results: null, humOk: null, hmfOk: null, d13cOk: null, reason: '',
      actors: S.mode === 'metamask' ? S.chain.actors : null,
    };
    els.evmLog.innerHTML = '<div class="log-empty">Sin actividad todavía. Registra un lote para ver los eventos del contrato.</div>';
    els.batchInput.value = 'Miel Multifloral #204';
    els.kgInput.value = '250';
    els.humInput.value = '17.8';
    els.hmfInput.value = '18.5';
    els.deltaInput.value = '-26.2';
    els.floralInput.value = 'Multifloral de páramo · Cundinamarca';
    els.notesInput.value = 'Perfil isotópico consistente con néctar floral de páramo. Sin residuos de jarabes C4.';
    setRole('coop');
    applyHighlight();
    renderAll();
    toast('Demo reiniciada', 'Contrato local en estado None y formularios restaurados.', 'info');
  }

  /* ───────────────────────── Binding ───────────────────────── */

  function bind() {
    rolePills.forEach((b) => b.addEventListener('click', () => setRole(b.dataset.role)));
    modeBtns.forEach((b) =>
      b.addEventListener('click', () => {
        if (S.busy) return;
        setMode(b.dataset.mode);
      })
    );

    els.btnRegister.addEventListener('click', actCreate);
    els.btnCertify.addEventListener('click', actCertify);
    els.btnBuy.addEventListener('click', actBuy);
    els.presetPure.addEventListener('click', () => loadPreset('pure'));
    els.presetFake.addEventListener('click', () => loadPreset('fake'));
    els.btnDownload.addEventListener('click', downloadReport);
    els.btnVerify.addEventListener('click', verifyReport);
    els.btnReset.addEventListener('click', resetView);

    els.btnCode.addEventListener('click', openCode);
    els.btnCloseCode.addEventListener('click', closeCode);
    els.codeModal.addEventListener('click', (e) => {
      if (e.target === els.codeModal) closeCode();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.codeModal.hidden) closeCode();
    });

    els.btnCopyCode.addEventListener('click', async () => {
      const ok = await copyText(String(window.HONEY_SOLIDITY));
      toast(ok ? 'Código copiado' : 'No se pudo copiar', ok ? 'Pega HoneyChainTracker.sol en Remix.' : 'Copia manualmente desde el modal.', ok ? 'success' : 'warn');
    });
    els.btnDownloadSol.addEventListener('click', () => {
      downloadText('HoneyChainTracker.sol', String(window.HONEY_SOLIDITY), 'text/plain;charset=utf-8');
      toast('Contrato descargado', 'HoneyChainTracker.sol listo para Remix.', 'info');
    });

    els.btnConnect.addEventListener('click', connectMetaMask);
    els.mmContract.addEventListener('change', () => {
      initMMContract();
      if (S.mm.contract) syncFromMM().then(renderAll).catch(() => {});
    });

    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => {
        if (S.report) drawSpectrum();
      });
      ro.observe(els.spectrum);
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch (e) {
        return false;
      }
    }
  }

  function init() {
    renderAddresses();
    renderCode();
    setMode('local');
    setRole('coop');
    els.evmLog.innerHTML =
      '<div class="log-empty">Sin actividad todavía. Registra un lote para ver los eventos del contrato.</div>';
    bind();
    renderAll();

    if (window.ethereum && window.ethereum.on) {
      window.ethereum.on('accountsChanged', (accs) => {
        if (!accs || !accs.length) return;
        S.mm.account = accs[0];
        els.mmAddress.textContent = short(accs[0]);
        autoDetectRole(accs[0]);
        renderSigner();
      });
    }
  }

  init();
})();
