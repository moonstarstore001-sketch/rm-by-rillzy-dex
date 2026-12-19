const Onboarding = {
  progress: null, overlay: null,
  async init() {
    if (!Auth.isLoggedIn()) return;
    try {
      const res = await fetch('/api/onboarding/me', { headers: Auth.headers() });
      const data = await res.json();
      if (!data.ok) return;
      this.progress = data.data;
      if (data.data.isComplete || data.data.dismissed) return;
      this.render();
    } catch {}
  },
  async completeStep(stepId) {
    try {
      const res = await fetch('/api/onboarding/complete-step', {
        method: 'POST',
        headers: { ...Auth.headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ step: stepId })
      });
      const data = await res.json();
      if (data.ok) { this.progress.steps_done = data.data.steps_done; this.progress.completed = data.data.steps_done.length; this.render(); }
    } catch {}
  },
  async dismiss() {
    await fetch('/api/onboarding/dismiss', { method: 'POST', headers: Auth.headers() });
    this.close();
  },
  render() {
    this.close();
    if (!this.progress) return;
    const { steps, steps_done, completed, totalSteps } = this.progress;
    if (completed >= totalSteps) return;
    const cur = steps.find(s => !steps_done.includes(s.id));
    if (!cur) return;
    const o = document.createElement('div');
    o.id = 'onboardingOverlay';
    o.style.cssText = 'position:fixed;bottom:20px;right:20px;max-width:340px;background:linear-gradient(135deg,rgba(255,106,213,.95),rgba(123,97,255,.95));border-radius:16px;padding:1.2rem;color:#fff;box-shadow:0 8px 32px rgba(0,0,0,.4);z-index:9998;';
    o.innerHTML = `
      <div style="display:flex;justify-content:space-between;margin-bottom:.5rem;">
        <span style="font-family:'VT323',monospace;font-size:.85rem;color:#fff8;">${completed}/${totalSteps} langkah</span>
        <button onclick="Onboarding.dismiss()" style="background:none;border:none;color:#fff8;cursor:pointer;font-size:1.2rem;">×</button>
      </div>
      <div style="display:flex;gap:.8rem;margin-bottom:.8rem;align-items:center;">
        <div style="font-size:2rem;">${cur.icon}</div>
        <div><div style="font-family:'Bangers',cursive;font-size:1.1rem;">${cur.title}</div><div style="font-family:'VT323',monospace;font-size:.95rem;color:#fff9;">${cur.desc}</div></div>
      </div>
      <div style="display:flex;gap:.5rem;">
        <button onclick="Onboarding.completeStep('${cur.id}')" style="flex:1;padding:.5rem;border-radius:999px;border:none;background:#fff;color:#7b61ff;font-family:'VT323',monospace;font-weight:bold;cursor:pointer;">SELESAI</button>
        <button onclick="Onboarding.dismiss()" style="padding:.5rem 1rem;border-radius:999px;border:1px solid #fff8;background:none;color:#fff;font-family:'VT323',monospace;cursor:pointer;">LEWATI</button>
      </div>`;
    document.body.appendChild(o);
    this.overlay = o;
  },
  close() { if (this.overlay) { this.overlay.remove(); this.overlay = null; } }
};
window.Onboarding = Onboarding;
if (typeof Auth !== 'undefined' && Auth.isLoggedIn()) {
  window.addEventListener('load', () => setTimeout(() => Onboarding.init(), 1500));
}