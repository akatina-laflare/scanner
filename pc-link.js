// Collegamento diretto iPhone <-> PC, usato da Scanner (index.html) e da Scanner PC (pc.html).
// Il codice di abbinamento non esce mai dai due dispositivi: da lì si ricavano l'indirizzo e la chiave
// con cui ogni messaggio è cifrato. Il servizio che li mette in contatto (PeerJS) non può leggere i documenti.
'use strict';
window.PCLink = (() => {
  const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // senza I, L, O, 0, 1: si confondono
  const te = new TextEncoder(), td = new TextDecoder();
  const CHUNK = 48 * 1024;
  const clean = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const valid = s => { const c = clean(s); return c.length === 12 && [...c].every(x => ABC.includes(x)); };
  const pretty = s => clean(s).replace(/(.{4})(?=.)/g, '$1-');
  function makeCode() {
    let out = '';
    while (out.length < 12) for (const b of crypto.getRandomValues(new Uint8Array(24))) if (b < 248 && out.length < 12) out += ABC[b % 31];
    return out;
  }
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  const nonce = () => hex(crypto.getRandomValues(new Uint8Array(16)));
  async function derive(code) {
    const base = await crypto.subtle.importKey('raw', te.encode(clean(code)), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('scanner-pc-v1'), iterations: 300000 }, base, 512));
    return { id: 'scanner-' + hex(bits.slice(0, 16)), key: await crypto.subtle.importKey('raw', bits.slice(32), 'AES-GCM', false, ['encrypt', 'decrypt']) };
  }
  const options = () => window.PEER_OPTIONS || {};

  // canale cifrato: ogni messaggio è legato alla sessione, al mittente e al numero d'ordine
  class Channel {
    constructor(conn, key, me) {
      this.conn = conn; this.key = key; this.me = me; this.them = me === 'pc' ? 'tel' : 'pc';
      this.session = ''; this.out = 0; this.in = 0; this.rx = Promise.resolve(); this.tx = Promise.resolve();
      this.onjson = this.ondata = this.onclose = () => {}; this.closed = false;
      conn.on('data', d => { this.rx = this.rx.then(() => this.receive(d)).catch(e => { console.warn(e); this.close(); }); });
      conn.on('close', () => this.ended()); conn.on('error', () => this.close());
      conn.on('iceStateChanged', s => { if (s === 'failed' || s === 'closed') this.close(); });
    }
    aad(who, n) { return te.encode(this.session + '|' + who + '|' + n); }
    async receive(d) {
      if (this.closed) return;
      if (d instanceof Blob) d = await d.arrayBuffer();
      const u = new Uint8Array(d.buffer || d, d.byteOffset || 0, d.byteLength);
      const p = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12), additionalData: this.aad(this.them, this.in++) }, this.key, u.slice(12)));
      if (p[0] === 0) await this.onjson(JSON.parse(td.decode(p.subarray(1)))); else await this.ondata(p.slice(1));
    }
    raw(type, bytes, then) {
      return this.tx = this.tx.then(async () => {
        if (this.closed) throw new Error('Collegamento interrotto');
        const p = new Uint8Array(bytes.length + 1); p[0] = type; p.set(bytes, 1);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: this.aad(this.me, this.out++) }, this.key, p));
        const m = new Uint8Array(12 + c.length); m.set(iv); m.set(c, 12);
        const dc = this.conn.dataChannel;
        while (dc && dc.readyState === 'open' && dc.bufferedAmount > 1048576) await new Promise(r => setTimeout(r, 15));
        if (!dc || dc.readyState !== 'open') { this.close(); throw new Error('Collegamento interrotto'); }
        dc.send(m); if (then) then();
      });
    }
    json(o, then) { return this.raw(0, te.encode(JSON.stringify(o)), then); }
    async blob(b, step) {
      for (let at = 0; at < b.size; at += CHUNK) { await this.raw(1, new Uint8Array(await b.slice(at, at + CHUNK).arrayBuffer())); if (step) step(Math.min(1, (at + CHUNK) / b.size)); }
    }
    ended() { if (this.closed) return; this.closed = true; this.onclose(); }
    close() { try { this.conn.close(); } catch (e) {} this.ended(); }
  }
  return { makeCode, clean, valid, pretty, derive, nonce, options, Channel };
})();
