// HoneyChain EVM Sim — réplica exacta en JavaScript de las reglas de HoneyChainTracker.sol.
// Se usa en el navegador (window.HoneyChain) y en Node (module.exports) para pruebas.
(function (root) {
  'use strict';

  const STATES = ['None', 'PendingAnalysis', 'Certified', 'Rejected'];
  const MAX_HUMIDITY_X10 = 200; // 20.0 %
  const MAX_HMF_X10 = 400; // 40.0 mg/kg
  const MAX_DELTA_C13_X10 = -245; // -24.5 ‰

  class ChainRevert extends Error {
    constructor(message, txHash, block) {
      super(message);
      this.name = 'ChainRevert';
      this.txHash = txHash;
      this.block = block;
    }
  }

  function randHex(len) {
    const chars = '0123456789abcdef';
    let out = '';
    for (let i = 0; i < len; i++) out += chars[(Math.random() * 16) | 0];
    return out;
  }

  const isHash = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v);

  class HoneyChainSim {
    constructor(actors) {
      this.actors = {
        coop: actors.coop.toLowerCase(),
        lab: actors.lab.toLowerCase(),
        buyer: actors.buyer.toLowerCase(),
      };
      this.reset();
    }

    reset() {
      this.batchName = '';
      this.batchKg = 0;
      this.state = 0; // None
      this.purchased = false;
      this.results = null;
      this.humidityOk = null;
      this.hmfOk = null;
      this.deltaC13Ok = null;
      this.block = 19250100;
      this.events = [];
    }

    _beginTx() {
      this.block += 1;
      return { txHash: '0x' + randHex(64), block: this.block };
    }

    _emit(type, args, meta, gasUsed, from) {
      const evt = {
        type,
        args,
        txHash: meta.txHash,
        block: meta.block,
        gasUsed,
        from,
        emittedAt: Date.now(),
      };
      this.events.push(evt);
      return evt;
    }

    // Paso 1 — Cooperativa registra el lote cosechado
    submitBatch(sender, name, kg) {
      const meta = this._beginTx();
      const from = String(sender || '').toLowerCase();
      if (from !== this.actors.coop) {
        throw new ChainRevert('Solo la COOPERATIVA puede registrar el lote', meta.txHash, meta.block);
      }
      const clean = String(name || '').trim();
      if (!clean) {
        throw new ChainRevert('El nombre del lote no puede estar vacio', meta.txHash, meta.block);
      }
      if (!Number.isInteger(kg) || kg <= 0 || kg > 4294967295) {
        throw new ChainRevert('La cantidad debe ser mayor a cero', meta.txHash, meta.block);
      }
      if (this.batchName) {
        throw new ChainRevert('El lote ya fue registrado', meta.txHash, meta.block);
      }

      this.batchName = clean;
      this.batchKg = kg;
      this.state = 1; // PendingAnalysis;

      const evt = this._emit('BatchSubmitted', { batchName: clean, kg, coop: this.actors.coop }, meta, 41203, from);
      return { ...meta, events: [evt], state: this.state, gasUsed: 41203 };
    }

    // Pasos 2 y 3 — El laboratorio envía los 3 parámetros + hash del informe
    submitLabResults(sender, humidityX10, hmfX10, deltaC13X10, reportHash, labSignature, timestamp) {
      const meta = this._beginTx();
      const from = String(sender || '').toLowerCase();
      if (from !== this.actors.lab) {
        throw new ChainRevert('Solo el LABORATORIO puede certificar el lote', meta.txHash, meta.block);
      }
      if (this.state !== 1) {
        throw new ChainRevert('El lote no esta pendiente de analisis', meta.txHash, meta.block);
      }
      if (!isHash(reportHash)) {
        throw new ChainRevert('Falta la huella del informe', meta.txHash, meta.block);
      }
      if (!Number.isInteger(timestamp) || timestamp <= 0) {
        throw new ChainRevert('Timestamp invalido', meta.txHash, meta.block);
      }
      if (!Number.isInteger(humidityX10) || humidityX10 < 0 || humidityX10 > 65535) {
        throw new ChainRevert('Humedad fuera del rango uint16', meta.txHash, meta.block);
      }
      if (!Number.isInteger(hmfX10) || hmfX10 < 0 || hmfX10 > 65535) {
        throw new ChainRevert('HMF fuera del rango uint16', meta.txHash, meta.block);
      }
      if (!Number.isInteger(deltaC13X10) || !isHash(labSignature)) {
        throw new ChainRevert('Payload del laboratorio invalido', meta.txHash, meta.block);
      }

      this.results = {
        humidityX10,
        hmfX10,
        deltaC13X10,
        reportHash: reportHash.toLowerCase(),
        labSignature: labSignature.toLowerCase(),
        timestamp,
      };
      this.humidityOk = humidityX10 <= MAX_HUMIDITY_X10;
      this.hmfOk = hmfX10 <= MAX_HMF_X10;
      this.deltaC13Ok = deltaC13X10 <= MAX_DELTA_C13_X10;

      const events = [];
      events.push(
        this._emit(
          'LabResultsVerified',
          { humidityX10, hmfX10, deltaC13X10, humidityOk: this.humidityOk, hmfOk: this.hmfOk, deltaC13Ok: this.deltaC13Ok },
          meta,
          68410,
          from
        )
      );

      let gas = 68410;
      if (this.humidityOk && this.hmfOk && this.deltaC13Ok) {
        this.state = 2; // Certified
        events.push(
          this._emit(
            'CertificateIssued',
            { batchName: this.batchName, reportHash: reportHash.toLowerCase(), labSignature: labSignature.toLowerCase(), timestamp },
            meta,
            31220,
            from
          )
        );
        gas += 31220;
      } else {
        this.state = 3; // Rejected
        const failedRule = !this.humidityOk
          ? 'Humedad > 20.0 %'
          : !this.hmfOk
            ? 'HMF > 40.0 mg/kg'
            : 'delta13C > -24.5 por mil';
        events.push(this._emit('BatchRejected', { batchName: this.batchName, failedRule, reportHash: reportHash.toLowerCase() }, meta, 28744, from));
        gas += 28744;
      }
      return { ...meta, events, state: this.state, gasUsed: gas };
    }

    // Paso 4 — Comprador acepta el lote (solo si está certificado)
    acceptBatch(sender) {
      const meta = this._beginTx();
      const from = String(sender || '').toLowerCase();
      if (from !== this.actors.buyer) {
        throw new ChainRevert('Solo el COMPRADOR puede aceptar el lote', meta.txHash, meta.block);
      }
      if (!this.batchName) {
        throw new ChainRevert('El lote no esta certificado', meta.txHash, meta.block);
      }
      if (this.state !== 2) {
        throw new ChainRevert('El lote no esta certificado', meta.txHash, meta.block);
      }
      if (this.purchased) {
        throw new ChainRevert('El lote ya fue comprado', meta.txHash, meta.block);
      }
      this.purchased = true;
      const evt = this._emit(
        'PurchaseConfirmed',
        { buyer: from, batchName: this.batchName, kg: this.batchKg },
        meta,
        33158,
        from
      );
      return { ...meta, events: [evt], state: this.state, gasUsed: 33158 };
    }
  }

  // ─────────────────────────── SHA-256 ───────────────────────────
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  function sha256Bytes(bytes) {
    const l = bytes.length;
    const padded = new Uint8Array((((l + 9 + 63) >> 6) << 6));
    padded.set(bytes);
    padded[l] = 0x80;
    const dv = new DataView(padded.buffer);
    const bitLen = l * 8;
    dv.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000));
    dv.setUint32(padded.length - 4, bitLen >>> 0);

    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const w = new Uint32Array(64);

    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const x = w[i - 15];
        const y = w[i - 2];
        const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
        const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    let hex = '';
    for (let i = 0; i < 8; i++) hex += H[i].toString(16).padStart(8, '0');
    return hex;
  }

  function toHex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }

  async function sha256Hex(message) {
    const data = new TextEncoder().encode(String(message));
    if (root.crypto && root.crypto.subtle) {
      try {
        const digest = await root.crypto.subtle.digest('SHA-256', data);
        return '0x' + toHex(new Uint8Array(digest));
      } catch (_) {
        /* fallback abajo */
      }
    }
    return '0x' + sha256Bytes(data);
  }

  // Payload exacto que firma el laboratorio off-chain (misma cadena para verificar).
  function buildLabPayload(batchName, humidityX10, hmfX10, deltaC13X10, timestamp, lab) {
    return (
      'HONEY-LAB|batch=' +
      String(batchName || 'SIN-LOTE') +
      '|hum=' + humidityX10 +
      '|hmf=' + hmfX10 +
      '|d13c=' + deltaC13X10 +
      '|ts=' + timestamp +
      '|lab=' + String(lab || '0x0').toLowerCase()
    );
  }

  const api = {
    HoneyChainSim,
    ChainRevert,
    sha256Hex,
    sha256Bytes,
    buildLabPayload,
    STATES,
    MAX_HUMIDITY_X10,
    MAX_HMF_X10,
    MAX_DELTA_C13_X10,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.HoneyChain = api;
})(typeof window !== 'undefined' ? window : globalThis);
