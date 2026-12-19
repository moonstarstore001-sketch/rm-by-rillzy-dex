const CookieConsent = {
  STORAGE_KEY: 'rillzy_cookie_consent',
  VERSION: '1.0',
  consent: null,
  init() {
    this.consent = this.load();
    if (!this.consent || this.consent.version !== this.VERSION) this.showBanner();
  },
  load() { try { return JSON.parse(localStorage.getItem(this.STORAGE_KEY)); } catch { return null; } },
  save(c) {
    const d = { ...c, version: this.VERSION, timestamp: new Date().toISOString() };
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(d));
    this.consent = d;
  },
  showBanner() {
    if (document.getElementById('cookieBanner')) return;
    const b = document.createElement('div');
    b.id = 'cookieBanner';
    b.style.cssText = 'position:fixed;bottom:0;left:0;right:0;background:rgba(26,26,46,.98);backdrop-filter:blur(16px);border-top:2px solid rgba(69,240,223,.5);padding:1.5rem;z-index:10000;box-shadow:0 -4px 20px rgba(0,0,0,.5);max-height:60vh;overflow-y:auto;';
    b.innerHTML = `
      <div style="max-width:1000px;margin:0 auto;">
        <div style="display:flex;gap:1rem;margin-bottom:1rem;"><div style="font-size:2rem;">🍪</div><div>
          <h3 style="font-family:'Bangers',cursive;color:#fff;font-size:1.3rem;margin-bottom:.5rem;">Kami pakai cookies</h3>
          <p style="font-family:'VT323',monospace;color:#ffffffdd;font-size:.95rem;">Cookie essential untuk login. Analytics & marketing hanya aktif kalau kamu setuju. <a href="/cookies.html" style="color:#01cdfe;">Selengkapnya →</a></p>
        </div></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:.8rem;margin-bottom:1rem;">
          <label style="display:flex;gap:.5rem;align-items:center;padding:.8rem;background:rgba(0,0,0,.3);border-radius:8px;"><input type="checkbox" checked disabled/><div><div style="font-family:'VT323',monospace;color:#45f0df;">Essential</div><div style="font-family:'VT323',monospace;color:#fff9;font-size:.85rem;">Selalu aktif</div></div></label>
          <label style="display:flex;gap:.5rem;align-items:center;padding:.8rem;background:rgba(0,0,0,.3);border-radius:8px;"><input type="checkbox" id="cA" checked/><div><div style="font-family:'VT323',monospace;color:#01cdfe;">Analytics</div></div></label>
          <label style="display:flex;gap:.5rem;align-items:center;padding:.8rem;background:rgba(0,0,0,.3);border-radius:8px;"><input type="checkbox" id="cM" checked/><div><div style="font-family:'VT323',monospace;color:#ff71ce;">Marketing</div></div></label>
        </div>
        <div style="display:flex;gap:.5rem;flex-wrap:wrap;">
          <button id="cAcceptAll" style="flex:1;padding:.8rem;background:linear-gradient(90deg,#ff71ce,#01cdfe);border:none;border-radius:999px;color:#0a0a1e;font-family:'VT323',monospace;font-weight:bold;cursor:pointer;">TERIMA SEMUA</button>
          <button id="cAcceptEss" style="flex:1;padding:.8rem;background:transparent;border:1px solid #fff8;border-radius:999px;color:#fff;font-family:'VT323',monospace;cursor:pointer;">HANYA ESSENTIAL</button>
          <button id="cSave" style="flex:1;padding:.8rem;background:rgba(69,240,223,.2);border:1px solid #45f0df;border-radius:999px;color:#45f0df;font-family:'VT323',monospace;cursor:pointer;">SIMPAN PILIHAN</button>
        </div>
      </div>`;
    document.body.appendChild(b);
    document.getElementById('cAcceptAll').onclick = () => { this.save({essential:true,analytics:true,marketing:true}); this.hide(); };
    document.getElementById('cAcceptEss').onclick = () => { this.save({essential:true,analytics:false,marketing:false}); this.hide(); };
    document.getElementById('cSave').onclick = () => { this.save({essential:true,analytics:document.getElementById('cA').checked,marketing:document.getElementById('cM').checked}); this.hide(); };
  },
  hide() { const b=document.getElementById('cookieBanner'); if(b){b.style.transition='transform .3s';b.style.transform='translateY(100%)';setTimeout(()=>b.remove(),300);} },
  showSettings() { const b=document.getElementById('cookieBanner'); if(b) b.remove(); this.showBanner(); }
};
window.CookieConsent = CookieConsent;
window.addEventListener('load', () => CookieConsent.init());