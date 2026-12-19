/**
 * Popup ajakan ikuti WhatsApp Channel
 * Muncul otomatis setelah 3 detik, bisa di-dismiss, ingat selama 24 jam
 */
(function() {
  const WA_URL = 'https://whatsapp.com/channel/0029Vb7Pa6EHFxP9RTxORh2D';
  const STORAGE_KEY = 'rillzy_wa_popup_dismissed';
  const HOURS_BEFORE_SHOW = 24;

  // Cek sudah dismissed dalam 24 jam terakhir
  function wasDismissed() {
    try {
      const dismissed = localStorage.getItem(STORAGE_KEY);
      if (!dismissed) return false;
      const ts = parseInt(dismissed, 10);
      return (Date.now() - ts) < HOURS_BEFORE_SHOW * 3600 * 1000;
    } catch { return false; }
  }

  function setDismissed() {
    try { localStorage.setItem(STORAGE_KEY, Date.now().toString()); } catch {}
  }

  function showPopup() {
    if (wasDismissed()) return;
    if (document.getElementById('waPopup')) return;

    const popup = document.createElement('div');
    popup.id = 'waPopup';
    popup.style.cssText = `
      position: fixed;
      bottom: 20px;
      left: 20px;
      max-width: 320px;
      background: linear-gradient(135deg, #25D366, #128C7E);
      border-radius: 20px;
      padding: 1.2rem;
      box-shadow: 0 12px 40px rgba(37, 211, 102, 0.4), 0 4px 12px rgba(0, 0, 0, 0.3);
      z-index: 9999;
      color: #fff;
      font-family: 'Segoe UI', system-ui, sans-serif;
      animation: waSlideIn .5s cubic-bezier(0.34, 1.56, 0.64, 1);
      border: 2px solid rgba(255, 255, 255, 0.3);
    `;

    popup.innerHTML = `
      <style>
        @keyframes waSlideIn {
          from { transform: translateX(-120%) scale(0.8); opacity: 0; }
          to   { transform: translateX(0) scale(1); opacity: 1; }
        }
        @keyframes waPulse {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.05); }
        }
        #waPopup .wa-icon {
          display: inline-block;
          animation: waPulse 2s ease-in-out infinite;
        }
      </style>
      <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: .8rem;">
        <div style="display: flex; align-items: center; gap: .6rem;">
          <span class="wa-icon" style="font-size: 1.8rem;">📱</span>
          <div>
            <div style="font-family: 'Bangers', cursive; font-size: 1.15rem; letter-spacing: .5px;">
              IKUTI CHANNEL WA!
            </div>
            <div style="font-size: .75rem; opacity: .9; font-family: 'VT323', monospace;">
              Update terbaru langsung di HP kamu
            </div>
          </div>
        </div>
        <button id="waPopupClose" style="background: rgba(0,0,0,.25); border: none; color: #fff; width: 26px; height: 26px; border-radius: 50%; cursor: pointer; font-size: 1.1rem; line-height: 1;">×</button>
      </div>
      <p style="font-size: .9rem; line-height: 1.4; margin-bottom: 1rem; opacity: .95;">
        Dapetin <b>tips eksklusif</b>, <b>update fitur baru</b>, dan <b>promo spesial</b> langsung ke WhatsApp kamu!
      </p>
      <a href="${WA_URL}" target="_blank" rel="noopener"
         id="waPopupBtn"
         style="display: block; text-align: center; padding: .7rem 1.2rem; background: #fff; color: #128C7E; text-decoration: none; border-radius: 999px; font-family: 'VT323', monospace; font-size: 1.05rem; font-weight: bold; transition: transform .2s;">
        IKUTI SEKARANG →
      </a>
      <p style="font-size: .75rem; text-align: center; margin-top: .6rem; opacity: .75;">
        Gratis, tidak akan mengganggu chat kamu
      </p>
    `;

    document.body.appendChild(popup);

    // Handler
    const closeBtn = document.getElementById('waPopupClose');
    const waBtn = document.getElementById('waPopupBtn');

    function closePopup() {
      popup.style.transition = 'transform .3s ease, opacity .3s ease';
      popup.style.transform = 'translateX(-120%) scale(0.8)';
      popup.style.opacity = '0';
      setTimeout(() => popup.remove(), 300);
    }

    closeBtn.onclick = () => {
      setDismissed();
      closePopup();
    };

    waBtn.onclick = () => {
      // Track ke A/B test (opsional)
      if (window.ABTest) {
        ABTest.track('wa_popup', 'click', { source: 'popup' }).catch(() => {});
      }
      // Jangan set dismissed — biar muncul lagi lain kali kalau belum follow
      // Tutup popup setelah klik
      setTimeout(closePopup, 500);
    };

    // Auto-close setelah 30 detik kalau tidak ada interaksi
    setTimeout(() => {
      if (document.getElementById('waPopup')) {
        if (!wasDismissed()) {
          setDismissed();
          closePopup();
        }
      }
    }, 30000);
  }

  // Muncul setelah 3 detik dari page load
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(showPopup, 3000));
  } else {
    setTimeout(showPopup, 3000);
  }
})();