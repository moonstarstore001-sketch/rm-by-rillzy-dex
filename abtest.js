const ABTest = {
  cache: {},
  async get(name) {
    if (this.cache[name]) return this.cache[name];
    try {
      const res = await fetch(`/api/abtest/${name}`, { headers: Auth.headers() });
      const data = await res.json();
      if (data.ok && data.data.active) { this.cache[name] = data.data.variant; return data.data.variant; }
    } catch {}
    return null;
  },
  async track(name, event, meta = {}) {
    try {
      await fetch(`/api/abtest/${name}/track`, {
        method: 'POST',
        headers: { ...Auth.headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ event, meta })
      });
    } catch {}
  }
};
window.ABTest = ABTest;